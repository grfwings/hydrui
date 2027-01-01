import type {
  ImportFolder,
  ImportFolderCounts,
  ImportFoldersResponse,
} from "@/api/types";

export const IMPORT_FOLDER_POLL_INTERVAL_MS = 2000;
export const IMPORT_FOLDER_CHECK_TIMEOUT_MS = 10 * 60 * 1000;

export const EMPTY_IMPORT_FOLDER_COUNTS: ImportFolderCounts = {
  total: 0,
  pending: 0,
  new: 0,
  already_in_db: 0,
  ignored: 0,
  failed: 0,
  deleted: 0,
  skipped: 0,
};

function formatAmount(value: number): string {
  return String(Number(value.toFixed(2)));
}

/**
 * Hydrus stores an import folder's regular check period in seconds.
 */
export function formatImportCheckPeriod(periodSeconds: number): string {
  if (!Number.isFinite(periodSeconds) || periodSeconds <= 0) {
    return "Checked regularly";
  }
  if (periodSeconds < 60) {
    return `Every ${formatAmount(periodSeconds)}s`;
  }
  if (periodSeconds < 3600) {
    return `Every ${formatAmount(periodSeconds / 60)}m`;
  }
  if (periodSeconds < 86400) {
    return `Every ${formatAmount(periodSeconds / 3600)}h`;
  }
  return `Every ${formatAmount(periodSeconds / 86400)}d`;
}

export function formatImportFolderSchedule(
  folder: Pick<ImportFolder, "check_regularly" | "check_period">,
): string {
  if (!folder.check_regularly) {
    return "Not checked regularly";
  }
  return formatImportCheckPeriod(folder.check_period);
}

export function formatImportFolderCounts(counts: ImportFolderCounts): string {
  const parts = [`${counts.total} files tracked`, `${counts.new} new`];
  if (counts.pending > 0) {
    parts.push(`${counts.pending} pending`);
  }
  if (counts.already_in_db > 0) {
    parts.push(`${counts.already_in_db} already in database`);
  }
  if (counts.failed > 0) {
    parts.push(`${counts.failed} failed`);
  }
  if (counts.ignored > 0) {
    parts.push(`${counts.ignored} ignored`);
  }
  return parts.join(" · ");
}

function targetLabel(names: string[]): string {
  if (names.length === 1) {
    return `"${names[0]}"`;
  }
  return `${names.length} import folders`;
}

export function formatImportFolderCheckingMessage(names: string[]): string {
  return `Checking ${targetLabel(names)}...`;
}

export function formatImportFolderProgressMessage(
  names: string[],
  response: ImportFoldersResponse,
): string {
  const folders = response.import_folders.filter((folder) =>
    names.includes(folder.name),
  );
  const total = folders.reduce((sum, folder) => sum + folder.counts.total, 0);
  if (total > 0) {
    const pending = folders.reduce(
      (sum, folder) => sum + folder.counts.pending,
      0,
    );
    const processed = Math.max(0, total - pending);
    return `Importing ${targetLabel(names)} (${processed}/${total})...`;
  }
  return `Importing ${targetLabel(names)}...`;
}

export function getImportFolderProgressPercent(
  names: string[],
  response: ImportFoldersResponse,
): number | null {
  const folders = response.import_folders.filter((folder) =>
    names.includes(folder.name),
  );
  const total = folders.reduce((sum, folder) => sum + folder.counts.total, 0);
  if (total <= 0) {
    return null;
  }
  const pending = folders.reduce(
    (sum, folder) => sum + folder.counts.pending,
    0,
  );
  const processed = Math.max(0, total - pending);
  return Math.min(100, Math.round((processed / total) * 100));
}

export function formatImportFolderTimeoutMessage(names: string[]): string {
  return `Timed out waiting for ${targetLabel(names)}; Hydrus will continue in the background.`;
}

export interface ImportFolderCountsDelta {
  found: number;
  importedNew: number;
  already: number;
  ignored: number;
  failed: number;
  deleted: number;
  skipped: number;
  pending: number;
}

export function computeImportFolderCountsDelta(
  before: ImportFolderCounts,
  after: ImportFolderCounts,
): ImportFolderCountsDelta {
  return {
    found: Math.max(0, after.total - before.total),
    importedNew: Math.max(0, after.new - before.new),
    already: Math.max(0, after.already_in_db - before.already_in_db),
    ignored: Math.max(0, after.ignored - before.ignored),
    failed: Math.max(0, after.failed - before.failed),
    deleted: Math.max(0, after.deleted - before.deleted),
    skipped: Math.max(0, after.skipped - before.skipped),
    pending: Math.max(0, after.pending),
  };
}

export interface ImportFolderSummaryEntry {
  name: string;
  before: ImportFolderCounts;
  after: ImportFolderCounts;
  paused?: boolean;
}

export interface ImportFolderSummary {
  message: string;
  warning: boolean;
}

