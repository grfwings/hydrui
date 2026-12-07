import { Service } from "@/api/types";
import {
  CLOSE_PAGE_MIN_API_VERSION,
  HydrusPageType,
  NEW_PAGE_MIN_API_VERSION,
} from "@/constants/imports";
import { ServiceType } from "@/constants/services";
import { Tab } from "@/hooks/useTabs";
import { MenuItem } from "@/store/contextMenuStore";
import { getEditableFileDomains } from "@/utils/fileDomains";

export type BulkCloseKind = "other" | "left" | "right";

export interface CreatePageOptions {
  pageType: HydrusPageType;
  parentPageKey?: string | undefined;
  fileServiceKey?: string | undefined;
}

export interface TabMenuHandlers {
  closeTab: (index: number) => void;
  closePages: (clicked: Tab, targets: Tab[], kind: BulkCloseKind) => void;
  selectTab: (tab: Tab) => void;
  selectIndex: (index: number) => void;
  createPage: (options: CreatePageOptions) => void;
  refreshTab: (tab: Tab) => void;
  refreshPages: (tabs: Tab[]) => void;
}

export interface TabMenuOptions {
  tabs: Tab[];
  currentIndex: number;
  // The right-clicked tab, or -1 when the click landed on empty bar space.
  tabIndex: number;
  parentPageKey?: string | undefined;
  canCloseHydrusPages: boolean;
  canCreateHydrusPages: boolean;
  services: Record<string, Service>;
  handlers: TabMenuHandlers;
}

export interface LeafTab {
  tab: Tab;
  label: string;
}

const CLOSE_VERSION_DESCRIPTION = `Closing Hydrus pages needs Hydrus Client API v${CLOSE_PAGE_MIN_API_VERSION} or newer.`;
const CREATE_VERSION_DESCRIPTION = `Creating Hydrus pages needs Hydrus Client API v${NEW_PAGE_MIN_API_VERSION} or newer.`;

// Hydrus's tab-bar menu has several entries the Client API cannot support, so
// they are deliberately omitted: new page here, move page, rename page,
// duplicate page, sort pages, collapse to a single page, send down to a new
// page of pages, append/save session, and the page weight label.
// The "special" page types (page of pages, duplicates processing) and
// petitions are also left out of New Page: Hydrui has no view for them.

function withDividers(groups: MenuItem[][]): MenuItem[] {
  return groups
    .filter((group) => group.length > 0)
    .flatMap((group, index) =>
      index === 0
        ? group
        : [
            { id: `tab-menu-divider-${index}`, label: "", divider: true },
            ...group,
          ],
    );
}

function servicesOfType(
  services: Record<string, Service>,
  type: ServiceType,
): [string, Service][] {
  return Object.entries(services)
    .filter(([, service]) => service.type === type)
    .sort(([, a], [, b]) => a.name.localeCompare(b.name));
}

// A leaf is a tab the API can actually show a page for: no children and not a
// (possibly empty) page of pages.
export function collectLeafTabs(
  tabs: Tab[],
  parentNames: string[] = [],
): LeafTab[] {
  return tabs.flatMap((tab) => {
    const names = [...parentNames, tab.name];
    if (tab.tabs.length === 0 && !tab.isGroup) {
      return [{ tab, label: names.join(" › ") }];
    }
    return collectLeafTabs(tab.tabs, names);
  });
}

export function collectHydrusLeaves(tabs: Tab[]): Tab[] {
  return tabs.flatMap((tab) => [
    ...(tab.type === "hydrus" && !tab.isGroup ? [tab] : []),
    ...collectHydrusLeaves(tab.tabs),
  ]);
}

export function getBulkCloseTargets(
  tabs: Tab[],
  tabIndex: number,
  kind: BulkCloseKind,
): Tab[] {
  if (tabIndex < 0 || !tabs[tabIndex]) {
    return [];
  }
  return tabs.filter((tab, index) => {
    if (!tab.closeable || index === tabIndex) {
      return false;
    }
    if (kind === "left") {
      return index < tabIndex;
    }
    if (kind === "right") {
      return index > tabIndex;
    }
    return true;
  });
}

function countNestedTabs(tab: Tab): number {
  return tab.tabs.reduce((sum, child) => sum + 1 + countNestedTabs(child), 0);
}

