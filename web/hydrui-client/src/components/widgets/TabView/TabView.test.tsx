import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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
import { client } from "@/store/apiStore";
import { SEARCH_PAGE_KEY, usePageStore } from "@/store/pageStore";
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

function renderTabView(hydrusApiVersion: number, hydrusPages = pages) {
  usePageStore.setState({
    startupInitialized: true,
    pages: hydrusPages,
    virtualPages: {},
    virtualPageKeys: [],
    selectedPageKeys: [],
    activePageKey: SEARCH_PAGE_KEY,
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
