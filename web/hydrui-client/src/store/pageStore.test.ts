import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FileRelationship } from "@/constants/relationships";
import { SortFilesBy } from "@/constants/sort";

import { client } from "./apiStore";
import { SEARCH_PAGE_KEY, usePageStore } from "./pageStore";
import { usePreferencesStore } from "./preferencesStore";
import { useSearchStore } from "./searchStore";

function metadataResponse(fileIds: number[]) {
  return {
    version: 1,
    hydrus_version: 1,
    metadata: fileIds.map((fileId) => ({
      file_id: fileId,
      hash: `hash-${fileId}`,
    })),
  };
}

function resetPageStore() {
  usePageStore.setState({
    fileIds: [],
    fileIdToIndex: new Map(),
    loadedFiles: [],
    loadedFileCount: 0,
    totalFileCount: 0,
    isLoadingFiles: false,
    isLoadingPaused: false,
    isLoadingAwake: false,
    lastRequestId: 0,
    currentAbortController: null,
    metadataLoadController: null,
    error: null,
    activePageKey: null,
    pageType: "search",
    virtualPages: {},
    virtualPageKeys: [],
    eagerLoadPageKeys: [],
    selectedFilesByPage: {},
    activeFileByPage: {},
  });
}

function prepareRelationshipSelection(selected: number[], active: number) {
  usePageStore.setState({
    activePageKey: "page-1",
    pageType: "hydrus",
    fileIds: selected,
    fileIdToIndex: new Map(selected.map((fileId, index) => [fileId, index])),
    loadedFiles: selected.map((fileId) => ({
      file_id: fileId,
      hash: `hash-${fileId}`,
    })),
    selectedFilesByPage: { "page-1": selected },
    activeFileByPage: { "page-1": active },
  });

  return vi
    .spyOn(usePageStore.getState().actions, "refreshFileMetadata")
    .mockResolvedValue(undefined);
}

