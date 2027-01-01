import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type {
  ImportFolder,
  ImportFolderCounts,
  ImportFoldersResponse,
} from "@/api/types";
import { client } from "@/store/apiStore";
import { useToastStore } from "@/store/toastStore";
import { IMPORT_FOLDER_CHECK_TIMEOUT_MS } from "@/utils/importFolders";

import ImportFoldersModal from "./ImportFoldersModal";

vi.mock("focus-trap-react", () => ({
  FocusTrap: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

function counts(
  overrides: Partial<ImportFolderCounts> = {},
): ImportFolderCounts {
  return {
    total: 0,
    pending: 0,
    new: 0,
    already_in_db: 0,
    ignored: 0,
    failed: 0,
    deleted: 0,
    skipped: 0,
    ...overrides,
  };
}

function folder(
  name: string,
  overrides: Partial<ImportFolder> = {},
): ImportFolder {
  return {
    name,
    path: `/imports/${name}`,
    paused: false,
    check_regularly: true,
    check_period: 3600,
    last_checked: 900,
    check_now: false,
    counts: counts(),
    ...overrides,
  };
}

function response(
  folders: ImportFolder[],
  paused = false,
): ImportFoldersResponse {
  return { import_folders_paused: paused, import_folders: folders };
}

const baselineIncoming = folder("incoming", {
  counts: counts({ total: 196 }),
});
const completeIncoming = folder("incoming", {
  last_checked: 1001,
  counts: counts({ total: 216, new: 18, already_in_db: 2 }),
});

const initialResponse = response([
  folder("incoming", {
    counts: counts({ total: 196, new: 196 }),
  }),
  folder("archive", {
    paused: true,
    check_regularly: false,
    check_period: 0,
    counts: counts({
      total: 216,
      new: 18,
      pending: 4,
      already_in_db: 2,
      failed: 1,
      ignored: 3,
    }),
  }),
]);

function mockGetSequence(
  ...responses: Array<ImportFoldersResponse | Error>
): void {
  let index = 0;
  vi.spyOn(client, "getImportFolders").mockImplementation(async () => {
    const item = responses[Math.min(index, responses.length - 1)];
    index += 1;
    if (item instanceof Error) {
      throw item;
    }
    return item!;
  });
}

async function flushFakeTimers(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}

describe("ImportFoldersModal", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useToastStore.setState({ toasts: [] });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("shows a loading state, folder stats, and no auto-checking", async () => {
    let resolveLoad: ((value: ImportFoldersResponse) => void) | undefined;
    const loadSpy = vi.spyOn(client, "getImportFolders").mockImplementation(
      () =>
        new Promise<ImportFoldersResponse>((resolve) => {
          resolveLoad = resolve;
        }),
    );
    const checkSpy = vi.spyOn(client, "checkImportFolder");

    const { unmount } = render(<ImportFoldersModal onClose={() => {}} />);

    expect(screen.getByText("Loading import folders...")).toBeVisible();
    const signal = loadSpy.mock.calls[0]?.[0];
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal?.aborted).toBe(false);

    await act(async () => {
      resolveLoad?.(initialResponse);
    });

    expect(await screen.findByText("incoming")).toBeVisible();
    expect(screen.getByText("/imports/incoming")).toBeVisible();
    expect(screen.getByText("196 files tracked · 196 new")).toBeVisible();
    expect(screen.getByText("Every 1h")).toBeVisible();
    expect(screen.getByText("/imports/archive")).toBeVisible();
    expect(
      screen.getByText(
        "216 files tracked · 18 new · 4 pending · 2 already in database · 1 failed · 3 ignored",
      ),
    ).toBeVisible();
    expect(screen.getByText("Not checked regularly")).toBeVisible();
    expect(screen.getAllByText("Active")).toHaveLength(1);
    expect(screen.getAllByText("Paused")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Check All" })).toBeEnabled();
    expect(screen.getAllByRole("button", { name: "Check now" })).toHaveLength(
      2,
    );
    expect(checkSpy).not.toHaveBeenCalled();

    unmount();
    expect(signal?.aborted).toBe(true);
  });

  it("polls a single folder check, shows progress, then a delta summary toast", async () => {
    const inProgress = folder("incoming", {
      check_now: true,
      last_checked: 999,
      counts: counts({ total: 216, pending: 36, new: 0 }),
    });
    mockGetSequence(
      response([baselineIncoming]),
      response([baselineIncoming]),
      response([inProgress]),
      response([completeIncoming]),
    );
    const checkSpy = vi.spyOn(client, "checkImportFolder").mockResolvedValue({
      checked: ["incoming"],
      requested_at: 1000,
    });

    render(<ImportFoldersModal onClose={() => {}} />);
    expect(await screen.findByText("196 files tracked · 0 new")).toBeVisible();

    vi.useFakeTimers();
    fireEvent.click(screen.getByRole("button", { name: "Check now" }));
    await flushFakeTimers();

    expect(checkSpy).toHaveBeenCalledWith("incoming");
    expect(screen.getByRole("button", { name: "Checking..." })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Check All" })).toBeDisabled();
    expect(
      screen.getByText("216 files tracked · 0 new · 36 pending"),
    ).toBeVisible();

    const progressToast = useToastStore
      .getState()
      .toasts.find((toast) => toast.message.includes("Importing"));
    expect(progressToast).toMatchObject({
      message: 'Importing "incoming" (180/216)...',
      type: "info",
      duration: false,
      progress: 83,
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    expect(
      useToastStore
        .getState()
        .toasts.some((toast) => toast.message.includes("Importing")),
    ).toBe(false);
    expect(useToastStore.getState().toasts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          message:
            '"incoming": 216 files tracked, 20 new — 18 imported new, 2 already in database.',
          type: "success",
        }),
      ]),
    );
    expect(
      screen.getByText("216 files tracked · 18 new · 2 already in database"),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Check now" })).toBeEnabled();
  });

  it("shows busy state while POST is in flight and uses no-new-files summary", async () => {
    const unchanged = counts({
      total: 196,
      new: 18,
      already_in_db: 2,
    });
    const unchangedFolder = folder("incoming", {
      last_checked: 1001,
      counts: unchanged,
    });
    mockGetSequence(
      response([folder("incoming", { counts: unchanged })]),
      response([folder("incoming", { counts: unchanged })]),
      response([unchangedFolder]),
    );
    let resolveCheck:
      | ((value: { checked: string[]; requested_at: number }) => void)
      | undefined;
    const checkSpy = vi.spyOn(client, "checkImportFolder").mockImplementation(
      () =>
        new Promise<{ checked: string[]; requested_at: number }>((resolve) => {
          resolveCheck = resolve;
        }),
    );

    render(<ImportFoldersModal onClose={() => {}} />);
    await screen.findByText(
      "196 files tracked · 18 new · 2 already in database",
    );

    fireEvent.click(screen.getByRole("button", { name: "Check now" }));

    expect(
      await screen.findByRole("button", { name: "Checking..." }),
    ).toBeDisabled();
    expect(checkSpy).toHaveBeenCalledWith("incoming");
    expect(screen.getByRole("button", { name: "Check All" })).toBeDisabled();

    await act(async () => {
      resolveCheck?.({ checked: ["incoming"], requested_at: 1000 });
    });

    await waitFor(() => {
      expect(useToastStore.getState().toasts).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            message: '"incoming": 196 files tracked, no new files.',
            type: "success",
          }),
        ]),
      );
    });
    expect(screen.getByRole("button", { name: "Check now" })).toBeEnabled();
  });

  it("checks all folders with an empty body and aggregates the summary", async () => {
    const baseline = response([
      folder("incoming", { counts: counts({ total: 100 }) }),
      folder("archive", { counts: counts({ total: 200 }) }),
    ]);
    const complete = response([
      folder("incoming", {
        last_checked: 501,
        counts: counts({ total: 110, new: 8, already_in_db: 1 }),
      }),
      folder("archive", {
        last_checked: 501,
        counts: counts({ total: 205, new: 4, already_in_db: 1 }),
      }),
    ]);
    mockGetSequence(baseline, baseline, complete);
    const checkSpy = vi.spyOn(client, "checkImportFolder").mockResolvedValue({
      checked: ["incoming", "archive"],
      requested_at: 500,
    });

    render(<ImportFoldersModal onClose={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Check All" }));

    await waitFor(() => {
      expect(useToastStore.getState().toasts).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            message:
              "2 import folders: 315 files tracked, 15 new — 12 imported new, 2 already in database.",
            type: "success",
          }),
        ]),
      );
    });
    expect(checkSpy).toHaveBeenCalledTimes(1);
    expect(checkSpy.mock.calls[0]).toEqual([]);
  });

  it("finishes with a paused warning when Hydrus pauses during a check", async () => {
    const baseline = response([baselineIncoming]);
    const pausedFinal = response(
      [
        folder("incoming", {
          check_now: true,
          paused: true,
          counts: counts({
            total: 201,
            new: 5,
            pending: 5,
          }),
        }),
      ],
      true,
    );
    mockGetSequence(baseline, baseline, pausedFinal);
    vi.spyOn(client, "checkImportFolder").mockResolvedValue({
      checked: ["incoming"],
      requested_at: 1000,
    });

    render(<ImportFoldersModal onClose={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Check now" }));

    await waitFor(() => {
      expect(useToastStore.getState().toasts).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            message:
              '"incoming": 201 files tracked, 5 new — 5 imported new, 5 pending (paused).',
            type: "warning",
          }),
        ]),
      );
    });
    expect(
      await screen.findByText("Import folders are paused globally in Hydrus."),
    ).toBeVisible();
  });

  it("times out polling after ten minutes and lets Hydrus finish in background", async () => {
    const baseline = response([baselineIncoming]);
    const stuck = response([
      folder("incoming", {
        check_now: true,
        last_checked: 999,
        counts: counts({ total: 216, pending: 100 }),
      }),
    ]);
    mockGetSequence(baseline, baseline, stuck);
    vi.spyOn(client, "checkImportFolder").mockResolvedValue({
      checked: ["incoming"],
      requested_at: 1000,
    });

    render(<ImportFoldersModal onClose={() => {}} />);
    await screen.findByText("196 files tracked · 0 new");

    vi.useFakeTimers();
    fireEvent.click(screen.getByRole("button", { name: "Check now" }));
    await flushFakeTimers();
    expect(
      useToastStore
        .getState()
        .toasts.some((toast) => toast.message.includes("Importing")),
    ).toBe(true);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(IMPORT_FOLDER_CHECK_TIMEOUT_MS);
    });

    expect(
      useToastStore
        .getState()
        .toasts.some((toast) => toast.message.includes("Importing")),
    ).toBe(false);
    expect(useToastStore.getState().toasts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          message:
            'Timed out waiting for "incoming"; Hydrus will continue in the background.',
          type: "warning",
        }),
      ]),
    );
    expect(screen.getByRole("button", { name: "Check now" })).toBeEnabled();
  });

  it("shows an inline error and toast when the POST check fails", async () => {
    mockGetSequence(initialResponse);
    vi.spyOn(client, "checkImportFolder").mockRejectedValue(
      new Error("API error: 409 - Import folders are paused."),
    );
    const onClose = vi.fn();

    render(<ImportFoldersModal onClose={onClose} />);

    fireEvent.click(
      (await screen.findAllByRole("button", { name: "Check now" }))[0]!,
    );

    expect(
      await screen.findByText("API error: 409 - Import folders are paused."),
    ).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "API error: 409 - Import folders are paused.",
    );
    expect(useToastStore.getState().toasts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          message: "API error: 409 - Import folders are paused.",
          type: "error",
        }),
      ]),
    );
    expect(onClose).not.toHaveBeenCalled();
    expect(
      screen.getAllByRole("button", { name: "Check now" })[0],
    ).toBeEnabled();
  });

  it("removes the progress toast and reports errors during polling", async () => {
    const baseline = response([baselineIncoming]);
    mockGetSequence(baseline, baseline, new Error("Request failed (500)"));
    vi.spyOn(client, "checkImportFolder").mockResolvedValue({
      checked: ["incoming"],
      requested_at: 1000,
    });

    render(<ImportFoldersModal onClose={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Check now" }));

    expect(await screen.findByText("Request failed (500)")).toBeVisible();
    expect(
      useToastStore
        .getState()
        .toasts.some((toast) => toast.message.includes("Checking")),
    ).toBe(false);
    expect(useToastStore.getState().toasts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          message: "Request failed (500)",
          type: "error",
        }),
      ]),
    );
    expect(screen.getByRole("button", { name: "Check now" })).toBeEnabled();
  });

  it("disables checks and explains when import folders are globally paused", async () => {
    mockGetSequence(response(initialResponse.import_folders, true));

    render(<ImportFoldersModal onClose={() => {}} />);

    expect(
      await screen.findByText("Import folders are paused globally in Hydrus."),
    ).toBeVisible();
    for (const button of screen.getAllByRole("button", {
      name: "Check now",
    })) {
      expect(button).toBeDisabled();
    }
    expect(screen.getByRole("button", { name: "Check All" })).toBeDisabled();
  });

  it("shows a load error and retries loading the list", async () => {
    const loadSpy = vi
      .spyOn(client, "getImportFolders")
      .mockRejectedValueOnce(new Error("Request failed (404)"))
      .mockResolvedValue(initialResponse);

    render(<ImportFoldersModal onClose={() => {}} />);

    expect(await screen.findByText("Request failed (404)")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Check All" }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByText("incoming")).toBeVisible();
    expect(loadSpy).toHaveBeenCalledTimes(2);
  });

  it("shows an empty state when there are no import folders", async () => {
    mockGetSequence(response([]));

    render(<ImportFoldersModal onClose={() => {}} />);

    expect(
      await screen.findByText("No import folders are configured in Hydrus."),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Check All" }),
    ).not.toBeInTheDocument();
  });

  it("closes with Escape, the backdrop, Cancel, and the close button", async () => {
    mockGetSequence(initialResponse);
    const onClose = vi.fn();

    render(<ImportFoldersModal onClose={onClose} />);
    await screen.findByText("incoming");

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(2);

    fireEvent.click(
      document.querySelector(".import-folders-modal-backdrop") as Element,
    );
    expect(onClose).toHaveBeenCalledTimes(3);

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(4);
  });
});
