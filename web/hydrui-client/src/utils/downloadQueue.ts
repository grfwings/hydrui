import {
  AddFilesRequest,
  AddUrlRequest,
  AddUrlResponse,
  ClearFileDeletionRecordRequest,
  FileMetadataResponse,
  GallerySeedLogInfo,
  ImportSeedCacheInfo,
  NewPageRequest,
  NewPageResponse,
  Page,
  PageInfoResponse,
  PageResponse,
  UndeleteFilesRequest,
  UrlFilesResponse,
} from "@/api/types";
import {
  CLOSE_PAGE_MIN_API_VERSION,
  HYDRUI_RETRY_PAGE_PREFIX,
  HYDRUI_TEMP_RETRY_PAGE_NAME,
  HydrusPageType,
  ImportSeedStatus,
  getImporterPageTypeLabel,
} from "@/constants/imports";
import { getQueueSeedFingerprint, getQueueSeedKey } from "@/store/queueStore";

export type QueueItemCategory =
  | "pending"
  | "imported"
  | "deleted"
  | "error"
  | "ignored"
  | "skipped";

export type IgnoredReasonKind = "403" | "404" | "451" | "blacklisted" | "other";

export type DeletionResolutionState = "restored" | "in_trash" | "purged";

export interface SimpleStatusCounts {
  failed: number;
  deleted: number;
  ignored: number;
  skipped: number;
}

export interface QueueSummary {
  pageType: number;
  label: string;
  totalProcessed: number;
  totalToProcess: number;
  pendingCount: number;
  failedCount: number;
  deletedCount: number;
  ignoredCount: number;
  skippedCount: number;
  importedCount: number;
  isPaused: boolean;
  statusText: string;
  sourceCount: number;
}

export interface QueueSource {
  key: string;
  label: string;
  url?: string | undefined;
  queryText?: string | undefined;
  isPaused: boolean;
  checkingPaused: boolean;
  lastCheckTime?: number | undefined;
  nextCheckTime?: number | null | undefined;
  statusText: string;
  totalProcessed: number;
  totalToProcess: number;
}

export interface QueueItem {
  id: string;
  index: number;
  sourceKey: string;
  sourceLabel: string;
  importData: string;
  isHttpUrl: boolean;
  status: number;
  category: QueueItemCategory;
  ignoredKind: IgnoredReasonKind | null;
  note: string;
  hash: string | null;
  created?: number | undefined;
  modified?: number | undefined;
}

export interface QueueGalleryLogItem {
  id: string;
  index: number;
  sourceKey: string;
  sourceLabel: string;
  url: string;
  status: number;
  category: QueueItemCategory;
  note: string;
  created?: number | undefined;
  modified?: number | undefined;
}

export interface ExtractedQueueData {
  summary: QueueSummary | null;
  sources: QueueSource[];
  items: QueueItem[];
  galleryLogItems: QueueGalleryLogItem[];
}

export interface QueueApiClient {
  getPages: () => Promise<PageResponse>;
  getPageInfo: (
    pageKey: string,
    simple?: boolean,
    signal?: AbortSignal,
  ) => Promise<PageInfoResponse>;
  addFiles: (body: AddFilesRequest) => Promise<void>;
  addUrl: (body: AddUrlRequest) => Promise<AddUrlResponse>;
  getUrlFiles: (
    url: string,
    doublecheckFileSystem?: boolean,
    signal?: AbortSignal,
  ) => Promise<UrlFilesResponse>;
  getFileMetadataByHashes: (
    hashes: string[],
    signal?: AbortSignal,
  ) => Promise<FileMetadataResponse>;
  undeleteFiles: (body: UndeleteFilesRequest) => Promise<void>;
  clearFileDeletionRecord: (
    body: ClearFileDeletionRecordRequest,
  ) => Promise<void>;
  newPage: (body: NewPageRequest) => Promise<NewPageResponse>;
  closePage: (pageKey: string) => Promise<void>;
}

export interface RetryPageCache {
  pageKey: string | null;
  pageName: string;
  usedUrls: Set<string>;
}

export interface RetryQueueItemsOptions {
  items: QueueItem[];
  originPageKey: string;
  originPageType: number;
  isOriginMediaPage: boolean;
  apiVersion: number;
  clearDeletionRecords?: boolean;
  additionalTags?: Record<string, string[]>;
  retryPageCache?: RetryPageCache | null;
  onRetryPageSelected?: (cache: RetryPageCache) => void;
  onProgress?: (completed: number, total: number) => void;
  onBackgroundSyncComplete?: (importedHashes: string[]) => void;
  pollDelayMs?: (attempt: number) => number;
  maxPollAttempts?: number;
}

export interface RetryQueueResult {
  restoredFromTrashCount: number;
  clearedDeletionCount: number;
  queuedInPlaceCount: number;
  queuedOnRetryPageCount: number;
  retryPageName: string | null;
  backgroundSync: Promise<string[]> | null;
}

