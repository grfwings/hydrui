import { describe, expect, it, vi } from "vitest";

import { PageInfoResponse } from "@/api/types";
import { HydrusPageType, ImportSeedStatus } from "@/constants/imports";

import {
  type QueueApiClient,
  extractQueueData,
  filterDismissedQueueData,
  parseSimpleStatusCounts,
  resolveDeletedHashStates,
  retryQueueItems,
  summarizePageQueue,
  summarizeQueueNote,
} from "./downloadQueue";

function makeMockApi(overrides: Partial<QueueApiClient> = {}): QueueApiClient {
  return {
    getPages: vi.fn().mockResolvedValue({
      version: 96,
      hydrus_version: 692,
      pages: {
        name: "top",
        page_key: "root",
        page_type: HydrusPageType.PAGE_OF_PAGES,
        is_media_page: false,
        pages: [],
      },
    }),
    getPageInfo: vi.fn().mockResolvedValue({
      version: 96,
      hydrus_version: 692,
      page_info: {
        name: "hydrui retries",
        page_key: "retry-page-1",
        page_state: 0,
        page_type: HydrusPageType.URL_DOWNLOADER,
        is_media_page: true,
        management: {
          urls_import: {
            files_paused: false,
            imports: {
              total_processed: 1,
              total_to_process: 1,
              import_items: [],
            },
          },
        },
      },
    }),
    addFiles: vi.fn().mockResolvedValue(undefined),
    addUrl: vi.fn().mockResolvedValue({
      version: 96,
      hydrus_version: 692,
      human_result_text: "added",
      normalised_url: "https://example.com/1.png",
    }),
    getUrlFiles: vi.fn().mockResolvedValue({
      version: 96,
      hydrus_version: 692,
      normalised_url: "https://example.com/1.png",
      url_file_statuses: [],
    }),
    getFileMetadataByHashes: vi.fn().mockResolvedValue({
      version: 96,
      hydrus_version: 692,
      metadata: [],
    }),
    undeleteFiles: vi.fn().mockResolvedValue(undefined),
    clearFileDeletionRecord: vi.fn().mockResolvedValue(undefined),
    newPage: vi.fn().mockResolvedValue({
      version: 96,
      hydrus_version: 692,
      page_key: "new-retry-page",
      page_type: HydrusPageType.URL_DOWNLOADER,
      page_name: "hydrui retries",
    }),
    closePage: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

describe("parseSimpleStatusCounts", () => {
  it("parses Hydrus simple_status suffixes including thousands commas", () => {
    expect(parseSimpleStatusCounts("12 - 3Ign1D1,234F4S")).toEqual({
      ignored: 3,
      deleted: 1,
      failed: 1234,
      skipped: 4,
    });
    expect(
      parseSimpleStatusCounts(
        "5,228 - 23Ign5F",
        "5,157 successful (505 already in db), 23 ignored, 43 previously deleted, 5 failed",
      ),
    ).toEqual({
      ignored: 23,
      deleted: 43,
      failed: 5,
      skipped: 0,
    });
    expect(parseSimpleStatusCounts("8")).toEqual({
      ignored: 0,
      deleted: 0,
      failed: 0,
      skipped: 0,
    });
  });
});

describe("summarizeQueueNote", () => {
  it("condenses verbose Hydrus HTML/traceback exception notes into a single readable line", () => {
    const raw =
      'MissingCredentialsException(\'401: The server\\\'s error text was too long to display. The first part follows, while a larger chunk has been written to the log.\\n<!doctype html>\\n<html lang="en">\\n<head>\\n <meta charset="utf-8">\\n <title>Error: SessionLoader::AuthenticationFailure | Danbooru</title>\\n\\n <link href="/favicon.ico" rel="icon" sizes\')… (Copy note to see full error)\nTraceback (most recent call last):\n  File "/opt/hydrus/hydrus/client/importing/ClientImportFileSeeds.py", line 1797, in WorkOnURL\n    raise self._error_exception';

    const result = summarizeQueueNote(raw);
    expect(result.summary).toBe(
      "HTTP 401 (MissingCredentialsException) — Error: SessionLoader::AuthenticationFailure | Danbooru",
    );
    expect(result.hasDetails).toBe(true);
  });

  it("handles truncated HTML without a title tag cleanly without dumping markup", () => {
    const raw =
      'NetworkException(\'502: <!doctype html><html lang="en"><head><meta charset="utf-8"><link rel="icon"\')… (Copy note to see full error)\nTraceback (most recent call last):\n  File "foo.py", line 1';
    const result = summarizeQueueNote(raw);
    expect(result.summary).toBe("HTTP 502 (NetworkException)");
    expect(result.hasDetails).toBe(true);
  });
});

describe("summarizePageQueue & extractQueueData", () => {
  it("returns null for non-importer pages", () => {
    const info: PageInfoResponse["page_info"] = {
      name: "files",
      page_key: "p1",
      page_state: 0,
      page_type: HydrusPageType.FILE_SEARCH,
      is_media_page: true,
      management: {},
    };
    expect(summarizePageQueue(info)).toBeNull();
  });

  it("summarizes simple=true downloader info using simple_status counts", () => {
    const info: PageInfoResponse["page_info"] = {
      name: "urls",
      page_key: "p-urls",
      page_state: 0,
      page_type: HydrusPageType.URL_DOWNLOADER,
      is_media_page: true,
      management: {
        urls_import: {
          files_paused: false,
          imports: {
            status: "5 successful, 2 failed, 1 previously deleted",
            simple_status: "5 - 1Ign1D2F",
            total_processed: 9,
            total_to_process: 12,
          },
        },
      },
    };
    const summary = summarizePageQueue(info);
    expect(summary).toEqual({
      pageType: HydrusPageType.URL_DOWNLOADER,
      label: "URL Downloader",
      totalProcessed: 9,
      totalToProcess: 12,
      pendingCount: 3,
      failedCount: 2,
      deletedCount: 1,
      ignoredCount: 1,
      skippedCount: 0,
      importedCount: 5,
      isPaused: false,
      statusText: "5 successful, 2 failed, 1 previously deleted",
      sourceCount: 1,
    });
  });

  it("extracts items and classifies 403/404/deleted/error items across multiple watchers", () => {
    const info: PageInfoResponse["page_info"] = {
      name: "threads",
      page_key: "p-watch",
      page_state: 0,
      page_type: HydrusPageType.THREAD_WATCHER,
      is_media_page: true,
      management: {
        multiple_watcher_import: {
          watcher_imports: [
            {
              url: "https://boards.example/a/1",
              watcher_key: "w1",
              subject: "Thread A",
              files_paused: false,
              checking_paused: false,
              imports: {
                total_processed: 3,
                total_to_process: 4,
                import_items: [
                  {
                    import_data: "https://cdn.example/queued.jpg",
                    status: ImportSeedStatus.UNKNOWN,
                    note: "",
                  },
                  {
                    import_data: "https://cdn.example/err.jpg",
                    status: ImportSeedStatus.ERROR,
                    note: "Connection reset",
                  },
                  {
                    import_data: "https://cdn.example/forbidden.jpg",
                    status: ImportSeedStatus.VETOED,
                    note: "403",
                  },
                  {
                    import_data: "https://cdn.example/del.jpg",
                    status: ImportSeedStatus.DELETED,
                    note: "previously deleted",
                    hash: "deadbeef",
                  },
                ],
              },
              gallery_log: {
                total_processed: 1,
                total_to_process: 1,
                log_items: [
                  {
                    url: "https://boards.example/a/1",
                    status: ImportSeedStatus.SUCCESSFUL_AND_NEW,
                    note: "ok",
                  },
                ],
              },
            },
          ],
        },
      },
    };

    const extracted = extractQueueData(info);
    expect(extracted.sources).toHaveLength(1);
    expect(extracted.sources[0]?.label).toBe("Thread A");
    expect(extracted.items.map((i) => [i.category, i.ignoredKind])).toEqual([
      ["pending", null],
      ["error", null],
      ["ignored", "403"],
      ["deleted", null],
    ]);
    expect(extracted.galleryLogItems).toHaveLength(1);
  });
});

describe("retryQueueItems", () => {
  it("retries STATUS_ERROR items in-place on URL Downloader pages", async () => {
    const api = makeMockApi();
    const { items } = extractQueueData({
      name: "urls",
      page_key: "url-page",
      page_state: 0,
      page_type: HydrusPageType.URL_DOWNLOADER,
      is_media_page: true,
      management: {
        urls_import: {
          imports: {
            total_processed: 1,
            total_to_process: 1,
            import_items: [
              {
                import_data: "https://example.com/fail.png",
                status: ImportSeedStatus.ERROR,
                note: "502 Bad Gateway",
              },
            ],
          },
        },
      },
    });

    const result = await retryQueueItems(api, {
      items,
      originPageKey: "url-page",
      originPageType: HydrusPageType.URL_DOWNLOADER,
      isOriginMediaPage: true,
      apiVersion: 96,
      pollDelayMs: () => 0,
    });

    expect(result.queuedInPlaceCount).toBe(1);
    expect(result.queuedOnRetryPageCount).toBe(0);
    expect(api.addUrl).toHaveBeenCalledWith({
      url: "https://example.com/fail.png",
      destination_page_key: "url-page",
      show_destination_page: false,
    });
    expect(api.newPage).not.toHaveBeenCalled();
  });

  it("undeletes trashed files directly onto the current page without re-downloading", async () => {
    const api = makeMockApi({
      getFileMetadataByHashes: vi.fn().mockResolvedValue({
        version: 96,
        hydrus_version: 692,
        metadata: [
          {
            file_id: 42,
            hash: "hash-trashed",
            is_local: true,
            is_trashed: true,
            is_deleted: true,
          },
        ],
      }),
    });

    const { items } = extractQueueData({
      name: "urls",
      page_key: "url-page",
      page_state: 0,
      page_type: HydrusPageType.URL_DOWNLOADER,
      is_media_page: true,
      management: {
        urls_import: {
          imports: {
            total_processed: 1,
            total_to_process: 1,
            import_items: [
              {
                import_data: "https://example.com/trashed.png",
                status: ImportSeedStatus.DELETED,
                hash: "hash-trashed",
                note: "previously deleted",
              },
            ],
          },
        },
      },
    });

    const result = await retryQueueItems(api, {
      items,
      originPageKey: "url-page",
      originPageType: HydrusPageType.URL_DOWNLOADER,
      isOriginMediaPage: true,
      apiVersion: 96,
      clearDeletionRecords: true,
      pollDelayMs: () => 0,
    });

    expect(result.restoredFromTrashCount).toBe(1);
    expect(result.clearedDeletionCount).toBe(0);
    expect(result.queuedOnRetryPageCount).toBe(0);
    expect(api.undeleteFiles).toHaveBeenCalledWith({
      hashes: ["hash-trashed"],
    });
    expect(api.addFiles).toHaveBeenCalledWith({
      page_key: "url-page",
      hashes: ["hash-trashed"],
    });
    expect(api.clearFileDeletionRecord).not.toHaveBeenCalled();
    expect(api.addUrl).not.toHaveBeenCalled();
  });

  it("clears deletion records and re-queues purged deleted URLs onto a retry page on API v96", async () => {
    const api = makeMockApi({
      getFileMetadataByHashes: vi.fn().mockResolvedValue({
        version: 96,
        hydrus_version: 692,
        metadata: [
          {
            file_id: 99,
            hash: "hash-purged",
            is_local: false,
            is_trashed: false,
            is_deleted: true,
          },
        ],
      }),
      getPageInfo: vi.fn().mockResolvedValue({
        version: 96,
        hydrus_version: 692,
        page_info: {
          name: "hydrui retries",
          page_key: "new-retry-page",
          page_state: 0,
          page_type: HydrusPageType.URL_DOWNLOADER,
          is_media_page: true,
          management: {
            urls_import: {
              imports: {
                total_processed: 1,
                total_to_process: 1,
                import_items: [
                  {
                    import_data: "https://example.com/purged.png",
                    status: ImportSeedStatus.SUCCESSFUL_AND_NEW,
                    hash: "hash-purged",
                  },
                ],
              },
            },
          },
        },
      }),
    });

    const { items } = extractQueueData({
      name: "urls",
      page_key: "origin-page",
      page_state: 0,
      page_type: HydrusPageType.URL_DOWNLOADER,
      is_media_page: true,
      management: {
        urls_import: {
          imports: {
            total_processed: 1,
            total_to_process: 1,
            import_items: [
              {
                import_data: "https://example.com/purged.png",
                status: ImportSeedStatus.DELETED,
                hash: "hash-purged",
              },
            ],
          },
        },
      },
    });

    const result = await retryQueueItems(api, {
      items,
      originPageKey: "origin-page",
      originPageType: HydrusPageType.URL_DOWNLOADER,
      isOriginMediaPage: true,
      apiVersion: 96,
      clearDeletionRecords: true,
      pollDelayMs: () => 0,
      maxPollAttempts: 2,
    });

    expect(result.clearedDeletionCount).toBe(1);
    expect(result.queuedOnRetryPageCount).toBe(1);
    expect(api.clearFileDeletionRecord).toHaveBeenCalledWith({
      hashes: ["hash-purged"],
    });
    expect(api.newPage).toHaveBeenCalledWith({
      page_type: HydrusPageType.URL_DOWNLOADER,
      page_name: "hydrui retries",
      focus_page: false,
    });
    expect(api.addUrl).toHaveBeenCalledWith({
      url: "https://example.com/purged.png",
      destination_page_key: "new-retry-page",
      show_destination_page: false,
    });

    const syncedHashes = await result.backgroundSync;
    expect(syncedHashes).toEqual(["hash-purged"]);
    expect(api.addFiles).toHaveBeenCalledWith({
      page_key: "origin-page",
      hashes: ["hash-purged"],
    });
    expect(api.closePage).not.toHaveBeenCalled();
  });

  it("closes ephemeral retry pages automatically on Hydrus API v97+", async () => {
    const api = makeMockApi({
      newPage: vi.fn().mockResolvedValue({
        version: 97,
        hydrus_version: 693,
        page_key: "temp-retry-key",
        page_type: HydrusPageType.URL_DOWNLOADER,
        page_name: "hydrui retry (temp)",
      }),
      getPageInfo: vi.fn().mockResolvedValue({
        version: 97,
        hydrus_version: 693,
        page_info: {
          name: "hydrui retry (temp)",
          page_key: "temp-retry-key",
          page_state: 0,
          page_type: HydrusPageType.URL_DOWNLOADER,
          is_media_page: true,
          management: {
            urls_import: {
              imports: {
                total_processed: 1,
                total_to_process: 1,
                import_items: [
                  {
                    import_data: "https://example.com/403.png",
                    status: ImportSeedStatus.SUCCESSFUL_AND_NEW,
                    hash: "hash-imported",
                  },
                ],
              },
            },
          },
        },
      }),
    });

    const { items } = extractQueueData({
      name: "urls",
      page_key: "origin-page",
      page_state: 0,
      page_type: HydrusPageType.URL_DOWNLOADER,
      is_media_page: true,
      management: {
        urls_import: {
          imports: {
            total_processed: 1,
            total_to_process: 1,
            import_items: [
              {
                import_data: "https://example.com/403.png",
                status: ImportSeedStatus.VETOED,
                note: "403",
              },
            ],
          },
        },
      },
    });

    const result = await retryQueueItems(api, {
      items,
      originPageKey: "origin-page",
      originPageType: HydrusPageType.URL_DOWNLOADER,
      isOriginMediaPage: true,
      apiVersion: 97,
      pollDelayMs: () => 0,
      maxPollAttempts: 2,
    });

    await result.backgroundSync;
    expect(api.addFiles).toHaveBeenCalledWith({
      page_key: "origin-page",
      hashes: ["hash-imported"],
    });
    expect(api.closePage).toHaveBeenCalledWith("temp-retry-key");
  });
});

describe("resolveDeletedHashStates", () => {
  it("classifies restored, trashed, and purged hashes", async () => {
    const api = makeMockApi({
      getFileMetadataByHashes: vi.fn().mockResolvedValue({
        version: 96,
        hydrus_version: 692,
        metadata: [
          { file_id: 1, hash: "h-restored", is_local: true, is_trashed: false },
          { file_id: 2, hash: "h-trashed", is_local: true, is_trashed: true },
          { file_id: 3, hash: "h-purged", is_local: false, is_trashed: false },
        ],
      }),
    });

    const states = await resolveDeletedHashStates(api, [
      "h-restored",
      "h-trashed",
      "h-purged",
    ]);
    expect(states.get("h-restored")).toBe("restored");
    expect(states.get("h-trashed")).toBe("in_trash");
    expect(states.get("h-purged")).toBe("purged");
  });
});

describe("filterDismissedQueueData", () => {
  it("hides dismissed seeds matching status+timestamp and re-shows seeds when modified changes", () => {
    const extracted = extractQueueData({
      name: "urls",
      page_key: "p1",
      page_state: 0,
      page_type: HydrusPageType.URL_DOWNLOADER,
      is_media_page: true,
      management: {
        urls_import: {
          imports: {
            total_processed: 2,
            total_to_process: 2,
            import_items: [
              {
                import_data: "https://example.com/a.jpg",
                status: ImportSeedStatus.ERROR,
                modified: 100,
              },
              {
                import_data: "https://example.com/b.jpg",
                status: ImportSeedStatus.VETOED,
                note: "403",
                modified: 200,
              },
            ],
          },
        },
      },
    });

    const filtered = filterDismissedQueueData(extracted, {
      [`urls_import\0https://example.com/a.jpg`]: `${ImportSeedStatus.ERROR}:100`,
      [`urls_import\0https://example.com/b.jpg`]: `${ImportSeedStatus.VETOED}:199`, // stale timestamp -> should remain visible!
    });

    expect(filtered.hiddenCount).toBe(1);
    expect(filtered.data.items.map((i) => i.importData)).toEqual([
      "https://example.com/b.jpg",
    ]);
    expect(filtered.data.summary?.failedCount).toBe(0);
    expect(filtered.data.summary?.ignoredCount).toBe(1);
    expect(filtered.data.summary?.statusText).toBe("1 ignored");
  });
});