describe("pageStore relationship actions", () => {
  beforeEach(() => {
    resetPageStore();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("sets the focused file as better than every other selected file", async () => {
    const setFileRelationships = vi
      .spyOn(client, "setFileRelationships")
      .mockResolvedValue(undefined);
    const refresh = prepareRelationshipSelection([1, 2, 3], 1);

    await usePageStore.getState().actions.markActiveFileAsBetter();

    expect(setFileRelationships).toHaveBeenCalledWith({
      relationships: [
        {
          hash_a: "hash-1",
          hash_b: "hash-2",
          relationship: FileRelationship.A_BETTER,
          do_default_content_merge: true,
        },
        {
          hash_a: "hash-1",
          hash_b: "hash-3",
          relationship: FileRelationship.A_BETTER,
          do_default_content_merge: true,
        },
      ],
    });
    expect(refresh).toHaveBeenCalledWith([1, 2, 3]);
  });

  it("sets the focused file as the same quality as every other selected file", async () => {
    const setFileRelationships = vi
      .spyOn(client, "setFileRelationships")
      .mockResolvedValue(undefined);
    prepareRelationshipSelection([1, 2, 3], 2);

    await usePageStore.getState().actions.markActiveFileAsSameQuality();

    expect(setFileRelationships).toHaveBeenCalledWith({
      relationships: [
        {
          hash_a: "hash-2",
          hash_b: "hash-1",
          relationship: FileRelationship.SAME_QUALITY,
          do_default_content_merge: true,
        },
        {
          hash_a: "hash-2",
          hash_b: "hash-3",
          relationship: FileRelationship.SAME_QUALITY,
          do_default_content_merge: true,
        },
      ],
    });
  });

  it("sets every selected pair as alternates", async () => {
    const setFileRelationships = vi
      .spyOn(client, "setFileRelationships")
      .mockResolvedValue(undefined);
    prepareRelationshipSelection([1, 2, 3], 1);

    await usePageStore.getState().actions.markSelectedFilesAsAlternates();

    expect(setFileRelationships).toHaveBeenCalledWith({
      relationships: [
        {
          hash_a: "hash-1",
          hash_b: "hash-2",
          relationship: FileRelationship.ALTERNATES,
          do_default_content_merge: true,
        },
        {
          hash_a: "hash-1",
          hash_b: "hash-3",
          relationship: FileRelationship.ALTERNATES,
          do_default_content_merge: true,
        },
        {
          hash_a: "hash-2",
          hash_b: "hash-3",
          relationship: FileRelationship.ALTERNATES,
          do_default_content_merge: true,
        },
      ],
    });
  });

  it("sets the focused file as the king of its group", async () => {
    const setKings = vi.spyOn(client, "setKings").mockResolvedValue(undefined);
    const refresh = prepareRelationshipSelection([1, 2], 2);

    await usePageStore.getState().actions.markActiveFileAsKing();

    expect(setKings).toHaveBeenCalledWith([2]);
    expect(refresh).toHaveBeenCalledWith([2]);
  });
});

describe("pageStore refreshPage", () => {
  beforeEach(() => {
    resetPageStore();
    useSearchStore.setState({
      searchTags: ["inbox"],
      searchSort: SortFilesBy.IMPORT_TIME,
      searchAscending: false,
      searchResults: [],
      searchStatus: "initial",
      searchError: null,
      autoSearch: false,
      cancelSearch: null,
      serial: 0,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reruns the current search once when refreshing the search page", async () => {
    const searchFiles = vi.spyOn(client, "searchFiles").mockResolvedValue({
      version: 1,
      hydrus_version: 1,
      file_ids: [10, 20],
    });
    useSearchStore.setState({
      searchTags: ["character:test"],
      searchResults: [1],
      searchStatus: "loaded",
      autoSearch: false,
    });
    const updatePageContents = vi
      .spyOn(usePageStore.getState().actions, "updatePageContents")
      .mockResolvedValue(undefined);
    const performSearch = vi.spyOn(
      useSearchStore.getState().actions,
      "performSearch",
    );
    usePageStore.setState({
      activePageKey: SEARCH_PAGE_KEY,
      pageType: "search",
    });

    await usePageStore
      .getState()
      .actions.refreshPage(SEARCH_PAGE_KEY, "search");

    expect(performSearch).toHaveBeenCalledTimes(1);
    expect(searchFiles).toHaveBeenCalledTimes(1);
    expect(searchFiles).toHaveBeenCalledWith(
      {
        tags: ["character:test"],
        file_sort_type: SortFilesBy.IMPORT_TIME,
        file_sort_asc: false,
      },
      expect.anything(),
    );
    expect(updatePageContents).toHaveBeenCalledTimes(1);
    expect(updatePageContents).toHaveBeenCalledWith(SEARCH_PAGE_KEY, "search");
  });

  it("keeps the server's search results when refreshing a query page", async () => {
    const searchFiles = vi.spyOn(client, "searchFiles").mockResolvedValue({
      version: 1,
      hydrus_version: 1,
      file_ids: [101, 102],
    });
    const getFileMetadata = vi
      .spyOn(client, "getFileMetadata")
      .mockResolvedValue(metadataResponse([101, 102]));
    useSearchStore.setState({
      searchTags: ["character:test"],
      searchResults: [1],
      searchStatus: "loaded",
      autoSearch: false,
    });
    usePageStore.setState({
      activePageKey: SEARCH_PAGE_KEY,
      pageType: "search",
    });

    await usePageStore
      .getState()
      .actions.refreshPage(SEARCH_PAGE_KEY, "search");

    await vi.waitFor(() => {
      expect(usePageStore.getState().fileIds).toEqual([101, 102]);
    });
    expect(searchFiles).toHaveBeenCalledWith(
      expect.objectContaining({ tags: ["character:test"] }),
      expect.anything(),
    );
    expect(getFileMetadata).toHaveBeenCalledWith([101, 102], expect.anything());
  });

  it("uses the existing Hydrus refresh and poll flow", async () => {
    const refreshPage = vi
      .spyOn(client, "refreshPage")
      .mockResolvedValue(undefined);
    const getPageInfo = vi.spyOn(client, "getPageInfo").mockResolvedValue({
      version: 1,
      hydrus_version: 1,
      page_info: {
        name: "Inbox",
        page_key: "page-1",
        page_state: 0,
        page_type: 0,
        is_media_page: true,
        media: { num_files: 2, hash_ids: [1, 2] },
      },
    });
    const updatePageContents = vi
      .spyOn(usePageStore.getState().actions, "updatePageContents")
      .mockResolvedValue(undefined);
    usePageStore.setState({
      activePageKey: "page-1",
      pageType: "hydrus",
    });

    await usePageStore.getState().actions.refreshPage("page-1", "hydrus");

    expect(refreshPage).toHaveBeenCalledWith("page-1");
    expect(getPageInfo).toHaveBeenCalledWith("page-1");
    expect(updatePageContents).toHaveBeenCalledWith("page-1", "hydrus");
  });

  it("refreshes virtual page metadata from its existing file IDs without searching", async () => {
    const searchFiles = vi.spyOn(client, "searchFiles");
    const getFileMetadata = vi
      .spyOn(client, "getFileMetadata")
      .mockResolvedValue(metadataResponse([7, 8]));
    usePageStore.setState({
      activePageKey: "virtual-1",
      pageType: "virtual",
      virtualPages: {
        "virtual-1": { name: "Manual", fileIds: [7, 8] },
      },
    });

    await usePageStore.getState().actions.refreshPage("virtual-1", "virtual");

    expect(searchFiles).not.toHaveBeenCalled();
    expect(getFileMetadata).toHaveBeenCalledWith([7, 8], expect.anything());
    expect(usePageStore.getState().fileIds).toEqual([7, 8]);
    expect(usePageStore.getState().virtualPages["virtual-1"]?.fileIds).toEqual([
      7, 8,
    ]);
  });
});

describe("pageStore eager metadata loading", () => {
  const FILE_COUNT = 1000;
  const THRESHOLD = 512;

  beforeEach(() => {
    resetPageStore();
    usePreferencesStore.setState({ eagerLoadThreshold: THRESHOLD });
    useSearchStore.setState({
      searchTags: ["inbox"],
      searchResults: Array.from(
        { length: FILE_COUNT },
        (_, index) => index + 1,
      ),
      searchStatus: "loaded",
      autoSearch: false,
      cancelSearch: null,
      serial: 0,
    });
    vi.spyOn(client, "getFileMetadata").mockImplementation(async (fileIds) =>
      metadataResponse(fileIds),
    );
  });

  afterEach(() => {
    usePageStore.getState().actions.cancelCurrentPageLoad();
    vi.restoreAllMocks();
  });

  function startLoading() {
    usePageStore.setState({
      activePageKey: SEARCH_PAGE_KEY,
      pageType: "search",
    });
    void usePageStore
      .getState()
      .actions.updatePageContents(SEARCH_PAGE_KEY, "search");
  }

  it("loads up to the threshold, then pauses the rest", async () => {
    startLoading();

    await vi.waitFor(() =>
      expect(usePageStore.getState().isLoadingPaused).toBe(true),
    );
    expect(usePageStore.getState().loadedFileCount).toBe(THRESHOLD);

    // Nothing more is fetched until the page is resumed.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(usePageStore.getState().loadedFileCount).toBe(THRESHOLD);
  });

  it("loads the rest and remembers the page when resumed", async () => {
    startLoading();
    await vi.waitFor(() =>
      expect(usePageStore.getState().isLoadingPaused).toBe(true),
    );

    usePageStore.getState().actions.setIsLoadingPaused(false);

    await vi.waitFor(() =>
      expect(usePageStore.getState().loadedFileCount).toBe(FILE_COUNT),
    );
    expect(usePageStore.getState().isLoadingPaused).toBe(false);
    expect(usePageStore.getState().eagerLoadPageKeys).toEqual([
      SEARCH_PAGE_KEY,
    ]);
  });

  it("does not pause a remembered page on the next load", async () => {
    usePageStore.setState({ eagerLoadPageKeys: [SEARCH_PAGE_KEY] });
    startLoading();

    await vi.waitFor(() =>
      expect(usePageStore.getState().loadedFileCount).toBe(FILE_COUNT),
    );
    expect(usePageStore.getState().isLoadingPaused).toBe(false);
  });

  it("forgets the page when loading is paused again", () => {
    usePageStore.setState({
      activePageKey: SEARCH_PAGE_KEY,
      eagerLoadPageKeys: [SEARCH_PAGE_KEY],
    });

    usePageStore.getState().actions.setIsLoadingPaused(true);

    expect(usePageStore.getState().eagerLoadPageKeys).toEqual([]);
  });

  it("cancels a paused load without resuming or remembering it", async () => {
    startLoading();
    await vi.waitFor(() =>
      expect(usePageStore.getState().isLoadingPaused).toBe(true),
    );
    const fetches = vi.mocked(client.getFileMetadata).mock.calls.length;

    usePageStore.getState().actions.cancelCurrentPageLoad();

    expect(usePageStore.getState().isLoadingFiles).toBe(false);
    expect(usePageStore.getState().isLoadingPaused).toBe(false);
    expect(usePageStore.getState().eagerLoadPageKeys).toEqual([]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(vi.mocked(client.getFileMetadata).mock.calls.length).toBe(fetches);
  });
});
