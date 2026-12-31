import { beforeEach, describe, expect, it, vi } from "vitest";

import { SortFilesBy } from "@/constants/sort";

import { client } from "./apiStore";
import { useSearchStore } from "./searchStore";

describe("searchStore file domain", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useSearchStore.setState({
      searchTags: ["cat"],
      searchedTags: null,
      searchSort: SortFilesBy.IMPORT_TIME,
      searchAscending: false,
      fileServiceKey: null,
      searchResults: [],
      searchStatus: "initial",
      searchError: null,
      autoSearch: false,
      cancelSearch: null,
      serial: 0,
    });
  });

  it("omits file_service_key for the default all-local-files domain", async () => {
    const searchFiles = vi
      .spyOn(client, "searchFiles")
      .mockResolvedValue({ file_ids: [1] } as never);

    await useSearchStore.getState().actions.performSearch();

    expect(searchFiles).toHaveBeenCalledTimes(1);
    expect(searchFiles.mock.calls[0]?.[0]).not.toHaveProperty(
      "file_service_key",
    );
  });

  it("sends the selected file domain with searches", async () => {
    const searchFiles = vi
      .spyOn(client, "searchFiles")
      .mockResolvedValue({ file_ids: [1] } as never);
    useSearchStore.setState({ fileServiceKey: "audio-files-key" });

    await useSearchStore.getState().actions.performSearch();

    expect(searchFiles).toHaveBeenCalledWith(
      expect.objectContaining({
        tags: ["cat"],
        file_service_key: "audio-files-key",
      }),
      expect.anything(),
    );
  });
});
