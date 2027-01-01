import { describe, expect, it, vi } from "vitest";

import type {
  ImportFolder,
  ImportFolderCounts,
  ImportFoldersResponse,
} from "@/api/types";

import {
  computeImportFolderCountsDelta,
  formatImportCheckPeriod,
  formatImportFolderCheckingMessage,
  formatImportFolderCounts,
  formatImportFolderProgressMessage,
  formatImportFolderSchedule,
  formatImportFolderTimeoutMessage,
  getImportFolderProgressPercent,
  isImportFolderCheckComplete,
  pollImportFolderCheck,
  summarizeImportFolderCheck,
} from "./importFolders";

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
    last_checked: 100,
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

describe("import folder formatting", () => {
  it("formats regular check periods in suitable units", () => {
    expect(formatImportCheckPeriod(30)).toBe("Every 30s");
    expect(formatImportCheckPeriod(300)).toBe("Every 5m");
    expect(formatImportCheckPeriod(3600)).toBe("Every 1h");
    expect(formatImportCheckPeriod(5400)).toBe("Every 1.5h");
    expect(formatImportCheckPeriod(172800)).toBe("Every 2d");
  });

  it("handles irregular and unknown schedules", () => {
    expect(
      formatImportFolderSchedule({
        check_regularly: false,
        check_period: 3600,
      }),
    ).toBe("Not checked regularly");
    expect(
      formatImportFolderSchedule({
        check_regularly: true,
        check_period: 0,
      }),
    ).toBe("Checked regularly");
    expect(
      formatImportFolderSchedule({
        check_regularly: true,
        check_period: 900,
      }),
    ).toBe("Every 15m");
  });

  it("formats compact folder counts", () => {
    expect(
      formatImportFolderCounts(counts({ total: 196, new: 196, pending: 0 })),
    ).toBe("196 files tracked · 196 new");
    expect(
      formatImportFolderCounts(
        counts({
          total: 216,
          new: 18,
          pending: 4,
          already_in_db: 2,
          failed: 1,
          ignored: 3,
        }),
      ),
    ).toBe(
      "216 files tracked · 18 new · 4 pending · 2 already in database · 1 failed · 3 ignored",
    );
  });
});

describe("import folder check summaries", () => {
  it("formats a single folder with imported and already-in-db deltas", () => {
    const result = summarizeImportFolderCheck([
      {
        name: "import folder",
        before: counts({ total: 196 }),
        after: counts({ total: 216, new: 18, already_in_db: 2 }),
      },
    ]);

    expect(result).toEqual({
      message:
        '"import folder": 216 files tracked, 20 new — 18 imported new, 2 already in database.',
      warning: false,
    });
  });

  it("formats a single folder with no new files", () => {
    const unchanged = counts({ total: 196, new: 18, already_in_db: 2 });
    const result = summarizeImportFolderCheck([
      {
        name: "import folder",
        before: unchanged,
        after: unchanged,
      },
    ]);

    expect(result).toEqual({
      message: '"import folder": 196 files tracked, no new files.',
      warning: false,
    });
  });

  it("clamps negative deltas and includes warning counts only when positive", () => {
    const delta = computeImportFolderCountsDelta(
      counts({
        total: 200,
        new: 10,
        already_in_db: 5,
        ignored: 2,
        failed: 1,
      }),
      counts({ total: 196, new: 4, already_in_db: 2, failed: 3, pending: 5 }),
    );
    expect(delta).toEqual({
      found: 0,
      importedNew: 0,
      already: 0,
      ignored: 0,
      failed: 2,
      deleted: 0,
      skipped: 0,
      pending: 5,
    });

    const result = summarizeImportFolderCheck([
      {
        name: "incoming",
        before: counts({ total: 196 }),
        after: counts({
          total: 196,
          new: 7,
          ignored: 2,
          failed: 1,
          deleted: 3,
          skipped: 4,
          pending: 5,
        }),
      },
    ]);
    expect(result).toEqual({
      message:
        '"incoming": 196 files tracked, no new files — 7 imported new, 2 ignored, 1 failed, 3 deleted, 4 skipped, 5 pending.',
      warning: true,
    });
  });

  it("aggregates multiple checked folders and marks paused results", () => {
    const result = summarizeImportFolderCheck([
      {
        name: "incoming",
        before: counts({ total: 100 }),
        after: counts({ total: 110, new: 8, already_in_db: 1 }),
      },
      {
        name: "archive",
        before: counts({ total: 200 }),
        after: counts({ total: 205, new: 4, already_in_db: 1, pending: 5 }),
        paused: true,
      },
    ]);

    expect(result).toEqual({
      message:
        "2 import folders: 315 files tracked, 15 new — 12 imported new, 2 already in database, 5 pending (paused).",
      warning: true,
    });
  });
});