function breakdownParts(delta: ImportFolderCountsDelta): string[] {
  const parts: string[] = [];
  if (delta.importedNew > 0) {
    parts.push(`${delta.importedNew} imported new`);
  }
  if (delta.already > 0) {
    parts.push(`${delta.already} already in database`);
  }
  if (delta.ignored > 0) {
    parts.push(`${delta.ignored} ignored`);
  }
  if (delta.failed > 0) {
    parts.push(`${delta.failed} failed`);
  }
  if (delta.deleted > 0) {
    parts.push(`${delta.deleted} deleted`);
  }
  if (delta.skipped > 0) {
    parts.push(`${delta.skipped} skipped`);
  }
  if (delta.pending > 0) {
    parts.push(`${delta.pending} pending`);
  }
  return parts;
}

function formatSummary(
  header: string,
  parts: string[],
  paused: boolean,
): string {
  const pausedSuffix = paused ? " (paused)" : "";
  if (parts.length > 0) {
    return `${header} — ${parts.join(", ")}${pausedSuffix}.`;
  }
  return `${header}${pausedSuffix}.`;
}

export function summarizeImportFolderCheck(
  entries: ImportFolderSummaryEntry[],
): ImportFolderSummary {
  if (entries.length === 0) {
    return { message: "No import folders were checked.", warning: false };
  }

  const paused = entries.some((entry) => entry.paused);
  const entriesWithDelta = entries.map((entry) => ({
    ...entry,
    delta: computeImportFolderCountsDelta(entry.before, entry.after),
  }));
  const warning =
    paused ||
    entriesWithDelta.some(
      (entry) => entry.delta.failed > 0 || entry.after.pending > 0,
    );

  if (entriesWithDelta.length === 1) {
    const entry = entriesWithDelta[0]!;
    const foundLabel =
      entry.delta.found > 0 ? `${entry.delta.found} new` : "no new files";
    const header = `"${entry.name}": ${entry.after.total} files tracked, ${foundLabel}`;
    return {
      message: formatSummary(
        header,
        breakdownParts(entry.delta),
        Boolean(entry.paused),
      ),
      warning,
    };
  }

  const aggregate = entriesWithDelta.reduce(
    (sum, entry) => ({
      total: sum.total + entry.after.total,
      found: sum.found + entry.delta.found,
      importedNew: sum.importedNew + entry.delta.importedNew,
      already: sum.already + entry.delta.already,
      ignored: sum.ignored + entry.delta.ignored,
      failed: sum.failed + entry.delta.failed,
      deleted: sum.deleted + entry.delta.deleted,
      skipped: sum.skipped + entry.delta.skipped,
      pending: sum.pending + entry.delta.pending,
    }),
    {
      total: 0,
      found: 0,
      importedNew: 0,
      already: 0,
      ignored: 0,
      failed: 0,
      deleted: 0,
      skipped: 0,
      pending: 0,
    },
  );
  const foundLabel =
    aggregate.found > 0 ? `${aggregate.found} new` : "no new files";
  const header = `${entries.length} import folders: ${aggregate.total} files tracked, ${foundLabel}`;
  return {
    message: formatSummary(header, breakdownParts(aggregate), paused),
    warning,
  };
}

export function isImportFolderCheckComplete(
  response: ImportFoldersResponse,
  checkedNames: string[],
  requestedAt: number,
): boolean {
  if (response.import_folders_paused) {
    return true;
  }
  if (checkedNames.length === 0) {
    return true;
  }
  return checkedNames.every((name) => {
    const folder = response.import_folders.find(
      (candidate) => candidate.name === name,
    );
    if (!folder) {
      return false;
    }
    if (folder.check_now) {
      return false;
    }
    if (folder.last_checked < requestedAt) {
      return false;
    }
    return folder.counts.pending === 0 || folder.paused;
  });
}

export interface ImportFolderCheckPollOptions {
  checkedNames: string[];
  requestedAt: number;
  fetchFolders: () => Promise<ImportFoldersResponse>;
  onSnapshot?: (response: ImportFoldersResponse) => void;
  intervalMs?: number;
  timeoutMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export interface ImportFolderCheckPollResult {
  status: "complete" | "timeout";
  response: ImportFoldersResponse | null;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export async function pollImportFolderCheck(
  options: ImportFolderCheckPollOptions,
): Promise<ImportFolderCheckPollResult> {
  const intervalMs = options.intervalMs ?? IMPORT_FOLDER_POLL_INTERVAL_MS;
  const timeoutMs = options.timeoutMs ?? IMPORT_FOLDER_CHECK_TIMEOUT_MS;
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? defaultSleep;
  const deadline = now() + timeoutMs;
  let latest: ImportFoldersResponse | null = null;

  while (true) {
    const response = await options.fetchFolders();
    latest = response;
    options.onSnapshot?.(response);
    if (
      isImportFolderCheckComplete(
        response,
        options.checkedNames,
        options.requestedAt,
      )
    ) {
      return { status: "complete", response };
    }
    const remaining = deadline - now();
    if (remaining <= 0) {
      return { status: "timeout", response: latest };
    }
    await sleep(Math.min(intervalMs, remaining));
  }
}
