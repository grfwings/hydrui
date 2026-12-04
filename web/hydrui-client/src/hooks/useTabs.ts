import { useMemo } from "react";

import { Page } from "@/api/types";
import { HYDRUI_TEMP_RETRY_PAGE_NAME } from "@/constants/imports";

import { usePageStore } from "../store/pageStore";
import { SEARCH_PAGE_KEY } from "../store/pageStore";

export interface Tab {
  key: string;
  name: string;
  type: "search" | "hydrus" | "virtual";
  closeable: boolean;
  tabs: Tab[];
}

export function tabContainsKey(tab: Tab, key: string): boolean {
  return (
    tab.key === key || tab.tabs.some((child) => tabContainsKey(child, key))
  );
}

export function resolveActiveTabIndex(
  tabs: Tab[],
  activePageKey: string | null,
  currentIndex: number,
): number {
  if (!activePageKey) {
    return -1;
  }

  const currentTab = tabs[currentIndex];
  if (currentTab && tabContainsKey(currentTab, activePageKey)) {
    return currentIndex;
  }

  return tabs.findIndex((tab) => tabContainsKey(tab, activePageKey));
}

function hydrusPageToTab(page: Page): Tab {
  return {
    key: page.page_key,
    name: page.name,
    type: "hydrus" as const,
    closeable: true,
    tabs: (page.pages ?? [])
      .filter((child) => child.name !== HYDRUI_TEMP_RETRY_PAGE_NAME)
      .map(hydrusPageToTab),
  };
}

export function useTabs(): Tab[] {
  const { pages, virtualPages, virtualPageKeys } = usePageStore();

  return useMemo(() => {
    const tabs: Tab[] = [
      // Search tab is always first
      {
        key: SEARCH_PAGE_KEY,
        name: "Search",
        type: "search",
        closeable: false,
        tabs: [],
      },
      // Hydrus pages (excluding ephemeral retry tabs)
      ...pages
        .filter((page) => page.name !== HYDRUI_TEMP_RETRY_PAGE_NAME)
        .map(hydrusPageToTab),
      // Virtual pages in their specified order
      ...virtualPageKeys.map((key) => ({
        key,
        name: virtualPages[key]?.name ?? "",
        type: "virtual" as const,
        closeable: true,
        tabs: [],
      })),
    ];

    return tabs;
  }, [pages, virtualPages, virtualPageKeys]);
}