function parseHumanInt(raw: string | undefined): number {
  if (!raw) return 0;
  const parsed = Number.parseInt(raw.replace(/,/g, ""), 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Parses Hydrus's compact `simple_status` suffix (e.g. `"12 - 3Ign1D2F4S"`).
 */
export function parseSimpleStatusCounts(
  simpleStatus?: string,
  fullStatus?: string,
): SimpleStatusCounts {
  let ignored = 0;
  let deleted = 0;
  let failed = 0;
  let skipped = 0;

  if (simpleStatus) {
    const suffixIndex = simpleStatus.indexOf(" - ");
    const suffix =
      suffixIndex >= 0 ? simpleStatus.slice(suffixIndex + 3) : simpleStatus;
    ignored = parseHumanInt(/([\d,]+)Ign/.exec(suffix)?.[1]);
    deleted = parseHumanInt(/([\d,]+)D/.exec(suffix)?.[1]);
    failed = parseHumanInt(/([\d,]+)F/.exec(suffix)?.[1]);
    skipped = parseHumanInt(/([\d,]+)S/.exec(suffix)?.[1]);
  }

  if (fullStatus) {
    const statusIgnored = parseHumanInt(
      /([\d,]+)\s+ignored\b/i.exec(fullStatus)?.[1],
    );
    const statusDeleted = parseHumanInt(
      /([\d,]+)\s+previously deleted\b/i.exec(fullStatus)?.[1],
    );
    const statusFailed = parseHumanInt(
      /([\d,]+)\s+failed\b/i.exec(fullStatus)?.[1],
    );
    const statusSkipped = parseHumanInt(
      /([\d,]+)\s+skipped\b/i.exec(fullStatus)?.[1],
    );
    if (statusIgnored > 0) ignored = statusIgnored;
    if (statusDeleted > 0) deleted = statusDeleted;
    if (statusFailed > 0) failed = statusFailed;
    if (statusSkipped > 0) skipped = statusSkipped;
  }

  return { failed, deleted, ignored, skipped };
}

export function classifyImportStatus(status: number): QueueItemCategory {
  switch (status) {
    case ImportSeedStatus.UNKNOWN:
    case ImportSeedStatus.PAUSED:
      return "pending";
    case ImportSeedStatus.SUCCESSFUL_AND_NEW:
    case ImportSeedStatus.SUCCESSFUL_BUT_REDUNDANT:
    case ImportSeedStatus.NEW:
    case ImportSeedStatus.SUCCESSFUL_AND_CHILD_FILES:
      return "imported";
    case ImportSeedStatus.DELETED:
      return "deleted";
    case ImportSeedStatus.ERROR:
      return "error";
    case ImportSeedStatus.VETOED:
      return "ignored";
    case ImportSeedStatus.SKIPPED:
      return "skipped";
    default:
      return "error";
  }
}

export function classifyIgnoredReason(
  status: number,
  note?: string,
): IgnoredReasonKind | null {
  if (status !== ImportSeedStatus.VETOED) {
    return null;
  }
  const trimmed = (note ?? "").trim();
  if (/^403\b/.test(trimmed)) return "403";
  if (/^404\b/.test(trimmed)) return "404";
  if (/\b451\b/.test(trimmed)) return "451";
  if (/blacklisted!$/i.test(trimmed)) return "blacklisted";
  return "other";
}

export interface SummarizedQueueNote {
  summary: string;
  hasDetails: boolean;
}

function decodeBasicHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ");
}

function unquotePythonString(raw: string): string {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
  ) {
    const inner = trimmed.slice(1, -1);
    return inner
      .replace(/\\n/g, "\n")
      .replace(/\\r/g, "\r")
      .replace(/\\t/g, "\t")
      .replace(/\\'/g, "'")
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, "\\");
  }
  return trimmed;
}

/**
 * Condenses verbose Hydrus `FileSeed.note` values (which embed `repr(exception)`,
 * truncated HTML error pages, and full Python tracebacks) into a concise
 * single-line summary while preserving `hasDetails` so callers can offer an
 * expandable raw view.
 */