// A group counts itself plus everything inside it, matching
// collectHydrusPageKeys; virtual and search tabs count as one page each.
export function countCloseTargets(targets: Tab[]): number {
  return targets.reduce(
    (sum, tab) => sum + (tab.type === "hydrus" ? 1 + countNestedTabs(tab) : 1),
    0,
  );
}

export function bulkCloseTitle(kind: BulkCloseKind, count: number): string {
  const pageWord = count === 1 ? "page" : "pages";
  switch (kind) {
    case "left":
      return `Close ${count} ${pageWord} to the left?`;
    case "right":
      return `Close ${count} ${pageWord} to the right?`;
    case "other":
      return `Close ${count} other ${pageWord}?`;
  }
}

function buildFileSearchItems(
  services: Record<string, Service>,
  parentPageKey: string | undefined,
  handlers: TabMenuHandlers,
): MenuItem[] {
  const items: MenuItem[] = [];
  const addService = (serviceKey: string, name: string) => {
    items.push({
      id: `new-page-file-search-${serviceKey}`,
      label: name,
      onClick: () =>
        handlers.createPage({
          pageType: HydrusPageType.FILE_SEARCH,
          parentPageKey,
          fileServiceKey: serviceKey,
        }),
    });
  };

  const localDomains = getEditableFileDomains(services);
  for (const domain of localDomains) {
    addService(domain.serviceKey, domain.name);
  }
  // Hydrus only offers "all my files" when it is meaningfully different from
  // the individual local file domains.
  if (localDomains.length > 1) {
    for (const [key, service] of servicesOfType(
      services,
      ServiceType.COMBINED_LOCAL_MEDIA,
    )) {
      addService(key, service.name);
    }
  }
  for (const [key, service] of servicesOfType(
    services,
    ServiceType.LOCAL_FILE_TRASH_DOMAIN,
  )) {
    addService(key, service.name);
  }
  for (const [key, service] of servicesOfType(
    services,
    ServiceType.COMBINED_LOCAL_FILE,
  )) {
    addService(key, service.name);
  }
  for (const [key, service] of servicesOfType(
    services,
    ServiceType.FILE_REPOSITORY,
  )) {
    addService(key, service.name);
  }

  return items;
}

function buildNewPageItem(options: TabMenuOptions): MenuItem {
  const { parentPageKey, canCreateHydrusPages, services, handlers } = options;

  const fileSearchItems = buildFileSearchItems(
    services,
    parentPageKey,
    handlers,
  );

  const createPage = (pageType: HydrusPageType) => () =>
    handlers.createPage({ pageType, parentPageKey });

  return {
    id: "new-page",
    label: "New Page",
    description: canCreateHydrusPages
      ? "Choose a new page."
      : CREATE_VERSION_DESCRIPTION,
    disabled: !canCreateHydrusPages,
    items: [
      {
        id: "new-page-file-search",
        label: "File Search",
        disabled: fileSearchItems.length === 0,
        ...(fileSearchItems.length > 0 ? { items: fileSearchItems } : {}),
      },
      {
        id: "new-page-download",
        label: "Download",
        items: [
          {
            id: "new-page-download-urls",
            label: "URLs",
            onClick: createPage(HydrusPageType.URL_DOWNLOADER),
          },
          {
            id: "new-page-download-watcher",
            label: "Watcher",
            onClick: createPage(HydrusPageType.THREAD_WATCHER),
          },
          {
            id: "new-page-download-gallery",
            label: "Gallery",
            onClick: createPage(HydrusPageType.GALLERY_DOWNLOADER),
          },
          {
            id: "new-page-download-simple",
            label: "Simple Downloader",
            onClick: createPage(HydrusPageType.SIMPLE_DOWNLOADER),
          },
        ],
      },
    ],
  };
}

