import { MagnifyingGlassIcon, XMarkIcon } from "@heroicons/react/24/solid";
import React, { useEffect, useRef, useState } from "react";

import { Page } from "@/api/types";
import ConfirmModal from "@/components/modals/ConfirmModal/ConfirmModal";
import NewPageModal from "@/components/modals/NewPageModal/NewPageModal";
import PageView from "@/components/widgets/PageView/PageView";
import {
  CLOSE_PAGE_MIN_API_VERSION,
  HydrusPageType,
  NEW_PAGE_MIN_API_VERSION,
  isImporterPageType,
} from "@/constants/imports";
import { useContextMenu } from "@/hooks/useContextMenu";
import {
  Tab,
  resolveActiveTabIndex,
  tabContainsKey,
  useTabs,
} from "@/hooks/useTabs";
import { client } from "@/store/apiStore";
import { usePageActions, usePageStore } from "@/store/pageStore";
import { findHydrusPage } from "@/store/pageUtils";
import { useServices } from "@/store/servicesStore";
import { useToastActions } from "@/store/toastStore";
import { getImporterCloseStatus } from "@/utils/downloadQueue";

import "./index.css";
import {
  BulkCloseKind,
  CreatePageOptions,
  buildTabMenu,
  bulkCloseTitle,
  countCloseTargets,
} from "./tabMenu";

async function getHydrusCloseWarnings(page: Page): Promise<string[]> {
  if (!isImporterPageType(page.page_type)) {
    const warnings = await Promise.all(
      (page.pages ?? []).map(getHydrusCloseWarnings),
    );
    return warnings.flat();
  }

  // Match Hydrus's default: confirm for pending or existing file imports.
  // Hydrus doesn't expose all of the Simple Downloader's pending job state.
  try {
    const { page_info } = await client.getPageInfo(page.page_key, true);
    const status = getImporterCloseStatus(page_info);
    if (status) {
      if (
        status.hasUnpausedPendingFiles &&
        page.page_type !== HydrusPageType.SIMPLE_DOWNLOADER
      ) {
        return [`"${page.name}" is still importing.`];
      }
      if (status.itemCount > 0) {
        const noun = status.itemCount === 1 ? "item" : "items";
        return [
          `"${page.name}" holds ${status.itemCount.toLocaleString()} import ${noun}.`,
        ];
      }
      return [];
    }
  } catch (error) {
    console.warn("Failed to check importer status before closing:", error);
  }
  return [`Hydrui couldn't check the import queue for "${page.name}".`];
}

type PendingClose =
  | { kind: "single"; tab: Tab; warning: string }
  | {
      kind: "bulk";
      title: string;
      message: string;
      targets: Tab[];
      fallback: { pageKey: string; type: Tab["type"] };
    };

function newPageModalTitle(pageType: HydrusPageType): string {
  switch (pageType) {
    case HydrusPageType.FILE_SEARCH:
      return "New File Search Page";
    case HydrusPageType.URL_DOWNLOADER:
      return "New URL Downloader Page";
    case HydrusPageType.THREAD_WATCHER:
      return "New Watcher Page";
    case HydrusPageType.GALLERY_DOWNLOADER:
      return "New Gallery Downloader Page";
    default:
      return "New Page";
  }
}

interface TabRowProps {
  tabs: Tab[];
  // The Hydrus page-of-pages that owns this row, if any.
  parentPageKey?: string;
}