export function summarizeQueueNote(rawNote?: string): SummarizedQueueNote {
  const full = (rawNote ?? "").trim();
  if (!full) {
    return { summary: "", hasDetails: false };
  }

  let hasDetails = false;
  let working = full;

  const tbIndex = working.indexOf("Traceback (most recent call last):");
  if (tbIndex >= 0) {
    working = working.slice(0, tbIndex).trim();
    hasDetails = true;
  }

  const copyHintPattern =
    /(?:…|\.\.\.)?\s*\(Copy note to see full error\)\s*$/i;
  if (copyHintPattern.test(working)) {
    working = working.replace(copyHintPattern, "").trim();
    hasDetails = true;
  }

  let exceptionName: string | null = null;
  const exceptionMatch =
    /^([A-Za-z_][A-Za-z0-9_.]*(?:Exception|Error))\(([\s\S]*)\)$/.exec(working);
  if (exceptionMatch) {
    const rawName = exceptionMatch[1] ?? "";
    const parts = rawName.split(".");
    exceptionName = parts[parts.length - 1] || rawName;
    working = unquotePythonString(exceptionMatch[2] ?? "");
    hasDetails = true;
  }

  let statusCode: string | null = null;
  const statusMatch = /^(\d{3})\s*:\s*([\s\S]*)$/.exec(working);
  if (statusMatch) {
    statusCode = statusMatch[1] ?? null;
    working = (statusMatch[2] ?? "").trim();
  }

  const longErrorBoilerplate =
    /^The server's error text was too long to display\.\s*The first part follows,\s*while a larger chunk has been written to the log\.?\s*/i;
  if (longErrorBoilerplate.test(working)) {
    working = working.replace(longErrorBoilerplate, "").trim();
    hasDetails = true;
  }

  let detailSnippet = "";
  if (/<(?:!doctype|html|head|body|title|h1|div|meta|link)\b/i.test(working)) {
    hasDetails = true;
    const titleMatch =
      /<title[^>]*>([\s\S]*?)(?:<\/title>|$)/i.exec(working) ??
      /<h1[^>]*>([\s\S]*?)(?:<\/h1>|$)/i.exec(working);
    if (titleMatch?.[1]) {
      const cleanedTitle = decodeBasicHtmlEntities(
        titleMatch[1].replace(/<[^>]*>/g, " "),
      )
        .replace(/\s+/g, " ")
        .trim();
      // Ignore truncated tag fragments if cut off mid-entity or empty
      if (cleanedTitle && !cleanedTitle.startsWith("<")) {
        detailSnippet = cleanedTitle;
      }
    }
  } else if (working.startsWith("{")) {
    const jsonMsg =
      /"message"\s*:\s*"([^"]+)"/i.exec(working)?.[1] ??
      /"error"\s*:\s*"([^"]+)"/i.exec(working)?.[1];
    if (jsonMsg) {
      detailSnippet = jsonMsg.trim();
      hasDetails = true;
    }
  }

  if (
    !detailSnippet &&
    working &&
    !/<(?:!doctype|html|head|meta|link)\b/i.test(working)
  ) {
    const lines = working
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length > 1) {
      hasDetails = true;
    }
    detailSnippet = (lines[0] ?? "").replace(/\s+/g, " ").trim();
  }

  const MAX_DETAIL_LEN = 140;
  if (detailSnippet.length > MAX_DETAIL_LEN) {
    detailSnippet = `${detailSnippet.slice(0, MAX_DETAIL_LEN).trimEnd()}…`;
    hasDetails = true;
  }

  let summary = "";
  if (statusCode && exceptionName) {
    summary = detailSnippet
      ? `HTTP ${statusCode} (${exceptionName}) — ${detailSnippet}`
      : `HTTP ${statusCode} (${exceptionName})`;
  } else if (statusCode) {
    summary = detailSnippet
      ? `HTTP ${statusCode} — ${detailSnippet}`
      : `HTTP ${statusCode}`;
  } else if (exceptionName) {
    summary = detailSnippet
      ? `${exceptionName}: ${detailSnippet}`
      : exceptionName;
  } else {
    summary = detailSnippet || full.slice(0, MAX_DETAIL_LEN);
  }

  if (summary !== full) {
    hasDetails = true;
  }

  return { summary, hasDetails };
}

export function isHttpUrl(value: string): boolean {
  return /^https?:\/\//i.test(value.trim());
}

interface RawImporterEntry {
  key: string;
  label: string;
  url?: string | undefined;
  queryText?: string | undefined;
  filesPaused: boolean;
  checkingPaused: boolean;
  lastCheckTime?: number | undefined;
  nextCheckTime?: number | null | undefined;
  imports: ImportSeedCacheInfo;
  galleryLog?: GallerySeedLogInfo | undefined;
}

function collectRawImporters(
  pageInfo: PageInfoResponse["page_info"],
): RawImporterEntry[] {
  const mgmt = pageInfo.management;
  if (!mgmt) return [];

  if (mgmt.urls_import) {
    return [
      {
        key: "urls_import",
        label: pageInfo.name || "URL Downloader",
        filesPaused: Boolean(mgmt.urls_import.files_paused),
        checkingPaused: Boolean(mgmt.urls_import.gallery_paused),
        imports: mgmt.urls_import.imports,
        galleryLog: mgmt.urls_import.gallery_log,
      },
    ];
  }

  if (mgmt.simple_downloader_import) {
    return [
      {
        key: "simple_downloader_import",
        label: pageInfo.name || "Simple Downloader",
        filesPaused: Boolean(mgmt.simple_downloader_import.files_paused),
        checkingPaused: Boolean(mgmt.simple_downloader_import.gallery_paused),
        imports: mgmt.simple_downloader_import.imports,
        galleryLog: mgmt.simple_downloader_import.gallery_log,
      },
    ];
  }

  if (mgmt.hdd_import) {
    return [
      {
        key: "hdd_import",
        label: pageInfo.name || "HDD Import",
        filesPaused: Boolean(mgmt.hdd_import.files_paused),
        checkingPaused: false,
        imports: mgmt.hdd_import.imports,
        galleryLog: mgmt.hdd_import.gallery_log,
      },
    ];
  }

  if (mgmt.multiple_gallery_import) {
    return mgmt.multiple_gallery_import.gallery_imports.map((entry, idx) => {
      const label =
        [entry.source, entry.query_text].filter(Boolean).join(": ") ||
        `Gallery ${idx + 1}`;
      return {
        key: entry.gallery_key,
        label,
        queryText: entry.query_text,
        filesPaused: Boolean(entry.files_paused),
        checkingPaused: Boolean(entry.gallery_paused),
        imports: entry.imports,
        galleryLog: entry.gallery_log,
      };
    });
  }

  if (mgmt.multiple_watcher_import) {
    return mgmt.multiple_watcher_import.watcher_imports.map((entry, idx) => ({
      key: entry.watcher_key,
      label: entry.subject?.trim() || entry.url || `Watcher ${idx + 1}`,
      url: entry.url,
      filesPaused: Boolean(entry.files_paused),
      checkingPaused: Boolean(entry.checking_paused),
      lastCheckTime: entry.last_check_time,
      nextCheckTime: entry.next_check_time,
      imports: entry.imports,
      galleryLog: entry.gallery_log,
    }));
  }

  return [];
}