function buildCloseItems(options: TabMenuOptions): MenuItem[] {
  const { tabs, tabIndex, canCloseHydrusPages, handlers } = options;
  const clicked = tabs[tabIndex];
  if (!clicked) {
    return [];
  }

  const items: MenuItem[] = [];
  const closePageNeedsVersion =
    clicked.type === "hydrus" && !canCloseHydrusPages;
  if (clicked.closeable) {
    items.push({
      id: "close-page",
      label: "Close Page",
      description: closePageNeedsVersion
        ? CLOSE_VERSION_DESCRIPTION
        : "Close this page.",
      disabled: closePageNeedsVersion,
      onClick: () => handlers.closeTab(tabIndex),
    });
  }

  const other = getBulkCloseTargets(tabs, tabIndex, "other");
  if (other.length === 0) {
    return items;
  }
  const left = getBulkCloseTargets(tabs, tabIndex, "left");
  const right = getBulkCloseTargets(tabs, tabIndex, "right");

  const bulkItem = (
    id: string,
    label: string,
    description: string,
    targets: Tab[],
    kind: BulkCloseKind,
  ): MenuItem => {
    const needsVersion =
      !canCloseHydrusPages && targets.some((tab) => tab.type === "hydrus");
    return {
      id,
      label,
      description: needsVersion ? CLOSE_VERSION_DESCRIPTION : description,
      disabled: needsVersion,
      onClick: () => handlers.closePages(clicked, targets, kind),
    };
  };

  if (left.length === 0 || right.length === 0) {
    items.push(
      bulkItem(
        "close-other",
        other.length === 1 ? "Close Other Page" : "Close Other Pages",
        "Close all pages but this one.",
        other,
        "other",
      ),
    );
  } else {
    items.push({
      id: "close",
      label: "Close",
      items: [
        bulkItem(
          "close-other",
          "Other Pages",
          "Close all pages but this one.",
          other,
          "other",
        ),
        bulkItem(
          "close-left",
          "Pages to the Left",
          "Close all pages to the left of this one.",
          left,
          "left",
        ),
        bulkItem(
          "close-right",
          "Pages to the Right",
          "Close all pages to the right of this one.",
          right,
          "right",
        ),
      ],
    });
  }

  return items;
}

function buildPagesItems(
  options: TabMenuOptions,
  clicked: Tab | undefined,
): MenuItem[] {
  const { tabs, handlers } = options;
  const collection =
    clicked && clicked.isGroup && clicked.tabs.length > 0 ? clicked.tabs : tabs;
  return collectLeafTabs(collection).map(({ tab, label }) => ({
    id: `pages-${tab.key}`,
    label,
    description: "Select this page.",
    onClick: () => handlers.selectTab(tab),
  }));
}

function buildSelectItems(options: TabMenuOptions): MenuItem[] {
  const { tabs, currentIndex, handlers } = options;
  if (tabs.length <= 1 || currentIndex === -1) {
    return [];
  }

  const end = tabs.length - 1;
  const items: MenuItem[] = [];

  if (currentIndex > 1) {
    items.push({
      id: "select-first",
      label: "First Page",
      description: "Select the page at the start of these.",
      onClick: () => handlers.selectIndex(0),
    });
  }
  if (currentIndex > 0) {
    items.push({
      id: "select-left",
      label: "Page to the Left",
      onClick: () => handlers.selectIndex(currentIndex - 1),
    });
  }
  if (currentIndex < end) {
    items.push({
      id: "select-right",
      label: "Page to the Right",
      onClick: () => handlers.selectIndex(currentIndex + 1),
    });
  }
  if (currentIndex < end - 1) {
    items.push({
      id: "select-last",
      label: "Last Page",
      description: "Select the page at the end of these.",
      onClick: () => handlers.selectIndex(end),
    });
  }

  return items;
}

function buildRefreshItems(
  clicked: Tab | undefined,
  handlers: TabMenuHandlers,
) {
  if (!clicked || clicked.type !== "hydrus") {
    return [];
  }

  if (!clicked.isGroup) {
    return [
      {
        id: "refresh-page",
        label: "Refresh This Page",
        description: "Command this page to refresh.",
        onClick: () => handlers.refreshTab(clicked),
      },
    ];
  }

  const leaves = collectHydrusLeaves(clicked.tabs);
  if (leaves.length === 0) {
    return [];
  }
  return [
    {
      id: "refresh-pages",
      label: "Refresh All This Page's Pages",
      description: "Command every page below this one to refresh.",
      onClick: () => handlers.refreshPages(leaves),
    },
  ];
}

export function buildTabMenu(options: TabMenuOptions): MenuItem[] {
  const clicked = options.tabIndex >= 0 ? options.tabs[options.tabIndex] : null;
  const pagesItems = buildPagesItems(options, clicked ?? undefined);
  const selectItems = buildSelectItems(options);

  return withDividers([
    buildCloseItems(options),
    pagesItems.length > 0
      ? [{ id: "pages", label: "Pages", items: pagesItems }]
      : [],
    selectItems.length > 0
      ? [{ id: "select", label: "Select", items: selectItems }]
      : [],
    [buildNewPageItem(options)],
    buildRefreshItems(clicked ?? undefined, options.handlers),
  ]);
}