// TabRow handles a single row of tabs.
const TabRow: React.FC<TabRowProps> = ({ tabs, parentPageKey }) => {
  const {
    activePageKey,
    selectedPageKeys,
    hydrusApiVersion,
    actions: {
      setPage,
      removeVirtualPage,
      setSelectedPageKeys,
      closeHydrusPage,
      refreshPage,
      createHydrusPage,
    },
  } = usePageStore();
  const services = useServices();
  const { addToast } = useToastActions();
  const { showContextMenu } = useContextMenu();

  const canCloseHydrusPages =
    hydrusApiVersion !== null && hydrusApiVersion >= CLOSE_PAGE_MIN_API_VERSION;
  const canCreateHydrusPages =
    hydrusApiVersion !== null && hydrusApiVersion >= NEW_PAGE_MIN_API_VERSION;

  const [currentIndex, setCurrentIndex] = useState<number>(() =>
    resolveActiveTabIndex(tabs, activePageKey, -1),
  );
  const [pendingClose, setPendingClose] = useState<PendingClose | null>(null);
  const [pendingNewPage, setPendingNewPage] =
    useState<CreatePageOptions | null>(null);
  const [closingHydrusTab, setClosingHydrusTab] = useState(false);
  const tabBarRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const nextIndex = resolveActiveTabIndex(tabs, activePageKey, currentIndex);
    if (nextIndex !== currentIndex) {
      setCurrentIndex(nextIndex);
    }
  }, [tabs, currentIndex, activePageKey]);

  // Keep the active tab visible when the tab strip scrolls horizontally (the
  // phone layout can show only a few tabs at once).
  useEffect(() => {
    const bar = tabBarRef.current;
    const tab = bar?.children[currentIndex] as HTMLElement | undefined;
    if (!bar || !tab) {
      return;
    }
    const left = tab.offsetLeft;
    const right = left + tab.offsetWidth;
    const visibleLeft = bar.scrollLeft;
    const visibleRight = visibleLeft + bar.clientWidth;
    if (left < visibleLeft || right > visibleRight) {
      const prefersReducedMotion = window.matchMedia?.(
        "(prefers-reduced-motion: reduce)",
      ).matches;
      bar.scrollTo({
        left: left < visibleLeft ? left : right - bar.clientWidth,
        behavior: prefersReducedMotion ? "auto" : "smooth",
      });
    }
  }, [currentIndex, tabs]);

  const setTab = async (index: number) => {
    if (!tabs[index]) {
      return;
    }
    // Don't bother doing anything if we're already in a sub tab of this one.
    if (
      activePageKey &&
      tabs[index].key != activePageKey &&
      tabContainsKey(tabs[index], activePageKey)
    ) {
      return;
    }
    setPage(tabs[index].key, tabs[index].type);
    setCurrentIndex(index);
  };

  const handleTabClick = async (index: number, event: React.MouseEvent) => {
    const tab = tabs[index];
    if (!tab) {
      return;
    }
    if (event.ctrlKey || event.metaKey) {
      // Toggle selection with Ctrl/Cmd
      if (selectedPageKeys.includes(tab.key)) {
        setSelectedPageKeys(selectedPageKeys.filter((key) => key !== tab.key));
      } else {
        setSelectedPageKeys([...selectedPageKeys, tab.key]);
      }
    } else if (event.shiftKey && selectedPageKeys.length > 0) {
      // Shift-click to select a range
      const lastSelectedIndex = tabs.findIndex(
        (t) => t.key === selectedPageKeys[selectedPageKeys.length - 1],
      );

      if (lastSelectedIndex !== -1) {
        const currentIndex = tabs.findIndex((t) => t.key === tab.key);
        const start = Math.min(currentIndex, lastSelectedIndex);
        const end = Math.max(currentIndex, lastSelectedIndex);

        const keysInRange = tabs.slice(start, end + 1).map((t) => t.key);
        setSelectedPageKeys([
          ...new Set([...selectedPageKeys, ...keysInRange]),
        ]);
      }
    } else {
      // Regular click sets the active page
      await setTab(index);
    }
  };

  const handleCloseTab = async (
    index: number,
    event?: React.MouseEvent | React.KeyboardEvent,
  ) => {
    const tab = tabs[index];
    if (!tab) {
      return;
    }
    if (event) {
      event.stopPropagation();
    }

    const currentIndex = tabs.findIndex((t) => t.key === tab.key);

    // Don't allow closing non-closeable tabs
    if (!tab.closeable) {
      return;
    }

    if (tab.type === "hydrus") {
      if (!pendingClose) {
        await closeHydrusTab(tab);
      }
      return;
    }

    // Remove from selected keys
    setSelectedPageKeys(selectedPageKeys.filter((key) => key !== tab.key));

    // TODO: logic specific to different page types should be consolidated elsewhere
    if (tab.type === "virtual") {
      removeVirtualPage(tab.key);
    }

    // If we closed the active tab, switch to another tab
    if (activePageKey === tab.key) {
      const remainingTabs = tabs.filter((t) => t.key !== tab.key);

      if (remainingTabs.length > 0) {
        // Try to switch to the tab to the left.
        await setTab(Math.max(0, currentIndex - 1));
      }
    }
  };

  const closeHydrusTab = async (tab: Tab, confirmed = false) => {
    if (!canCloseHydrusPages || closingHydrusTab) return;
    const page = findHydrusPage(usePageStore.getState().pages, tab.key);
    if (!page) return;

    // If the closed tab is active, switch to the tab beside it.
    const index = tabs.findIndex((t) => t.key === tab.key);
    const neighbour = tabs[index - 1] ?? tabs[index + 1];
    setClosingHydrusTab(true);
    try {
      if (!confirmed) {
        const warnings = await getHydrusCloseWarnings(page);
        if (warnings.length > 0) {
          if (page.pages?.length) {
            warnings.push(
              "Closing this group also closes the pages inside it.",
            );
          }
          warnings.push("Hydrui can't reopen closed Hydrus pages.");
          setPendingClose({
            kind: "single",
            tab,
            warning: warnings.join(" "),
          });
          return;
        }
      }
      await closeHydrusPage(
        tab.key,
        neighbour ? { pageKey: neighbour.key, type: neighbour.type } : null,
      );
    } catch (error) {
      console.error("Failed to close Hydrus page:", error);
      addToast(`Failed to close page "${tab.name}".`, "error");
    } finally {
      setClosingHydrusTab(false);
    }
  };

  const requestBulkClose = async (
    clicked: Tab,
    targets: Tab[],
    kind: BulkCloseKind,
  ) => {
    if (targets.length === 0 || closingHydrusTab) {
      return;
    }
    const hydrusTargets = targets.filter((tab) => tab.type === "hydrus");
    if (hydrusTargets.length > 0 && !canCloseHydrusPages) {
      return;
    }

    const pages = usePageStore.getState().pages;
    setClosingHydrusTab(true);
    try {
      const warnings = (
        await Promise.all(
          hydrusTargets.map(async (tab) => {
            const page = findHydrusPage(pages, tab.key);
            return page ? getHydrusCloseWarnings(page) : [];
          }),
        )
      ).flat();

      const parts = [...warnings];
      if (hydrusTargets.some((tab) => tab.tabs.length > 0)) {
        parts.push("Closing a group also closes the pages inside it.");
      }
      if (hydrusTargets.length > 0) {
        parts.push("Hydrui can't reopen closed Hydrus pages.");
      }
      const count = countCloseTargets(targets);
      const message =
        parts.length > 0
          ? parts.join(" ")
          : `This closes ${count} ${count === 1 ? "page" : "pages"}.`;

      setPendingClose({
        kind: "bulk",
        title: bulkCloseTitle(kind, count),
        message,
        targets,
        fallback: { pageKey: clicked.key, type: clicked.type },
      });
    } catch (error) {
      console.error("Failed to prepare closing pages:", error);
      addToast("Failed to close pages.", "error");
    } finally {
      setClosingHydrusTab(false);
    }
  };

  const closePages = async (
    targets: Tab[],
    fallback: { pageKey: string; type: Tab["type"] },
  ) => {
    if (closingHydrusTab) {
      return;
    }
    setClosingHydrusTab(true);
    try {
      const { activePageKey: currentActivePageKey } = usePageStore.getState();
      if (
        currentActivePageKey &&
        targets.some(
          (tab) =>
            tab.key === currentActivePageKey ||
            tabContainsKey(tab, currentActivePageKey),
        )
      ) {
        await setPage(fallback.pageKey, fallback.type);
      }

      // Close right to left so the tab strip does not shift under the loop.
      for (let index = targets.length - 1; index >= 0; index -= 1) {
        const tab = targets[index];
        if (!tab) {
          continue;
        }
        if (tab.type === "virtual") {
          setSelectedPageKeys(
            usePageStore
              .getState()
              .selectedPageKeys.filter((key) => key !== tab.key),
          );
          removeVirtualPage(tab.key);
          continue;
        }
        if (tab.type === "hydrus") {
          try {
            await closeHydrusPage(tab.key, fallback);
          } catch (error) {
            console.error("Failed to close Hydrus page:", error);
            addToast(`Failed to close page "${tab.name}".`, "error");
            break;
          }
        }
      }
    } finally {
      setClosingHydrusTab(false);
    }
  };

  const submitNewPage = (
    options: CreatePageOptions,
    pageName?: string,
    tags?: string[],
  ) => {
    void createHydrusPage({
      pageType: options.pageType,
      ...(options.parentPageKey !== undefined
        ? { parentPageKey: options.parentPageKey }
        : {}),
      ...(options.fileServiceKey !== undefined
        ? { fileServiceKey: options.fileServiceKey }
        : {}),
      ...(pageName !== undefined ? { pageName } : {}),
      ...(tags !== undefined ? { tags } : {}),
    }).catch((error) => {
      console.error("Failed to create Hydrus page:", error);
      addToast("Failed to create a Hydrus page.", "error");
    });
  };

  const createPage = (options: CreatePageOptions) => {
    // Hydrus ignores page_name for the Simple Downloader, so a dialog would
    // only ask for a name that goes nowhere.
    if (options.pageType === HydrusPageType.SIMPLE_DOWNLOADER) {
      submitNewPage(options);
      return;
    }
    setPendingNewPage(options);
  };

  const handleCreatePage = (values: { pageName: string; tags: string[] }) => {
    const options = pendingNewPage;
    if (!options) {
      return;
    }
    setPendingNewPage(null);
    submitNewPage(
      options,
      values.pageName,
      options.pageType === HydrusPageType.FILE_SEARCH ? values.tags : undefined,
    );
  };

  const pendingServiceName =
    pendingNewPage?.fileServiceKey !== undefined
      ? services[pendingNewPage.fileServiceKey]?.name
      : undefined;

  const buildMenu = (tabIndex: number) =>
    buildTabMenu({
      tabs,
      currentIndex,
      tabIndex,
      parentPageKey,
      canCloseHydrusPages,
      canCreateHydrusPages,
      services,
      handlers: {
        closeTab: (index) => {
          void handleCloseTab(index);
        },
        closePages: (clicked, targets, kind) => {
          void requestBulkClose(clicked, targets, kind);
        },
        selectTab: (tab) => {
          void setPage(tab.key, tab.type);
        },
        selectIndex: (index) => {
          void setTab(index);
        },
        createPage,
        refreshTab: (tab) => {
          void refreshPage(tab.key, tab.type);
        },
        refreshPages: (pageTabs) => {
          void Promise.all(
            pageTabs.map((tab) => refreshPage(tab.key, "hydrus")),
          );
        },
      },
    });

  const handleBarContextMenu = (event: React.MouseEvent) => {
    showContextMenu(event, buildMenu(-1));
  };

  const handleTabContextMenu = (index: number, event: React.MouseEvent) => {
    event.stopPropagation();
    showContextMenu(event, buildMenu(index));
  };

  const handleTabKeyDown = async (
    index: number,
    event: React.KeyboardEvent,
  ) => {
    const tab = tabs[index];
    if (!tab) {
      return;
    }

    switch (event.key) {
      case "ArrowLeft":
        event.preventDefault();
        if (index > 0) {
          const prevTab = tabs[index - 1];
          if (prevTab?.key)
            document
              .querySelector<HTMLElement>(`[data-tab-key="${prevTab.key}"]`)
              ?.focus();
        }
        break;

      case "ArrowRight":
        event.preventDefault();
        if (index < tabs.length - 1) {
          const nextTab = tabs[index + 1];
          if (nextTab?.key)
            document
              .querySelector<HTMLElement>(`[data-tab-key="${nextTab.key}"]`)
              ?.focus();
        }
        break;

      case "Enter":
      case " ":
        event.preventDefault();
        if (event.ctrlKey || event.metaKey) {
          // Toggle selection with Ctrl/Cmd
          if (selectedPageKeys.includes(tab.key)) {
            setSelectedPageKeys(
              selectedPageKeys.filter((key) => key !== tab.key),
            );
          } else {
            setSelectedPageKeys([...selectedPageKeys, tab.key]);
          }
        } else if (event.shiftKey && selectedPageKeys.length > 0) {
          // Shift selection - select range from last selected to current
          const lastSelectedIndex = tabs.findIndex(
            (t) => t.key === selectedPageKeys[selectedPageKeys.length - 1],
          );

          if (lastSelectedIndex !== -1) {
            const start = Math.min(index, lastSelectedIndex);
            const end = Math.max(index, lastSelectedIndex);

            const keysInRange = tabs.slice(start, end + 1).map((t) => t.key);
            setSelectedPageKeys([
              ...new Set([...selectedPageKeys, ...keysInRange]),
            ]);
          }
        } else {
          // Regular activation - select only this tab and make it active
          setSelectedPageKeys([tab.key]);
          await setTab(index);
        }
        break;

      case "Delete":
        event.preventDefault();
        if (tab.closeable) {
          await handleCloseTab(index, event);
        }
        break;
    }
  };

  return (
    <div className="tab-view-container">
      {/* Tab bar */}
      <div
        className="tab-bar"
        role="tablist"
        aria-label="Page tabs"
        ref={tabBarRef}
        onContextMenu={handleBarContextMenu}
      >
        {tabs.map((tab, index) => (
          <div
            key={tab.key}
            data-tab-key={tab.key}
            className={`tab-item ${
              currentIndex === index ? "tab-item-active" : ""
            } ${
              selectedPageKeys.includes(tab.key)
                ? "tab-item-selected"
                : "tab-item-normal"
            } ${
              tab.type === "virtual"
                ? "tab-item-virtual"
                : tab.type === "search"
                  ? "tab-item-search"
                  : "tab-item-standard"
            }`}
            role="tab"
            tabIndex={0}
            aria-selected={activePageKey === tab.key}
            aria-controls={`panel-${tab.key}`}
            onClick={(e) => handleTabClick(index, e)}
            onContextMenu={(e) => handleTabContextMenu(index, e)}
            onKeyDown={(e) => handleTabKeyDown(index, e)}
          >
            {tab.type === "search" && (
              <MagnifyingGlassIcon className="tab-item-icon" />
            )}
            <span className={tab.closeable ? "tab-item-label" : undefined}>
              {tab.type === "virtual" && (
                <span className="tab-virtual-indicator">[V]</span>
              )}
              {tab.name}
            </span>
            {tab.closeable && (
              <button
                className="tab-close-button"
                onClick={(e) => handleCloseTab(index, e)}
                aria-label={`Close ${tab.name} tab`}
                tabIndex={-1} // Exclude from tab sequence, accessible via delete key
                disabled={
                  tab.type === "hydrus" &&
                  (!canCloseHydrusPages || closingHydrusTab)
                }
                title={
                  tab.type === "hydrus" && !canCloseHydrusPages
                    ? `Closing Hydrus pages needs Hydrus Client API v${CLOSE_PAGE_MIN_API_VERSION} or newer.`
                    : undefined
                }
              >
                <XMarkIcon className="tab-close-icon" />
              </button>
            )}
          </div>
        ))}
      </div>

      {/* Content area */}
      <div
        className="tab-content"
        role="tabpanel"
        id={`panel-${currentIndex}`}
        aria-labelledby={activePageKey || undefined}
      >
        {currentIndex === -1 || !tabs[currentIndex] ? (
          <div className="tab-empty-message">No page selected</div>
        ) : tabs[currentIndex].isGroup || tabs[currentIndex].tabs.length > 0 ? (
          <TabRow
            tabs={tabs[currentIndex].tabs}
            parentPageKey={tabs[currentIndex].key}
          />
        ) : (
          <PageView pageKey={tabs[currentIndex].key} />
        )}
      </div>

      {pendingClose && (
        <ConfirmModal
          title={
            pendingClose.kind === "single"
              ? `Close "${pendingClose.tab.name}"?`
              : pendingClose.title
          }
          message={
            pendingClose.kind === "single"
              ? pendingClose.warning
              : pendingClose.message
          }
          confirmLabel={
            pendingClose.kind === "single" ? "Close page" : "Close pages"
          }
          cancelLabel="Cancel"
          onCancel={() => setPendingClose(null)}
          onConfirm={() => {
            if (pendingClose.kind === "single") {
              const { tab } = pendingClose;
              setPendingClose(null);
              void closeHydrusTab(tab, true);
              return;
            }
            const { targets, fallback } = pendingClose;
            setPendingClose(null);
            void closePages(targets, fallback);
          }}
        />
      )}
      {pendingNewPage && (
        <NewPageModal
          title={newPageModalTitle(pendingNewPage.pageType)}
          requireSearch={pendingNewPage.pageType === HydrusPageType.FILE_SEARCH}
          description={
            pendingNewPage.pageType === HydrusPageType.FILE_SEARCH &&
            pendingServiceName
              ? `Search in "${pendingServiceName}". Hydrui can't change this page's search later.`
              : undefined
          }
          onCancel={() => setPendingNewPage(null)}
          onCreate={handleCreatePage}
        />
      )}
    </div>
  );
};

// TabView component to display and manage tabs
const TabView: React.FC = () => {
  const { initializeStartup } = usePageActions();

  const tabs = useTabs();

  // Resolve and load the configured startup state.
  useEffect(() => {
    initializeStartup();
  }, [initializeStartup]);

  return <TabRow tabs={tabs}></TabRow>;
};

export default TabView;