function hasImporterManagement(
  pageInfo: PageInfoResponse["page_info"],
): boolean {
  const mgmt = pageInfo.management;
  if (!mgmt) return false;
  return Boolean(
    mgmt.urls_import ||
      mgmt.simple_downloader_import ||
      mgmt.hdd_import ||
      mgmt.multiple_gallery_import ||
      mgmt.multiple_watcher_import,
  );
}

export function getImporterCloseStatus(
  pageInfo: PageInfoResponse["page_info"],
): { itemCount: number; hasUnpausedPendingFiles: boolean } | null {
  if (!hasImporterManagement(pageInfo)) return null;

  const importers = collectRawImporters(pageInfo);
  return {
    itemCount: importers.reduce(
      (count, { imports }) => count + imports.total_to_process,
      0,
    ),
    hasUnpausedPendingFiles: importers.some(
      ({ imports, filesPaused }) =>
        !filesPaused && imports.total_processed < imports.total_to_process,
    ),
  };
}

export function summarizePageQueue(
  pageInfo: PageInfoResponse["page_info"],
): QueueSummary | null {
  if (!hasImporterManagement(pageInfo)) {
    return null;
  }

  const rawImporters = collectRawImporters(pageInfo);
  let totalProcessed = 0;
  let totalToProcess = 0;
  let failedCount = 0;
  let deletedCount = 0;
  let ignoredCount = 0;
  let skippedCount = 0;
  let importedCount = 0;

  for (const entry of rawImporters) {
    totalProcessed += entry.imports.total_processed;
    totalToProcess += entry.imports.total_to_process;

    if (entry.imports.import_items) {
      for (const seed of entry.imports.import_items) {
        const category = classifyImportStatus(seed.status);
        if (category === "error") failedCount++;
        else if (category === "deleted") deletedCount++;
        else if (category === "ignored") ignoredCount++;
        else if (category === "skipped") skippedCount++;
        else if (category === "imported") importedCount++;
      }
    } else {
      const parsed = parseSimpleStatusCounts(
        entry.imports.simple_status,
        entry.imports.status,
      );
      failedCount += parsed.failed;
      deletedCount += parsed.deleted;
      ignoredCount += parsed.ignored;
      skippedCount += parsed.skipped;
      importedCount += Math.max(
        0,
        entry.imports.total_processed -
          parsed.failed -
          parsed.deleted -
          parsed.ignored -
          parsed.skipped,
      );
    }
  }

  const pendingCount = Math.max(0, totalToProcess - totalProcessed);
  const isPaused =
    rawImporters.length > 0 &&
    rawImporters.every((e) => e.filesPaused || e.checkingPaused);

  let statusText = "";
  if (rawImporters.length === 1 && rawImporters[0]) {
    statusText =
      rawImporters[0].imports.status ||
      rawImporters[0].imports.simple_status ||
      `${totalProcessed} / ${totalToProcess} processed`;
  } else if (rawImporters.length > 1) {
    statusText = `${rawImporters.length} sources · ${totalProcessed} / ${totalToProcess} processed`;
  } else {
    statusText = "Queue empty";
  }

  return {
    pageType: pageInfo.page_type,
    label: getImporterPageTypeLabel(pageInfo.page_type),
    totalProcessed,
    totalToProcess,
    pendingCount,
    failedCount,
    deletedCount,
    ignoredCount,
    skippedCount,
    importedCount,
    isPaused,
    statusText,
    sourceCount: rawImporters.length,
  };
}

