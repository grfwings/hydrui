import { describe, expect, it, vi } from "vitest";

import { HydrusPageType } from "@/constants/imports";
import { Tab } from "@/hooks/useTabs";
import { MenuItem } from "@/store/contextMenuStore";

import {
  TabMenuHandlers,
  buildTabMenu,
  bulkCloseTitle,
  collectLeafTabs,
  countCloseTargets,
  getBulkCloseTargets,
} from "./tabMenu";

function makeTab(key: string, name: string, overrides: Partial<Tab> = {}): Tab {
  return {
    key,
    name,
    type: "hydrus",
    closeable: true,
    isGroup: false,
    tabs: [],
    ...overrides,
  };
}

const searchTab: Tab = {
  key: "search",
  name: "Search",
  type: "search",
  closeable: false,
  isGroup: false,
  tabs: [],
};

function makeHandlers(): TabMenuHandlers {
  return {
    closeTab: vi.fn(),
    closePages: vi.fn(),
    selectTab: vi.fn(),
    selectIndex: vi.fn(),
    createPage: vi.fn(),
    refreshTab: vi.fn(),
    refreshPages: vi.fn(),
  };
}

function ids(items: MenuItem[]): string[] {
  return items.map((item) => item.id);
}

describe("buildTabMenu", () => {
  const tabs = [
    searchTab,
    makeTab("inbox", "Inbox"),
    makeTab("urls", "URLs"),
    makeTab("folder", "Folder", { isGroup: true }),
  ];

  it("omits close and refresh items when the bar is right-clicked", () => {
    const items = buildTabMenu({
      tabs,
      currentIndex: 0,
      tabIndex: -1,
      canCloseHydrusPages: true,
      canCreateHydrusPages: true,
      services: {},
      handlers: makeHandlers(),
    });

    expect(ids(items)).toContain("pages");
    expect(ids(items)).toContain("select");
    expect(ids(items)).toContain("new-page");
    expect(ids(items)).not.toContain("close-page");
    expect(ids(items)).not.toContain("close-other");
    expect(ids(items)).not.toContain("refresh-page");
  });

  it("adds close and refresh items when a tab is right-clicked", () => {
    const items = buildTabMenu({
      tabs,
      currentIndex: 0,
      tabIndex: 1,
      canCloseHydrusPages: true,
      canCreateHydrusPages: true,
      services: {},
      handlers: makeHandlers(),
    });

    expect(ids(items)).toContain("close-page");
    expect(ids(items)).toContain("refresh-page");
  });

  it("only uses the Close submenu when both sides have targets", () => {
    const items = buildTabMenu({
      tabs,
      currentIndex: 0,
      tabIndex: 2,
      canCloseHydrusPages: true,
      canCreateHydrusPages: true,
      services: {},
      handlers: makeHandlers(),
    });
    const close = items.find((item) => item.id === "close");
    expect(close?.items?.map((item) => item.id)).toEqual([
      "close-other",
      "close-left",
      "close-right",
    ]);

    const edgeItems = buildTabMenu({
      tabs,
      currentIndex: 0,
      tabIndex: 1,
      canCloseHydrusPages: true,
      canCreateHydrusPages: true,
      services: {},
      handlers: makeHandlers(),
    });
    expect(edgeItems.some((item) => item.id === "close")).toBe(false);
    expect(edgeItems.find((item) => item.id === "close-other")?.label).toBe(
      "Close Other Pages",
    );
  });

  it("disables close and new page entries below their API versions", () => {
    const items = buildTabMenu({
      tabs,
      currentIndex: 0,
      tabIndex: 1,
      canCloseHydrusPages: false,
      canCreateHydrusPages: false,
      services: {},
      handlers: makeHandlers(),
    });

    expect(items.find((item) => item.id === "close-page")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "new-page")?.disabled).toBe(true);
  });

  it("never starts or ends with a divider or doubles one", () => {
    const items = buildTabMenu({
      tabs,
      currentIndex: 0,
      tabIndex: 1,
      canCloseHydrusPages: true,
      canCreateHydrusPages: true,
      services: {},
      handlers: makeHandlers(),
    });

    expect(items[0]?.divider).not.toBe(true);
    expect(items[items.length - 1]?.divider).not.toBe(true);
    for (let index = 1; index < items.length; index += 1) {
      expect(items[index]?.divider && items[index - 1]?.divider).not.toBe(true);
    }
  });
});

