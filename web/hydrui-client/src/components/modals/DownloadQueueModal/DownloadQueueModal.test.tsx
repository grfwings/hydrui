import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HydrusPageType, ImportSeedStatus } from "@/constants/imports";
import { client } from "@/store/apiStore";
import { useQueueStore } from "@/store/queueStore";

import DownloadQueueModal from "./DownloadQueueModal";

vi.mock("focus-trap-react", () => ({
  FocusTrap: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

describe("DownloadQueueModal", () => {
  beforeEach(() => {
    useQueueStore.setState({ dismissedByScope: {} });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("separates Failed and Ignored tabs and retries failed URLs", async () => {
    vi.spyOn(client, "getPageInfo").mockResolvedValue({
      version: 96,
      hydrus_version: 692,
      page_info: {
        name: "my urls",
        page_key: "page-dl",
        page_state: 0,
        page_type: HydrusPageType.URL_DOWNLOADER,
        is_media_page: true,
        management: {
          urls_import: {
            files_paused: false,
            imports: {
              status: "1 successful, 1 failed, 1 ignored, 1 previously deleted",
              total_processed: 4,
              total_to_process: 5,
              import_items: [
                {
                  import_data: "https://example.test/queued.jpg",
                  status: ImportSeedStatus.UNKNOWN,
                  note: "",
                },
                {
                  import_data: "https://example.test/failed.jpg",
                  status: ImportSeedStatus.ERROR,
                  note: "Read timed out",
                },
                {
                  import_data: "https://example.test/forbidden.jpg",
                  status: ImportSeedStatus.VETOED,
                  note: "403",
                },
                {
                  import_data: "https://example.test/deleted.jpg",
                  status: ImportSeedStatus.DELETED,
                  hash: "del-hash-1",
                  note: "previously deleted",
                },
                {
                  import_data: "https://example.test/ok.jpg",
                  status: ImportSeedStatus.SUCCESSFUL_AND_NEW,
                  hash: "ok-hash-1",
                  note: "",
                },
              ],
            },
          },
        },
      },
    });

    vi.spyOn(client, "getFileMetadataByHashes").mockResolvedValue({
      version: 96,
      hydrus_version: 692,
      metadata: [
        {
          file_id: 55,
          hash: "del-hash-1",
          is_local: false,
          is_trashed: false,
          is_deleted: true,
        },
      ],
    });

    const addUrl = vi.spyOn(client, "addUrl").mockResolvedValue({
      version: 96,
      hydrus_version: 692,
      human_result_text: "added",
      normalised_url: "https://example.test/failed.jpg",
    });

    render(<DownloadQueueModal pageKey="page-dl" onClose={() => {}} />);

    // Auto-selects Failed (1) tab, NOT showing the 403 Ignored item under Failed!
    await waitFor(() => {
      expect(
        screen.getByText("https://example.test/failed.jpg"),
      ).toBeInTheDocument();
    });
    expect(
      screen.queryByText("https://example.test/forbidden.jpg"),
    ).not.toBeInTheDocument();

    expect(screen.getByRole("tab", { name: "Failed (1)" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(
      screen.getByRole("tab", { name: "Ignored (1)" }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry Failures (1)" }));

    await waitFor(() => {
      expect(addUrl).toHaveBeenCalledWith({
        url: "https://example.test/failed.jpg",
        destination_page_key: "page-dl",
        show_destination_page: false,
      });
    });

    // Switch to Ignored tab and verify the 403 item appears there
    fireEvent.click(screen.getByRole("tab", { name: "Ignored (1)" }));
    expect(
      screen.getByText("https://example.test/forbidden.jpg"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Retry 403/404s (1)" }),
    ).toBeInTheDocument();
  });

  it("removes selected URLs from the list and supports Queue Actions status cleanup", async () => {
    vi.spyOn(client, "getPageInfo").mockResolvedValue({
      version: 96,
      hydrus_version: 692,
      page_info: {
        name: "urls",
        page_key: "page-dl",
        page_state: 0,
        page_type: HydrusPageType.URL_DOWNLOADER,
        is_media_page: true,
        management: {
          urls_import: {
            files_paused: false,
            imports: {
              total_processed: 3,
              total_to_process: 3,
              import_items: [
                {
                  import_data: "https://example.test/err-1.jpg",
                  status: ImportSeedStatus.ERROR,
                  note: "Timeout",
                  modified: 10,
                },
                {
                  import_data: "https://example.test/err-2.jpg",
                  status: ImportSeedStatus.ERROR,
                  note: "Timeout",
                  modified: 20,
                },
                {
                  import_data: "https://example.test/imported.jpg",
                  status: ImportSeedStatus.SUCCESSFUL_BUT_REDUNDANT,
                  note: "already in db",
                  modified: 30,
                },
              ],
            },
          },
        },
      },
    });

    render(<DownloadQueueModal pageKey="page-dl" onClose={() => {}} />);

    await waitFor(() => {
      expect(
        screen.getByText("https://example.test/err-1.jpg"),
      ).toBeInTheDocument();
    });

    // Select first failed URL and click Remove (1)
    fireEvent.click(
      screen.getByLabelText("Select https://example.test/err-1.jpg"),
    );
    fireEvent.click(screen.getByRole("button", { name: /Remove \(1\)/i }));

    expect(
      screen.queryByText("https://example.test/err-1.jpg"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("https://example.test/err-2.jpg"),
    ).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Failed (1)" })).toBeInTheDocument();

    // Open Queue Actions and remove 'already in db' items
    fireEvent.click(screen.getByRole("button", { name: /Queue Actions/i }));
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Remove 'already in db' (1)" }),
    );
    expect(
      screen.getByRole("tab", { name: "Imported (0)" }),
    ).toBeInTheDocument();
  });
});