export function extractQueueData(
  pageInfo: PageInfoResponse["page_info"],
): ExtractedQueueData {
  const summary = summarizePageQueue(pageInfo);
  if (!summary) {
    return {
      summary: null,
      sources: [],
      items: [],
      galleryLogItems: [],
    };
  }

  const rawImporters = collectRawImporters(pageInfo);
  const sources: QueueSource[] = [];
  const items: QueueItem[] = [];
  const galleryLogItems: QueueGalleryLogItem[] = [];
  let itemIndex = 0;
  let logIndex = 0;

  for (const entry of rawImporters) {
    sources.push({
      key: entry.key,
      label: entry.label,
      url: entry.url,
      queryText: entry.queryText,
      isPaused: entry.filesPaused,
      checkingPaused: entry.checkingPaused,
      lastCheckTime: entry.lastCheckTime,
      nextCheckTime: entry.nextCheckTime,
      statusText:
        entry.imports.status ||
        entry.imports.simple_status ||
        `${entry.imports.total_processed} / ${entry.imports.total_to_process}`,
      totalProcessed: entry.imports.total_processed,
      totalToProcess: entry.imports.total_to_process,
    });

    for (const seed of entry.imports.import_items ?? []) {
      const idx = itemIndex++;
      items.push({
        id: `${entry.key}:${idx}:${seed.import_data}`,
        index: idx,
        sourceKey: entry.key,
        sourceLabel: entry.label,
        importData: seed.import_data,
        isHttpUrl: isHttpUrl(seed.import_data),
        status: seed.status,
        category: classifyImportStatus(seed.status),
        ignoredKind: classifyIgnoredReason(seed.status, seed.note),
        note: seed.note ?? "",
        hash: seed.hash ?? null,
        created: seed.created,
        modified: seed.modified,
      });
    }

    for (const log of entry.galleryLog?.log_items ?? []) {
      const idx = logIndex++;
      galleryLogItems.push({
        id: `${entry.key}:log:${idx}:${log.url}`,
        index: idx,
        sourceKey: entry.key,
        sourceLabel: entry.label,
        url: log.url,
        status: log.status,
        category: classifyImportStatus(log.status),
        note: log.note ?? "",
        created: log.created,
        modified: log.modified,
      });
    }
  }

  return {
    summary,
    sources,
    items,
    galleryLogItems,
  };
}

/**
 * Filters out queue items dismissed by the user in Hydrui (matched by status +
 * timestamp fingerprint so newly updated/re-imported URLs automatically reappear)
 * and recomputes summary counts from the remaining items.
 */
export function filterDismissedQueueData(
  extracted: ExtractedQueueData,
  dismissedScopeMap?: Record<string, string>,
): { data: ExtractedQueueData; hiddenCount: number } {
  if (
    !extracted.summary ||
    !dismissedScopeMap ||
    Object.keys(dismissedScopeMap).length === 0
  ) {
    return { data: extracted, hiddenCount: 0 };
  }

  let hiddenCount = 0;
  const visibleItems = extracted.items.filter((item) => {
    const key = getQueueSeedKey(item.sourceKey, item.importData);
    const dismissedFp = dismissedScopeMap[key];
    if (!dismissedFp) return true;
    const currentFp = getQueueSeedFingerprint(
      item.status,
      item.modified,
      item.created,
    );
    if (dismissedFp === currentFp) {
      hiddenCount += 1;
      return false;
    }
    return true;
  });

  if (hiddenCount === 0) {
    return { data: extracted, hiddenCount: 0 };
  }

  let pendingCount = 0;
  let failedCount = 0;
  let deletedCount = 0;
  let ignoredCount = 0;
  let skippedCount = 0;
  let importedCount = 0;
  let redundantCount = 0;
  const perSourceCounts = new Map<
    string,
    { processed: number; total: number }
  >();

  for (const item of visibleItems) {
    const srcStats = perSourceCounts.get(item.sourceKey) ?? {
      processed: 0,
      total: 0,
    };
    srcStats.total += 1;
    if (item.category === "pending") {
      pendingCount += 1;
    } else {
      srcStats.processed += 1;
      if (item.category === "error") failedCount += 1;
      else if (item.category === "deleted") deletedCount += 1;
      else if (item.category === "ignored") ignoredCount += 1;
      else if (item.category === "skipped") skippedCount += 1;
      else if (item.category === "imported") {
        importedCount += 1;
        if (item.status === ImportSeedStatus.SUCCESSFUL_BUT_REDUNDANT) {
          redundantCount += 1;
        }
      }
    }
    perSourceCounts.set(item.sourceKey, srcStats);
  }

  const totalToProcess = visibleItems.length;
  const totalProcessed = totalToProcess - pendingCount;

  const updatedSources = extracted.sources.map((src) => {
    const stats = perSourceCounts.get(src.key) ?? { processed: 0, total: 0 };
    return {
      ...src,
      totalProcessed: stats.processed,
      totalToProcess: stats.total,
    };
  });

  const statusParts: string[] = [];
  if (importedCount > 0) {
    statusParts.push(
      redundantCount > 0
        ? `${importedCount.toLocaleString()} successful (${redundantCount.toLocaleString()} already in db)`
        : `${importedCount.toLocaleString()} successful`,
    );
  }
  if (pendingCount > 0) {
    statusParts.push(`${pendingCount.toLocaleString()} queued`);
  }
  if (ignoredCount > 0) {
    statusParts.push(`${ignoredCount.toLocaleString()} ignored`);
  }
  if (deletedCount > 0) {
    statusParts.push(`${deletedCount.toLocaleString()} previously deleted`);
  }
  if (failedCount > 0) {
    statusParts.push(`${failedCount.toLocaleString()} failed`);
  }
  if (skippedCount > 0) {
    statusParts.push(`${skippedCount.toLocaleString()} skipped`);
  }
  const statusText =
    statusParts.length > 0
      ? statusParts.join(", ")
      : visibleItems.length === 0
        ? "All items removed from list"
        : `${totalProcessed} / ${totalToProcess} processed`;

  const updatedSummary: QueueSummary = {
    ...extracted.summary,
    totalProcessed,
    totalToProcess,
    pendingCount,
    failedCount,
    deletedCount,
    ignoredCount,
    skippedCount,
    importedCount,
    statusText,
  };

  return {
    data: {
      summary: updatedSummary,
      sources: updatedSources,
      items: visibleItems,
      galleryLogItems: extracted.galleryLogItems,
    },
    hiddenCount,
  };
}