describe("getBulkCloseTargets", () => {
  const tabs = [
    searchTab,
    makeTab("inbox", "Inbox"),
    makeTab("urls", "URLs"),
    makeTab("folder", "Folder", { isGroup: true }),
  ];

  it("never includes the uncloseable search tab or the clicked tab", () => {
    const keys = (list: Tab[]) => list.map((tab) => tab.key);
    expect(keys(getBulkCloseTargets(tabs, 2, "other"))).toEqual([
      "inbox",
      "folder",
    ]);
    expect(keys(getBulkCloseTargets(tabs, 2, "left"))).toEqual(["inbox"]);
    expect(keys(getBulkCloseTargets(tabs, 2, "right"))).toEqual(["folder"]);
  });
});

describe("countCloseTargets", () => {
  it("counts a group as itself plus everything inside it", () => {
    const group = makeTab("folder", "Folder", {
      isGroup: true,
      tabs: [
        makeTab("one", "One"),
        makeTab("nested", "Nested", {
          isGroup: true,
          tabs: [makeTab("two", "Two")],
        }),
      ],
    });
    const virtual = makeTab("virtual", "Virtual", {
      type: "virtual",
      isGroup: false,
    });

    expect(countCloseTargets([group, virtual])).toBe(5);
  });
});

describe("bulkCloseTitle", () => {
  it("uses the singular for one page", () => {
    expect(bulkCloseTitle("other", 1)).toBe("Close 1 other page?");
    expect(bulkCloseTitle("right", 1)).toBe("Close 1 page to the right?");
  });

  it("uses the plural for several pages", () => {
    expect(bulkCloseTitle("left", 3)).toBe("Close 3 pages to the left?");
    expect(bulkCloseTitle("other", 3)).toBe("Close 3 other pages?");
  });
});

describe("collectLeafTabs", () => {
  it("labels nested leaves and skips empty pages of pages", () => {
    const tabs = [
      searchTab,
      makeTab("folder", "Folder", {
        isGroup: true,
        tabs: [
          makeTab("one", "One"),
          makeTab("empty", "Empty", { isGroup: true }),
          makeTab("nested", "Nested", {
            isGroup: true,
            tabs: [makeTab("two", "Two")],
          }),
        ],
      }),
    ];

    expect(
      collectLeafTabs(tabs).map((leaf) => [leaf.tab.key, leaf.label]),
    ).toEqual([
      ["search", "Search"],
      ["one", "Folder › One"],
      ["two", "Folder › Nested › Two"],
    ]);
  });
});

describe("buildTabMenu refresh", () => {
  it("refreshes every Hydrus leaf below a group", () => {
    const handlers = makeHandlers();
    const group = makeTab("folder", "Folder", {
      isGroup: true,
      tabs: [
        makeTab("one", "One"),
        makeTab("nested", "Nested", {
          isGroup: true,
          tabs: [makeTab("two", "Two")],
        }),
      ],
    });

    const items = buildTabMenu({
      tabs: [searchTab, group],
      currentIndex: 1,
      tabIndex: 1,
      canCloseHydrusPages: true,
      canCreateHydrusPages: true,
      services: {},
      handlers,
    });

    const refresh = items.find((item) => item.id === "refresh-pages");
    refresh?.onClick?.();

    const nested = group.tabs[1];
    if (!nested?.tabs[0]) {
      throw new Error("Nested tab fixture missing.");
    }
    expect(refresh?.label).toBe("Refresh All This Page's Pages");
    expect(handlers.refreshPages).toHaveBeenCalledWith([
      group.tabs[0],
      nested.tabs[0],
    ]);
  });

  it("passes the clicked group key to New Page", () => {
    const handlers = makeHandlers();
    const items = buildTabMenu({
      tabs: [searchTab, makeTab("folder", "Folder", { isGroup: true })],
      currentIndex: 1,
      tabIndex: 1,
      parentPageKey: "folder",
      canCloseHydrusPages: true,
      canCreateHydrusPages: true,
      services: {},
      handlers,
    });
    const newPage = items.find((item) => item.id === "new-page");
    const download = newPage?.items?.find(
      (item) => item.id === "new-page-download",
    );
    const urls = download?.items?.find(
      (item) => item.id === "new-page-download-urls",
    );
    urls?.onClick?.();

    expect(handlers.createPage).toHaveBeenCalledWith({
      pageType: HydrusPageType.URL_DOWNLOADER,
      parentPageKey: "folder",
    });
  });
});