describe("import folder polling helpers", () => {
  it("formats progress, percent, and timeout messages", () => {
    const snapshot = response([
      folder("incoming", {
        counts: counts({ total: 216, pending: 36, new: 12 }),
      }),
    ]);
    expect(formatImportFolderCheckingMessage(["incoming"])).toBe(
      'Checking "incoming"...',
    );
    expect(formatImportFolderCheckingMessage(["a", "b"])).toBe(
      "Checking 2 import folders...",
    );
    expect(formatImportFolderProgressMessage(["incoming"], snapshot)).toBe(
      'Importing "incoming" (180/216)...',
    );
    expect(getImportFolderProgressPercent(["incoming"], snapshot)).toBe(83);
    expect(formatImportFolderTimeoutMessage(["incoming"])).toBe(
      'Timed out waiting for "incoming"; Hydrus will continue in the background.',
    );
    expect(formatImportFolderTimeoutMessage(["a", "b"])).toBe(
      "Timed out waiting for 2 import folders; Hydrus will continue in the background.",
    );
  });

  it("checks completion conditions including global pause", () => {
    const requestedAt = 1000;
    const completeFolder = folder("incoming", {
      last_checked: 1000,
      check_now: false,
      counts: counts({ total: 10, pending: 0 }),
    });

    expect(
      isImportFolderCheckComplete(
        response([completeFolder]),
        ["incoming"],
        requestedAt,
      ),
    ).toBe(true);
    expect(
      isImportFolderCheckComplete(
        response([folder("incoming", { last_checked: 999 })]),
        ["incoming"],
        requestedAt,
      ),
    ).toBe(false);
    expect(
      isImportFolderCheckComplete(
        response([
          folder("incoming", {
            last_checked: 1000,
            check_now: true,
            counts: counts({ pending: 0 }),
          }),
        ]),
        ["incoming"],
        requestedAt,
      ),
    ).toBe(false);
    expect(
      isImportFolderCheckComplete(
        response([
          folder("incoming", {
            last_checked: 1000,
            counts: counts({ pending: 2 }),
          }),
        ]),
        ["incoming"],
        requestedAt,
      ),
    ).toBe(false);
    expect(
      isImportFolderCheckComplete(
        response([
          folder("incoming", {
            last_checked: 1000,
            paused: true,
            counts: counts({ pending: 2 }),
          }),
        ]),
        ["incoming"],
        requestedAt,
      ),
    ).toBe(true);
    expect(
      isImportFolderCheckComplete(
        response(
          [
            folder("incoming", {
              last_checked: 1000,
              check_now: true,
              counts: counts({ pending: 2 }),
            }),
          ],
          true,
        ),
        ["incoming"],
        requestedAt,
      ),
    ).toBe(true);
    expect(
      isImportFolderCheckComplete(
        response([], false),
        ["incoming"],
        requestedAt,
      ),
    ).toBe(false);
  });

  it("polls until all checked folders complete and reports snapshots", async () => {
    let time = 0;
    const pendingResponse = response([
      folder("incoming", {
        check_now: true,
        last_checked: 999,
        counts: counts({ total: 216, pending: 36 }),
      }),
    ]);
    const completeResponse = response([
      folder("incoming", {
        check_now: false,
        last_checked: 1000,
        counts: counts({ total: 216, pending: 0 }),
      }),
    ]);
    const fetchFolders = vi
      .fn<() => Promise<ImportFoldersResponse>>()
      .mockResolvedValueOnce(pendingResponse)
      .mockResolvedValueOnce(pendingResponse)
      .mockResolvedValueOnce(completeResponse);
    const onSnapshot = vi.fn();

    const result = await pollImportFolderCheck({
      checkedNames: ["incoming"],
      requestedAt: 1000,
      fetchFolders,
      onSnapshot,
      intervalMs: 1000,
      timeoutMs: 5000,
      now: () => time,
      sleep: async (ms) => {
        time += ms;
      },
    });

    expect(result).toEqual({
      status: "complete",
      response: completeResponse,
    });
    expect(fetchFolders).toHaveBeenCalledTimes(3);
    expect(onSnapshot).toHaveBeenCalledTimes(3);
    expect(time).toBe(2000);
  });

  it("returns timeout with the latest snapshot after the deadline", async () => {
    let time = 0;
    const pendingResponse = response([
      folder("incoming", {
        check_now: true,
        counts: counts({ total: 10, pending: 10 }),
      }),
    ]);
    const fetchFolders = vi
      .fn<() => Promise<ImportFoldersResponse>>()
      .mockResolvedValue(pendingResponse);

    const result = await pollImportFolderCheck({
      checkedNames: ["incoming"],
      requestedAt: 1000,
      fetchFolders,
      intervalMs: 1000,
      timeoutMs: 2500,
      now: () => time,
      sleep: async (ms) => {
        time += ms;
      },
    });

    expect(result).toEqual({
      status: "timeout",
      response: pendingResponse,
    });
    expect(fetchFolders).toHaveBeenCalledTimes(4);
    expect(time).toBe(2500);
  });
});