/**
 * Inspects deleted queue items' hashes via file metadata to determine whether
 * each file is already restored to local media, still sitting in Trash, or
 * physically purged (requiring `clear_file_deletion_record` + re-download).
 */
export async function resolveDeletedHashStates(
  api: Pick<QueueApiClient, "getFileMetadataByHashes">,
  hashes: string[],
  signal?: AbortSignal,
): Promise<Map<string, DeletionResolutionState>> {
  const uniqueHashes = [...new Set(hashes.filter(Boolean))];
  const result = new Map<string, DeletionResolutionState>();
  if (uniqueHashes.length === 0) {
    return result;
  }

  const CHUNK_SIZE = 256;
  for (let i = 0; i < uniqueHashes.length; i += CHUNK_SIZE) {
    const chunk = uniqueHashes.slice(i, i + CHUNK_SIZE);
    const response = await api.getFileMetadataByHashes(chunk, signal);
    for (const meta of response.metadata) {
      if (!meta.hash) continue;
      if (meta.is_local === true && !meta.is_trashed) {
        result.set(meta.hash, "restored");
      } else if (meta.is_local === true && meta.is_trashed === true) {
        result.set(meta.hash, "in_trash");
      } else {
        result.set(meta.hash, "purged");
      }
    }
    for (const hash of chunk) {
      if (!result.has(hash)) {
        result.set(hash, "purged");
      }
    }
  }

  return result;
}

function collectPagesByType(root: Page, pageType: number): Page[] {
  const matches: Page[] = [];
  if (root.page_type === pageType) {
    matches.push(root);
  }
  for (const child of root.pages ?? []) {
    matches.push(...collectPagesByType(child, pageType));
  }
  return matches;
}

async function selectOrCreateRetryPage(
  api: QueueApiClient,
  targetUrls: string[],
  apiVersion: number,
  cachedPage?: RetryPageCache | null,
  onSelected?: (cache: RetryPageCache) => void,
): Promise<{
  pageKey: string | null;
  pageName: string;
  shouldCloseWhenDone: boolean;
}> {
  if (apiVersion >= CLOSE_PAGE_MIN_API_VERSION) {
    const created = await api.newPage({
      page_type: HydrusPageType.URL_DOWNLOADER,
      page_name: HYDRUI_TEMP_RETRY_PAGE_NAME,
      focus_page: false,
    });
    return {
      pageKey: created.page_key,
      pageName: created.page_name,
      shouldCloseWhenDone: true,
    };
  }

  // Fast path: if this modal session already picked/created a retry tab and none
  // of targetUrls collide with URLs already sent to it, reuse it immediately
  // without re-fetching getPages/getPageInfo.
  if (cachedPage && targetUrls.every((url) => !cachedPage.usedUrls.has(url))) {
    for (const url of targetUrls) {
      cachedPage.usedUrls.add(url);
    }
    return {
      pageKey: cachedPage.pageKey,
      pageName: cachedPage.pageName,
      shouldCloseWhenDone: false,
    };
  }

  // On Hydrus < API v97 (no close_page), reuse an existing "hydrui retries"
  // downloader tab whenever none of targetUrls already exist on it in a
  // non-ERROR state (since Hydrus skips duplicate non-ERROR seeds on the same tab).
  const targetUrlSet = new Set(targetUrls);
  const existingRetryNames = new Set<string>();

  try {
    const pagesResponse = await api.getPages();
    const downloaderPages = collectPagesByType(
      pagesResponse.pages,
      HydrusPageType.URL_DOWNLOADER,
    ).filter((p) => p.name.startsWith(HYDRUI_RETRY_PAGE_PREFIX));

    for (const candidate of downloaderPages) {
      existingRetryNames.add(candidate.name);
      try {
        const info = await api.getPageInfo(candidate.page_key, false);
        const existingSeeds =
          info.page_info.management?.urls_import?.imports.import_items ?? [];
        const hasUnretryableDuplicate = existingSeeds.some(
          (seed) =>
            targetUrlSet.has(seed.import_data) &&
            seed.status !== ImportSeedStatus.ERROR,
        );
        if (!hasUnretryableDuplicate) {
          const usedUrls = new Set<string>(
            existingSeeds
              .filter((seed) => seed.status !== ImportSeedStatus.ERROR)
              .map((seed) => seed.import_data),
          );
          for (const url of targetUrls) usedUrls.add(url);
          onSelected?.({
            pageKey: candidate.page_key,
            pageName: candidate.name,
            usedUrls,
          });
          return {
            pageKey: candidate.page_key,
            pageName: candidate.name,
            shouldCloseWhenDone: false,
          };
        }
      } catch {
        // Ignore candidate inspection errors and continue searching.
      }
    }
  } catch {
    // Fall through to creating a new retry page name.
  }

  let suffix = 1;
  let chosenName = HYDRUI_RETRY_PAGE_PREFIX;
  while (existingRetryNames.has(chosenName)) {
    suffix += 1;
    chosenName = `${HYDRUI_RETRY_PAGE_PREFIX} (${suffix})`;
  }

  try {
    const created = await api.newPage({
      page_type: HydrusPageType.URL_DOWNLOADER,
      page_name: chosenName,
      focus_page: false,
    });
    onSelected?.({
      pageKey: created.page_key,
      pageName: created.page_name,
      usedUrls: new Set(targetUrls),
    });
    return {
      pageKey: created.page_key,
      pageName: created.page_name,
      shouldCloseWhenDone: false,
    };
  } catch {
    // Fallback for older Hydrus versions without /manage_pages/new_page:
    // add_url with destination_page_name creates the tab automatically.
    onSelected?.({
      pageKey: null,
      pageName: chosenName,
      usedUrls: new Set(targetUrls),
    });
    return {
      pageKey: null,
      pageName: chosenName,
      shouldCloseWhenDone: false,
    };
  }
}

