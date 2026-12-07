import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import {
  type MockInstance,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { Page } from "@/api/types";
import { HydrusPageType } from "@/constants/imports";
import { ServiceType } from "@/constants/services";
import { client } from "@/store/apiStore";
import { MenuItem, useContextMenuStore } from "@/store/contextMenuStore";
import { SEARCH_PAGE_KEY, usePageStore } from "@/store/pageStore";
import { useServicesStore } from "@/store/servicesStore";
import { useToastStore } from "@/store/toastStore";

import TabView from "./TabView";

vi.mock("focus-trap-react", () => ({
  FocusTrap: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock("@/components/widgets/PageView/PageView", () => ({
  default: ({ pageKey }: { pageKey: string }) => (
    <div data-testid="page-view">{pageKey}</div>
  ),
}));

const pages: Page[] = [
  { name: "Inbox", page_key: "inbox", page_type: HydrusPageType.FILE_SEARCH },
  {
    name: "URLs",
    page_key: "urls",
    page_type: HydrusPageType.URL_DOWNLOADER,
  },
  {
    name: "Folder",
    page_key: "folder",
    page_type: HydrusPageType.PAGE_OF_PAGES,
    pages: [
      { name: "One", page_key: "one", page_type: HydrusPageType.FILE_SEARCH },
      { name: "Two", page_key: "two", page_type: HydrusPageType.FILE_SEARCH },
    ],
  },
];

function renderTabView(
  hydrusApiVersion: number,
  hydrusPages = pages,
  activePageKey: string = SEARCH_PAGE_KEY,
) {
  usePageStore.setState({
    startupInitialized: true,
    pages: hydrusPages,
    virtualPages: {},
    virtualPageKeys: [],
    selectedPageKeys: [],
    activePageKey,
    pageType: "search",
    hydrusApiVersion,
  });
  return render(<TabView />);
}

function mockUrlQueue(
  itemCount: number,
  processedCount: number,
  paused: boolean,
) {
  return vi
    .spyOn(client, "getPageInfo")
    .mockImplementation(async (pageKey) => ({
      version: 97,
      hydrus_version: 1,
      page_info: {
        name: "URLs",
        page_key: pageKey,
        page_state: 0,
        page_type: HydrusPageType.URL_DOWNLOADER,
        is_media_page: true,
        management: {
          urls_import: {
            files_paused: paused,
            imports: {
              total_processed: processedCount,
              total_to_process: itemCount,
            },
          },
        },
      },
    }));
}

describe("TabView closing Hydrus pages", () => {
  let closeHydrusPage: MockInstance<
    ReturnType<typeof usePageStore.getState>["actions"]["closeHydrusPage"]
  >;

  beforeEach(() => {
    closeHydrusPage = vi
      .spyOn(usePageStore.getState().actions, "closeHydrusPage")
      .mockResolvedValue();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("disables the close button on Hydrus Client API versions before v97", () => {
    renderTabView(96);

    const button = screen.getByLabelText("Close Inbox tab");
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute(
      "title",
      "Closing Hydrus pages needs Hydrus Client API v97 or newer.",
    );

    fireEvent.keyDown(screen.getByText("Inbox"), { key: "Delete" });
    expect(closeHydrusPage).not.toHaveBeenCalled();
  });

  it("closes a file search page without asking", async () => {
    renderTabView(97);

    const button = screen.getByLabelText("Close Inbox tab");
    expect(button).toBeEnabled();
    fireEvent.click(button);

    await waitFor(() =>
      expect(closeHydrusPage).toHaveBeenCalledWith("inbox", {
        pageKey: SEARCH_PAGE_KEY,
        type: "search",
      }),
    );
    expect(screen.queryByText('Close "Inbox"?')).not.toBeInTheDocument();
  });

  it("closes an empty URL downloader without asking", async () => {
    const getPageInfo = mockUrlQueue(0, 0, false);
    renderTabView(97);

    fireEvent.keyDown(screen.getByText("URLs"), { key: "Delete" });

    await waitFor(() => expect(closeHydrusPage).toHaveBeenCalledTimes(1));
    expect(getPageInfo).toHaveBeenCalledWith("urls", true);
    expect(screen.queryByText('Close "URLs"?')).not.toBeInTheDocument();
  });

  it.each([
    [2, 1, false, '"URLs" is still importing.'],
    [2, 2, false, '"URLs" holds 2 import items.'],
    [2, 1, true, '"URLs" holds 2 import items.'],
  ])(
    "asks before closing a URL downloader with %i items, %i processed, paused=%s",
    async (itemCount, processedCount, paused, warning) => {
      mockUrlQueue(itemCount, processedCount, paused);
      renderTabView(97);

      fireEvent.click(screen.getByLabelText("Close URLs tab"));

      expect(
        await screen.findByText(
          `${warning} Hydrui can't reopen closed Hydrus pages.`,
        ),
      ).toBeInTheDocument();
      expect(closeHydrusPage).not.toHaveBeenCalled();

      fireEvent.click(screen.getByText("Close page"));

      await waitFor(() =>
        expect(closeHydrusPage).toHaveBeenCalledWith("urls", {
          pageKey: "inbox",
          type: "hydrus",
        }),
      );
    },
  );

  it("closes a group of file search pages without asking", async () => {
    const getPageInfo = vi.spyOn(client, "getPageInfo");
    renderTabView(97);

    fireEvent.click(screen.getByLabelText("Close Folder tab"));

    await waitFor(() => expect(closeHydrusPage).toHaveBeenCalledTimes(1));
    expect(getPageInfo).not.toHaveBeenCalled();
    expect(screen.queryByText('Close "Folder"?')).not.toBeInTheDocument();
  });

  it("asks when a nested importer has items and keeps the group on cancel", async () => {
    const getPageInfo = mockUrlQueue(1, 1, false);
    renderTabView(97, [
      {
        name: "Folder",
        page_key: "folder",
        pages: [
          {
            name: "Nested folder",
            page_key: "nested",
            pages: [
              {
                name: "Nested URLs",
                page_key: "nested-urls",
                page_type: HydrusPageType.URL_DOWNLOADER,
              },
            ],
          },
        ],
      },
    ]);

    fireEvent.click(screen.getByLabelText("Close Folder tab"));

    expect(
      await screen.findByText(
        `"Nested URLs" holds 1 import item. Closing this group also closes the pages inside it. Hydrui can't reopen closed Hydrus pages.`,
      ),
    ).toBeInTheDocument();
    expect(getPageInfo).toHaveBeenCalledWith("nested-urls", true);

    fireEvent.click(screen.getByText("Cancel"));

    expect(screen.queryByText('Close "Folder"?')).not.toBeInTheDocument();
    expect(closeHydrusPage).not.toHaveBeenCalled();
  });

  it("asks before closing an importer whose queue cannot be checked", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(client, "getPageInfo").mockRejectedValue(new Error("Unavailable"));
    renderTabView(97);

    fireEvent.click(screen.getByLabelText("Close URLs tab"));

    expect(
      await screen.findByText(/couldn't check the import queue for "URLs"/),
    ).toBeInTheDocument();
    expect(closeHydrusPage).not.toHaveBeenCalled();
  });

  it("shows an error when Hydrus does not close the page", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    closeHydrusPage.mockRejectedValue(new Error("404"));
    const addToast = vi.spyOn(useToastStore.getState().actions, "addToast");
    renderTabView(97);

    fireEvent.click(screen.getByLabelText("Close Inbox tab"));

    await waitFor(() =>
      expect(addToast).toHaveBeenCalledWith(
        'Failed to close page "Inbox".',
        "error",
      ),
    );
  });
});

function findItem(items: MenuItem[], id: string): MenuItem {
  const found = items.find((item) => item.id === id);
  if (!found) {
    throw new Error(`Menu item "${id}" not found.`);
  }
  return found;
}

function submenu(items: MenuItem[], id: string): MenuItem[] {
  const item = findItem(items, id);
  if (!item.items) {
    throw new Error(`Menu item "${id}" has no submenu.`);
  }
  return item.items;
}

function openBarMenu(): MenuItem[] {
  const bar = screen.getByRole("tablist");
  fireEvent.contextMenu(bar, { clientX: 10, clientY: 10 });
  return useContextMenuStore.getState().items;
}

describe("TabView tab bar context menu", () => {
  const service = (name: string, type: ServiceType) => ({
    name,
    type,
    type_pretty: "",
  });

  afterEach(() => {
    act(() => {
      useContextMenuStore.getState().actions.closeMenu();
      useServicesStore.setState({ services: {} });
    });
    vi.restoreAllMocks();
  });

  it("shows only the empty-space items when the bar itself is right-clicked", () => {
    renderTabView(97);

    const items = openBarMenu();

    expect(items.map((item) => item.id)).toEqual(
      expect.arrayContaining(["pages", "select", "new-page"]),
    );
    expect(items.some((item) => item.id === "close-page")).toBe(false);
    expect(items.some((item) => item.id === "close-other")).toBe(false);
    expect(items.some((item) => item.id === "close")).toBe(false);
    expect(items.some((item) => item.id === "refresh-page")).toBe(false);
  });

  it("shows the on-tab items without falling back to the empty-space menu", () => {
    renderTabView(97);

    fireEvent.contextMenu(screen.getByText("Inbox"), {
      clientX: 10,
      clientY: 10,
    });
    const items = useContextMenuStore.getState().items;

    expect(findItem(items, "close-page").disabled).toBe(false);
    expect(findItem(items, "refresh-page").label).toBe("Refresh This Page");
    // Inbox is the first closeable tab, so there is no left-hand target.
    expect(findItem(items, "close-other").label).toBe("Close Other Pages");
  });

  it("disables New Page below Client API v93", () => {
    renderTabView(92);

    const newPage = findItem(openBarMenu(), "new-page");

    expect(newPage.disabled).toBe(true);
    expect(newPage.description).toBe(
      "Creating Hydrus pages needs Hydrus Client API v93 or newer.",
    );
  });

  it("offers only file search and download pages", () => {
    renderTabView(93);

    const newPage = findItem(openBarMenu(), "new-page");

    expect(newPage.items?.map((item) => item.id)).toEqual([
      "new-page-file-search",
      "new-page-download",
    ]);
  });

  it("opens a dialog and creates a URL downloader from New Page › Download › URLs", async () => {
    const createHydrusPage = vi
      .spyOn(usePageStore.getState().actions, "createHydrusPage")
      .mockResolvedValue("new-page-key");
    renderTabView(93);

    const items = openBarMenu();
    const newPage = findItem(items, "new-page");
    expect(newPage.disabled).toBe(false);
    const urls = findItem(
      submenu(submenu(items, "new-page"), "new-page-download"),
      "new-page-download-urls",
    );

    await act(async () => {
      urls.onClick?.();
    });

    expect(createHydrusPage).not.toHaveBeenCalled();
    expect(
      await screen.findByText("New URL Downloader Page"),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "My URLs" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create Page" }));

    expect(createHydrusPage).toHaveBeenCalledWith({
      pageType: HydrusPageType.URL_DOWNLOADER,
      pageName: "My URLs",
    });
  });

  it("creates a Simple Downloader immediately without a dialog", async () => {
    const createHydrusPage = vi
      .spyOn(usePageStore.getState().actions, "createHydrusPage")
      .mockResolvedValue("new-page-key");
    renderTabView(93);

    const simple = findItem(
      submenu(submenu(openBarMenu(), "new-page"), "new-page-download"),
      "new-page-download-simple",
    );

    await act(async () => {
      simple.onClick?.();
    });

    expect(createHydrusPage).toHaveBeenCalledWith({
      pageType: HydrusPageType.SIMPLE_DOWNLOADER,
    });
    expect(
      screen.queryByRole("button", { name: "Create Page" }),
    ).not.toBeInTheDocument();
  });

  it("creates nothing when the new page dialog is cancelled", async () => {
    const createHydrusPage = vi
      .spyOn(usePageStore.getState().actions, "createHydrusPage")
      .mockResolvedValue("new-page-key");
    renderTabView(93);

    const urls = findItem(
      submenu(submenu(openBarMenu(), "new-page"), "new-page-download"),
      "new-page-download-urls",
    );
    await act(async () => {
      urls.onClick?.();
    });

    expect(
      await screen.findByText("New URL Downloader Page"),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(createHydrusPage).not.toHaveBeenCalled();
    expect(screen.queryByText("New URL Downloader Page")).toBeNull();
  });

  it("creates pages inside the owning group from a nested row", async () => {
    const createHydrusPage = vi
      .spyOn(usePageStore.getState().actions, "createHydrusPage")
      .mockResolvedValue("new-page-key");
    renderTabView(93, pages, "one");

    const bars = screen.getAllByRole("tablist");
    const nestedBar = bars[1];
    if (!nestedBar) {
      throw new Error("Nested tab bar not found.");
    }
    fireEvent.contextMenu(nestedBar, { clientX: 10, clientY: 10 });
    const items = useContextMenuStore.getState().items;
    const urls = findItem(
      submenu(submenu(items, "new-page"), "new-page-download"),
      "new-page-download-urls",
    );

    await act(async () => {
      urls.onClick?.();
    });

    expect(createHydrusPage).not.toHaveBeenCalled();
    expect(
      await screen.findByText("New URL Downloader Page"),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Nested URLs" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create Page" }));

    expect(createHydrusPage).toHaveBeenCalledWith({
      pageType: HydrusPageType.URL_DOWNLOADER,
      parentPageKey: "folder",
      pageName: "Nested URLs",
    });
  });

  it("lists file services in the Hydrus order and passes the service key and search", async () => {
    useServicesStore.setState({
      services: {
        "local-b": service("Beta", ServiceType.LOCAL_FILE_DOMAIN),
        "local-a": service("Alpha", ServiceType.LOCAL_FILE_DOMAIN),
        all: service("All My Files", ServiceType.COMBINED_LOCAL_MEDIA),
        trash: service("Trash", ServiceType.LOCAL_FILE_TRASH_DOMAIN),
        storage: service("Local File Storage", ServiceType.COMBINED_LOCAL_FILE),
        repo: service("Repo", ServiceType.FILE_REPOSITORY),
        tags: service("Tags", ServiceType.LOCAL_TAG),
      },
    });
    const createHydrusPage = vi
      .spyOn(usePageStore.getState().actions, "createHydrusPage")
      .mockResolvedValue("new-page-key");
    renderTabView(93);

    const fileSearchItems = submenu(
      submenu(openBarMenu(), "new-page"),
      "new-page-file-search",
    );
    expect(fileSearchItems.map((item) => item.label)).toEqual([
      "Alpha",
      "Beta",
      "All My Files",
      "Trash",
      "Local File Storage",
      "Repo",
    ]);

    await act(async () => {
      findItem(fileSearchItems, "new-page-file-search-local-a").onClick?.();
    });

    expect(createHydrusPage).not.toHaveBeenCalled();
    expect(
      await screen.findByText(
        `Search in "Alpha". Hydrui can't change this page's search later.`,
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create Page" })).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Alpha inbox" },
    });
    const searchInput = screen.getByPlaceholderText("Search tags...");
    fireEvent.change(searchInput, { target: { value: "system:inbox" } });
    fireEvent.keyDown(searchInput, { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: "Create Page" }));

    expect(createHydrusPage).toHaveBeenCalledWith({
      pageType: HydrusPageType.FILE_SEARCH,
      fileServiceKey: "local-a",
      pageName: "Alpha inbox",
      tags: ["system:inbox"],
    });
  });

  it("omits 'all my files' when there is only one local file domain", () => {
    useServicesStore.setState({
      services: {
        only: service("Only", ServiceType.LOCAL_FILE_DOMAIN),
        all: service("All My Files", ServiceType.COMBINED_LOCAL_MEDIA),
      },
    });
    renderTabView(93);

    const fileSearchItems = submenu(
      submenu(openBarMenu(), "new-page"),
      "new-page-file-search",
    );

    expect(fileSearchItems.map((item) => item.label)).toEqual(["Only"]);
  });

  it("shows an error toast when Hydrus does not create the page", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(
      usePageStore.getState().actions,
      "createHydrusPage",
    ).mockRejectedValue(new Error("Hydrus rejected the page"));
    const addToast = vi.spyOn(useToastStore.getState().actions, "addToast");
    renderTabView(93);

    const urls = findItem(
      submenu(submenu(openBarMenu(), "new-page"), "new-page-download"),
      "new-page-download-urls",
    );
    await act(async () => {
      urls.onClick?.();
    });
    fireEvent.click(screen.getByRole("button", { name: "Create Page" }));

    await waitFor(() =>
      expect(addToast).toHaveBeenCalledWith(
        "Failed to create a Hydrus page.",
        "error",
      ),
    );
  });

  it("confirms and closes bulk targets right to left", async () => {
    const closeHydrusPage = vi
      .spyOn(usePageStore.getState().actions, "closeHydrusPage")
      .mockResolvedValue();
    const removeVirtualPage = vi
      .spyOn(usePageStore.getState().actions, "removeVirtualPage")
      .mockImplementation(() => {});
    renderTabView(97);
    act(() => {
      usePageStore.setState({
        virtualPages: { v1: { name: "Virtual", fileIds: [] } },
        virtualPageKeys: ["v1"],
      });
    });

    fireEvent.contextMenu(screen.getByText("URLs"), {
      clientX: 10,
      clientY: 10,
    });
    const closeRight = findItem(
      submenu(useContextMenuStore.getState().items, "close"),
      "close-right",
    );

    await act(async () => {
      closeRight.onClick?.();
    });

    expect(
      await screen.findByText("Close 4 pages to the right?"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Closing a group also closes the pages inside it. Hydrui can't reopen closed Hydrus pages.",
      ),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByText("Close pages"));

    await waitFor(() =>
      expect(closeHydrusPage).toHaveBeenCalledWith("folder", {
        pageKey: "urls",
        type: "hydrus",
      }),
    );
    expect(closeHydrusPage).toHaveBeenCalledTimes(1);
    expect(removeVirtualPage).toHaveBeenCalledWith("v1");
    expect(removeVirtualPage.mock.invocationCallOrder[0] ?? 0).toBeLessThan(
      closeHydrusPage.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it("disables bulk close below Client API v97 when a Hydrus page is involved", () => {
    renderTabView(96);

    fireEvent.contextMenu(screen.getByText("URLs"), {
      clientX: 10,
      clientY: 10,
    });
    const items = useContextMenuStore.getState().items;

    expect(findItem(items, "close-page").disabled).toBe(true);
    const closeRight = findItem(submenu(items, "close"), "close-right");
    expect(closeRight.disabled).toBe(true);
    expect(closeRight.description).toBe(
      "Closing Hydrus pages needs Hydrus Client API v97 or newer.",
    );
  });

  it("selects the first and last pages from the Select submenu", () => {
    const setPage = vi
      .spyOn(usePageStore.getState().actions, "setPage")
      .mockResolvedValue();
    renderTabView(
      97,
      [
        ...pages,
        {
          name: "Extra",
          page_key: "extra",
          page_type: HydrusPageType.FILE_SEARCH,
        },
      ],
      "urls",
    );

    const selectItems = submenu(openBarMenu(), "select");
    act(() => {
      findItem(selectItems, "select-first").onClick?.();
    });
    expect(setPage).toHaveBeenCalledWith(SEARCH_PAGE_KEY, "search");

    setPage.mockClear();
    act(() => {
      findItem(selectItems, "select-last").onClick?.();
    });
    expect(setPage).toHaveBeenCalledWith("extra", "hydrus");
  });

  it("renders an empty nested tab bar for a page of pages with no children", () => {
    renderTabView(
      97,
      [
        {
          name: "Empty",
          page_key: "empty",
          page_type: HydrusPageType.PAGE_OF_PAGES,
          pages: [],
        },
      ],
      "empty",
    );

    const bars = screen.getAllByRole("tablist");
    expect(bars).toHaveLength(2);
    const nestedBar = bars[1];
    if (!nestedBar) {
      throw new Error("Nested tab bar not found.");
    }
    expect(nestedBar.querySelectorAll('[role="tab"]')).toHaveLength(0);
    expect(screen.queryByTestId("page-view")).not.toBeInTheDocument();

    fireEvent.contextMenu(nestedBar, { clientX: 10, clientY: 10 });
    const items = useContextMenuStore.getState().items;
    expect(items.some((item) => item.id === "new-page")).toBe(true);
    expect(items.some((item) => item.id === "close-page")).toBe(false);
    expect(items.some((item) => item.id === "refresh-page")).toBe(false);
  });
});