async function watchRetryPageAndSync(
  api: QueueApiClient,
  options: {
    retryPageKey: string | null;
    retryPageName: string;
    targetUrls: string[];
    originPageKey: string;
    isOriginMediaPage: boolean;
    shouldCloseWhenDone: boolean;
    pollDelayMs: (attempt: number) => number;
    maxPollAttempts: number;
    onComplete?: ((importedHashes: string[]) => void) | undefined;
  },
): Promise<string[]> {
  let pageKey = options.retryPageKey;

  if (!pageKey) {
    try {
      const pagesResponse = await api.getPages();
      const found = collectPagesByType(
        pagesResponse.pages,
        HydrusPageType.URL_DOWNLOADER,
      ).find((p) => p.name === options.retryPageName);
      pageKey = found?.page_key ?? null;
    } catch {
      pageKey = null;
    }
  }

  if (!pageKey) {
    options.onComplete?.([]);
    return [];
  }

  const targetUrlSet = new Set(options.targetUrls);
  const collectedHashes = new Set<string>();

  for (let attempt = 0; attempt < options.maxPollAttempts; attempt++) {
    const delay = options.pollDelayMs(attempt);
    if (delay > 0) {
      await new Promise((resolve) => setTimeout(resolve, delay));
    }

    try {
      const info = await api.getPageInfo(pageKey, false);
      const urlsImport = info.page_info.management?.urls_import;
      const seeds = urlsImport?.imports.import_items ?? [];
      const matchingSeeds = seeds.filter((s) =>
        targetUrlSet.has(s.import_data),
      );

      for (const seed of matchingSeeds) {
        if (seed.hash) {
          collectedHashes.add(seed.hash);
        }
      }

      const stillPending =
        matchingSeeds.length > 0
          ? matchingSeeds.some(
              (s) =>
                s.status === ImportSeedStatus.UNKNOWN ||
                s.status === ImportSeedStatus.PAUSED,
            )
          : (urlsImport?.imports.total_processed ?? 0) <
            (urlsImport?.imports.total_to_process ?? 0);

      if (!stillPending) {
        break;
      }
    } catch {
      break;
    }
  }

  // Also check getUrlFiles for any target URLs (e.g. post URLs that spawned child files).
  if (collectedHashes.size < options.targetUrls.length) {
    for (const url of options.targetUrls) {
      try {
        const urlFiles = await api.getUrlFiles(url);
        for (const status of urlFiles.url_file_statuses) {
          if (
            status.hash &&
            (status.status === ImportSeedStatus.SUCCESSFUL_AND_NEW ||
              status.status === ImportSeedStatus.SUCCESSFUL_BUT_REDUNDANT)
          ) {
            collectedHashes.add(status.hash);
          }
        }
      } catch {
        // Ignore lookup failures.
      }
    }
  }

  const importedHashes = [...collectedHashes];

  if (
    importedHashes.length > 0 &&
    options.isOriginMediaPage &&
    options.originPageKey !== pageKey
  ) {
    try {
      await api.addFiles({
        page_key: options.originPageKey,
        hashes: importedHashes,
      });
    } catch {
      // Ignore if origin page does not accept add_files (e.g. closed).
    }
  }

  if (options.shouldCloseWhenDone) {
    try {
      await api.closePage(pageKey);
    } catch {
      // Best-effort cleanup.
    }
  }

  options.onComplete?.(importedHashes);
  return importedHashes;
}

const defaultPollDelay = (attempt: number) => (attempt < 8 ? 1500 : 4000);

/**
 * Retries failed, ignored, skipped, or previously-deleted URLs from a Hydrus
 * downloader queue, handling trash restoration, deletion-record clearing,
 * in-place `STATUS_ERROR` retries, and fresh-page retries when required.
 */
export async function retryQueueItems(
  api: QueueApiClient,
  options: RetryQueueItemsOptions,
): Promise<RetryQueueResult> {
  const urlItems = options.items.filter((item) => item.isHttpUrl);
  if (urlItems.length === 0) {
    return {
      restoredFromTrashCount: 0,
      clearedDeletionCount: 0,
      queuedInPlaceCount: 0,
      queuedOnRetryPageCount: 0,
      retryPageName: null,
      backgroundSync: null,
    };
  }

  const totalSteps = urlItems.length;
  let completedSteps = 0;
  const stepDone = () => {
    completedSteps += 1;
    options.onProgress?.(Math.min(completedSteps, totalSteps), totalSteps);
  };

  let restoredFromTrashCount = 0;
  let clearedDeletionCount = 0;
  const restoredItemIds = new Set<string>();

  if (options.clearDeletionRecords) {
    const deletedItems = urlItems.filter(
      (item) => item.status === ImportSeedStatus.DELETED,
    );

    if (deletedItems.length > 0) {
      const itemHashes = new Map<string, string[]>();
      const allCandidateHashes = new Set<string>();

      for (const item of deletedItems) {
        if (item.hash) {
          itemHashes.set(item.id, [item.hash]);
          allCandidateHashes.add(item.hash);
        } else {
          try {
            const urlFiles = await api.getUrlFiles(item.importData);
            const hashes = urlFiles.url_file_statuses
              .filter(
                (s) => Boolean(s.hash) && s.status === ImportSeedStatus.DELETED,
              )
              .map((s) => s.hash as string);
            itemHashes.set(item.id, hashes);
            for (const h of hashes) allCandidateHashes.add(h);
          } catch {
            itemHashes.set(item.id, []);
          }
        }
      }

      const hashStates = await resolveDeletedHashStates(api, [
        ...allCandidateHashes,
      ]);

      const trashedHashes: string[] = [];
      const alreadyLocalHashes: string[] = [];
      const purgedHashes: string[] = [];

      for (const [hash, state] of hashStates.entries()) {
        if (state === "in_trash") trashedHashes.push(hash);
        else if (state === "restored") alreadyLocalHashes.push(hash);
        else purgedHashes.push(hash);
      }

      if (trashedHashes.length > 0) {
        await api.undeleteFiles({ hashes: trashedHashes });
        restoredFromTrashCount += trashedHashes.length;
      }

      const localHashesToAttach = [...trashedHashes, ...alreadyLocalHashes];
      if (localHashesToAttach.length > 0 && options.isOriginMediaPage) {
        try {
          await api.addFiles({
            page_key: options.originPageKey,
            hashes: localHashesToAttach,
          });
        } catch {
          // Best-effort attach to current page.
        }
      }

      if (purgedHashes.length > 0) {
        await api.clearFileDeletionRecord({ hashes: purgedHashes });
        clearedDeletionCount += purgedHashes.length;
      }

      const purgedSet = new Set(purgedHashes);
      for (const item of deletedItems) {
        const hashes = itemHashes.get(item.id) ?? [];
        if (hashes.length > 0 && hashes.every((h) => !purgedSet.has(h))) {
          restoredItemIds.add(item.id);
          stepDone();
        }
      }
    }
  }

  const itemsToDownload = urlItems.filter(
    (item) => !restoredItemIds.has(item.id),
  );

  const inPlaceUrls: string[] = [];
  const freshPageUrls: string[] = [];
  const seenUrls = new Set<string>();

  for (const item of itemsToDownload) {
    if (seenUrls.has(item.importData)) {
      stepDone();
      continue;
    }
    seenUrls.add(item.importData);

    if (
      options.originPageType === HydrusPageType.URL_DOWNLOADER &&
      item.status === ImportSeedStatus.ERROR
    ) {
      inPlaceUrls.push(item.importData);
    } else {
      freshPageUrls.push(item.importData);
    }
  }

  for (const url of inPlaceUrls) {
    await api.addUrl({
      url,
      destination_page_key: options.originPageKey,
      show_destination_page: false,
      ...(options.additionalTags
        ? { service_keys_to_additional_tags: options.additionalTags }
        : {}),
    });
    stepDone();
  }

  let retryPageName: string | null = null;
  let backgroundSync: Promise<string[]> | null = null;

  if (freshPageUrls.length > 0) {
    const retryTarget = await selectOrCreateRetryPage(
      api,
      freshPageUrls,
      options.apiVersion,
      options.retryPageCache,
      options.onRetryPageSelected,
    );
    retryPageName = retryTarget.pageName;

    for (const url of freshPageUrls) {
      await api.addUrl({
        url,
        ...(retryTarget.pageKey
          ? { destination_page_key: retryTarget.pageKey }
          : { destination_page_name: retryTarget.pageName }),
        show_destination_page: false,
        ...(options.additionalTags
          ? { service_keys_to_additional_tags: options.additionalTags }
          : {}),
      });
      stepDone();
    }

    backgroundSync = watchRetryPageAndSync(api, {
      retryPageKey: retryTarget.pageKey,
      retryPageName: retryTarget.pageName,
      targetUrls: freshPageUrls,
      originPageKey: options.originPageKey,
      isOriginMediaPage: options.isOriginMediaPage,
      shouldCloseWhenDone: retryTarget.shouldCloseWhenDone,
      pollDelayMs: options.pollDelayMs ?? defaultPollDelay,
      maxPollAttempts: options.maxPollAttempts ?? 18,
      onComplete: options.onBackgroundSyncComplete,
    });
  }

  return {
    restoredFromTrashCount,
    clearedDeletionCount,
    queuedInPlaceCount: inPlaceUrls.length,
    queuedOnRetryPageCount: freshPageUrls.length,
    retryPageName,
    backgroundSync,
  };
}
