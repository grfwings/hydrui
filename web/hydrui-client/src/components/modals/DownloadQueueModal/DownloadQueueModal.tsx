import {
  ArrowPathIcon,
  ArrowTopRightOnSquareIcon,
  ArrowUturnLeftIcon,
  ArrowsUpDownIcon,
  ChevronDownIcon,
  ClipboardDocumentIcon,
  ExclamationTriangleIcon,
  MagnifyingGlassIcon,
  PauseCircleIcon,
  TrashIcon,
  WindowIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import { FocusTrap } from "focus-trap-react";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import ConfirmModal from "@/components/modals/ConfirmModal/ConfirmModal";
import PushButton from "@/components/widgets/PushButton/PushButton";
import {
  ImportSeedStatus,
  getImportSeedStatusLabel,
  getImporterPageTypeLabel,
} from "@/constants/imports";
import { useShortcut } from "@/hooks/useShortcut";
import { client } from "@/store/apiStore";
import { usePageStore } from "@/store/pageStore";
import { getQueueScopeKey, useQueueStore } from "@/store/queueStore";
import { useToastStore } from "@/store/toastStore";
import {
  type DeletionResolutionState,
  type ExtractedQueueData,
  type QueueItem,
  type RetryPageCache,
  extractQueueData,
  filterDismissedQueueData,
  resolveDeletedHashStates,
  retryQueueItems,
  summarizeQueueNote,
} from "@/utils/downloadQueue";

import "./index.css";

interface DownloadQueueModalProps {
  pageKey: string;
  onClose: () => void;
}

type QueueTab =
  | "all"
  | "pending"
  | "failed"
  | "ignored"
  | "deleted"
  | "skipped"
  | "imported"
  | "gallery_log";

const INITIAL_VISIBLE_ITEMS = 150;
const VISIBLE_BATCH_STEP = 150;

function formatRelativeTimestamp(timestamp?: number): string {
  if (!timestamp) return "";
  const seconds = Math.floor(Date.now() / 1000 - timestamp);
  if (seconds < 5) return "just now";
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(
    target.closest("a, button, input, select, textarea, label, pre"),
  );
}

const DownloadQueueModal: React.FC<DownloadQueueModalProps> = ({
  pageKey,
  onClose,
}) => {
  const {
    virtualPages,
    actions: {
      addVirtualPage,
      updateVirtualPage,
      setPage,
      fetchPages,
      refreshQueueSummary,
      setActivePageQueueSummary,
    },
  } = usePageStore();
  const {
    dismissedByScope,
    actions: { dismissSeeds, restoreScopeSnapshot, clearDismissedScope },
  } = useQueueStore();
  const {
    actions: { addToast, removeToast },
  } = useToastStore();

  const [rawQueueData, setRawQueueData] = useState<ExtractedQueueData | null>(
    null,
  );
  const [pageMeta, setPageMeta] = useState<{
    name: string;
    pageType: number;
    isMediaPage: boolean;
    apiVersion: number;
  } | null>(null);
  const [deletedStates, setDeletedStates] = useState<
    Map<string, DeletionResolutionState>
  >(new Map());
  const [retriedUrls, setRetriedUrls] = useState<Set<string>>(new Set());
  const [expandedNoteIds, setExpandedNoteIds] = useState<Set<string>>(
    new Set(),
  );
  const [selectedItemIds, setSelectedItemIds] = useState<Set<string>>(
    new Set(),
  );
  const lastClickedIndexRef = useRef<number | null>(null);

  const [activeTab, setActiveTab] = useState<QueueTab>("all");
  const [selectedSourceKey, setSelectedSourceKey] = useState<string>("all");
  const [filterQuery, setFilterQuery] = useState("");
  const [reverseOrder, setReverseOrder] = useState(false);
  const [visibleLimit, setVisibleLimit] = useState(INITIAL_VISIBLE_ITEMS);

  const [showQueueMenu, setShowQueueMenu] = useState(false);
  const [rowContextMenu, setRowContextMenu] = useState<{
    x: number;
    y: number;
    items: QueueItem[];
  } | null>(null);

  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [inFlightItemIds, setInFlightItemIds] = useState<Set<string>>(
    new Set(),
  );
  const [queuedTaskCount, setQueuedTaskCount] = useState(0);
  const [activeSyncCount, setActiveSyncCount] = useState(0);

  const [pendingDeletedConfirmItems, setPendingDeletedConfirmItems] = useState<
    QueueItem[] | null
  >(null);
  const [pendingOpenManyUrls, setPendingOpenManyUrls] = useState<
    string[] | null
  >(null);

  const hasAutoSelectedTab = useRef(false);
  const mountedRef = useRef(true);
  const submissionChainRef = useRef<Promise<void>>(Promise.resolve());
  const pendingTasksRef = useRef(0);
  const retryPageCacheRef = useRef<RetryPageCache | null>(null);
  const queueMenuWrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Close menus on outside click
  useEffect(() => {
    if (!showQueueMenu && !rowContextMenu) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (
        showQueueMenu &&
        queueMenuWrapperRef.current &&
        !queueMenuWrapperRef.current.contains(e.target as Node)
      ) {
        setShowQueueMenu(false);
      }
      if (rowContextMenu) {
        const menuEl = document.querySelector(".download-queue-context-menu");
        if (!menuEl || !menuEl.contains(e.target as Node)) {
          setRowContextMenu(null);
        }
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
    };
  }, [rowContextMenu, showQueueMenu]);

  const scopeKey = useMemo(
    () =>
      pageMeta ? getQueueScopeKey(pageMeta.pageType, pageMeta.name) : null,
    [pageMeta],
  );

  const dismissedScopeMap = scopeKey ? dismissedByScope[scopeKey] : undefined;

  const { data: queueData, hiddenCount } = useMemo(() => {
    if (!rawQueueData) {
      return { data: null, hiddenCount: 0 };
    }
    return filterDismissedQueueData(rawQueueData, dismissedScopeMap);
  }, [dismissedScopeMap, rawQueueData]);

  // Keep PageView's top queue bar synced with filtered summary counts
  useEffect(() => {
    if (queueData?.summary) {
      setActivePageQueueSummary?.(pageKey, queueData.summary);
    }
  }, [pageKey, queueData?.summary, setActivePageQueueSummary]);

  const loadQueue = useCallback(
    async (silent = false) => {
      if (!silent) {
        setIsLoading(true);
      } else {
        setIsRefreshing(true);
      }
      setLoadError(null);

      try {
        const response = await client.getPageInfo(pageKey, false);
        if (!mountedRef.current) return;

        const extracted = extractQueueData(response.page_info);
        setRawQueueData(extracted);
        setPageMeta({
          name: response.page_info.name,
          pageType: response.page_info.page_type,
          isMediaPage: response.page_info.is_media_page,
          apiVersion: response.version,
        });

        const currentScope = getQueueScopeKey(
          response.page_info.page_type,
          response.page_info.name,
        );
        const visibleExtracted = filterDismissedQueueData(
          extracted,
          useQueueStore.getState().dismissedByScope[currentScope],
        ).data;

        if (!hasAutoSelectedTab.current && visibleExtracted.summary) {
          hasAutoSelectedTab.current = true;
          if (visibleExtracted.summary.failedCount > 0) {
            setActiveTab("failed");
          } else if (visibleExtracted.summary.ignoredCount > 0) {
            setActiveTab("ignored");
          } else if (visibleExtracted.summary.pendingCount > 0) {
            setActiveTab("pending");
          } else if (visibleExtracted.summary.deletedCount > 0) {
            setActiveTab("deleted");
          }
        }

        const deletedHashes = extracted.items
          .filter(
            (item) =>
              item.status === ImportSeedStatus.DELETED && Boolean(item.hash),
          )
          .map((item) => item.hash as string);

        if (deletedHashes.length > 0) {
          try {
            const states = await resolveDeletedHashStates(
              client,
              deletedHashes,
            );
            if (mountedRef.current) {
              setDeletedStates(states);
            }
          } catch (err) {
            console.warn("Failed to inspect deleted file hashes:", err);
          }
        } else {
          setDeletedStates(new Map());
        }
      } catch (err) {
        if (!mountedRef.current) return;
        console.error("Failed to load download queue:", err);
        setLoadError(
          err instanceof Error ? err.message : "Failed to load download queue",
        );
      } finally {
        if (mountedRef.current) {
          setIsLoading(false);
          setIsRefreshing(false);
        }
      }
    },
    [pageKey],
  );

  useEffect(() => {
    void loadQueue(false);
  }, [loadQueue]);

  const isSyncingBackground = activeSyncCount > 0;
  const hasActiveWork =
    (queueData?.summary?.pendingCount ?? 0) > 0 || isSyncingBackground;

  useEffect(() => {
    if (!hasActiveWork) return;
    const intervalId = window.setInterval(() => {
      if (pendingTasksRef.current === 0) {
        void loadQueue(true);
        void refreshQueueSummary(pageKey);
      }
    }, 4000);
    return () => {
      window.clearInterval(intervalId);
    };
  }, [hasActiveWork, loadQueue, pageKey, refreshQueueSummary]);

  // Reset visible window when tab/source/filter/sort changes
  useEffect(() => {
    setVisibleLimit(INITIAL_VISIBLE_ITEMS);
    lastClickedIndexRef.current = null;
  }, [activeTab, selectedSourceKey, filterQuery, reverseOrder]);

  const sourceFilteredItems = useMemo(() => {
    const items = queueData?.items ?? [];
    if (selectedSourceKey === "all") return items;
    return items.filter((item) => item.sourceKey === selectedSourceKey);
  }, [queueData?.items, selectedSourceKey]);

  const sourceFilteredLogs = useMemo(() => {
    const logs = queueData?.galleryLogItems ?? [];
    if (selectedSourceKey === "all") return logs;
    return logs.filter((log) => log.sourceKey === selectedSourceKey);
  }, [queueData?.galleryLogItems, selectedSourceKey]);

  const tabCounts = useMemo(() => {
    let pending = 0;
    let failed = 0;
    let ignored = 0;
    let deleted = 0;
    let skipped = 0;
    let imported = 0;
    for (const item of sourceFilteredItems) {
      if (item.category === "pending") pending++;
      else if (item.category === "error") failed++;
      else if (item.category === "ignored") ignored++;
      else if (item.category === "deleted") deleted++;
      else if (item.category === "skipped") skipped++;
      else if (item.category === "imported") imported++;
    }
    return {
      all: sourceFilteredItems.length,
      pending,
      failed,
      ignored,
      deleted,
      skipped,
      imported,
      galleryLog: sourceFilteredLogs.length,
    };
  }, [sourceFilteredItems, sourceFilteredLogs]);

  const isItemRetryable = useCallback(
    (item: QueueItem): boolean => {
      if (!item.isHttpUrl) return false;
      if (
        item.category === "error" ||
        item.category === "ignored" ||
        item.category === "skipped"
      ) {
        return true;
      }
      if (item.status === ImportSeedStatus.DELETED) {
        const state = item.hash ? deletedStates.get(item.hash) : "purged";
        return state !== "restored";
      }
      return false;
    },
    [deletedStates],
  );

  const filteredItems = useMemo(() => {
    const normalizedQuery = filterQuery.trim().toLowerCase();
    const matched = sourceFilteredItems.filter((item) => {
      if (activeTab === "pending" && item.category !== "pending") return false;
      if (activeTab === "failed" && item.category !== "error") return false;
      if (activeTab === "ignored" && item.category !== "ignored") return false;
      if (activeTab === "deleted" && item.category !== "deleted") return false;
      if (activeTab === "skipped" && item.category !== "skipped") return false;
      if (activeTab === "imported" && item.category !== "imported")
        return false;

      if (normalizedQuery) {
        const summarized = summarizeQueueNote(item.note).summary;
        const haystacks = [
          item.importData,
          summarized,
          item.note,
          item.sourceLabel,
        ];
        if (!haystacks.some((h) => h.toLowerCase().includes(normalizedQuery))) {
          return false;
        }
      }
      return true;
    });
    return reverseOrder ? [...matched].reverse() : matched;
  }, [activeTab, filterQuery, reverseOrder, sourceFilteredItems]);

  const filteredGalleryLogs = useMemo(() => {
    const normalizedQuery = filterQuery.trim().toLowerCase();
    const matched = normalizedQuery
      ? sourceFilteredLogs.filter((log) =>
          [
            log.url,
            summarizeQueueNote(log.note).summary,
            log.note,
            log.sourceLabel,
          ].some((h) => h.toLowerCase().includes(normalizedQuery)),
        )
      : sourceFilteredLogs;
    return reverseOrder ? [...matched].reverse() : matched;
  }, [filterQuery, reverseOrder, sourceFilteredLogs]);

  // Hydrus whole-log breakdown groups (matching PopulateFileSeedCacheMenu)
  const queueBreakdown = useMemo(() => {
    const errorItems: QueueItem[] = [];
    const allIgnoredItems: QueueItem[] = [];
    const ignored403Items: QueueItem[] = [];
    const ignored404Items: QueueItem[] = [];
    const ignoredBlacklistedItems: QueueItem[] = [];
    const unresolvedDeletedItems: QueueItem[] = [];
    const allDeletedItems: QueueItem[] = [];
    const skippedItems: QueueItem[] = [];
    const successfulItems: QueueItem[] = [];
    const alreadyInDbItems: QueueItem[] = [];
    const newImportedItems: QueueItem[] = [];
    const nonPendingItems: QueueItem[] = [];

    for (const item of sourceFilteredItems) {
      if (item.category !== "pending") {
        nonPendingItems.push(item);
      }

      if (item.status === ImportSeedStatus.ERROR) {
        errorItems.push(item);
      } else if (item.status === ImportSeedStatus.VETOED) {
        allIgnoredItems.push(item);
        if (item.ignoredKind === "403") ignored403Items.push(item);
        else if (item.ignoredKind === "404") ignored404Items.push(item);
        else if (item.ignoredKind === "blacklisted")
          ignoredBlacklistedItems.push(item);
      } else if (item.status === ImportSeedStatus.DELETED) {
        allDeletedItems.push(item);
        const state = item.hash ? deletedStates.get(item.hash) : "purged";
        if (item.isHttpUrl && state !== "restored") {
          unresolvedDeletedItems.push(item);
        }
      } else if (item.status === ImportSeedStatus.SKIPPED) {
        skippedItems.push(item);
      } else if (item.category === "imported") {
        successfulItems.push(item);
        if (item.status === ImportSeedStatus.SUCCESSFUL_BUT_REDUNDANT) {
          alreadyInDbItems.push(item);
        } else if (item.status === ImportSeedStatus.SUCCESSFUL_AND_NEW) {
          newImportedItems.push(item);
        }
      }
    }

    return {
      errorItems,
      allIgnoredItems,
      ignored403Items,
      ignored404Items,
      ignoredBlacklistedItems,
      unresolvedDeletedItems,
      allDeletedItems,
      skippedItems,
      successfulItems,
      alreadyInDbItems,
      newImportedItems,
      nonPendingItems,
    };
  }, [deletedStates, sourceFilteredItems]);

  const selectedItems = useMemo(() => {
    if (selectedItemIds.size === 0) return [];
    const byId = new Map(sourceFilteredItems.map((i) => [i.id, i]));
    const result: QueueItem[] = [];
    for (const id of selectedItemIds) {
      const found = byId.get(id);
      if (found) result.push(found);
    }
    return result;
  }, [selectedItemIds, sourceFilteredItems]);

  const selectedRetryableItems = useMemo(
    () => selectedItems.filter(isItemRetryable),
    [isItemRetryable, selectedItems],
  );

  const handleRemoveItemsFromList = useCallback(
    (itemsToRemove: QueueItem[], label?: string) => {
      if (!scopeKey || itemsToRemove.length === 0) return;
      const snapshot = dismissSeeds(scopeKey, itemsToRemove);
      const removedIds = new Set(itemsToRemove.map((i) => i.id));
      setSelectedItemIds((prev) => {
        if (prev.size === 0) return prev;
        const next = new Set(prev);
        for (const id of removedIds) next.delete(id);
        return next;
      });

      let toastId = "";
      toastId = addToast(
        label ?? `Removed ${itemsToRemove.length} item(s) from list.`,
        "info",
        {
          actions: [
            {
              label: "Undo",
              variant: "primary",
              callback: () => {
                restoreScopeSnapshot(scopeKey, snapshot);
                removeToast(toastId);
              },
            },
            {
              label: "Dismiss",
              variant: "muted",
              callback: () => removeToast(toastId),
            },
          ],
        },
      );
    },
    [addToast, dismissSeeds, removeToast, restoreScopeSnapshot, scopeKey],
  );

  const handleRestoreDismissed = useCallback(() => {
    if (!scopeKey) return;
    clearDismissedScope(scopeKey);
    addToast("Restored all removed queue items.", "info");
  }, [addToast, clearDismissedScope, scopeKey]);

  const enqueueRetry = useCallback(
    (items: QueueItem[], clearDeletionRecords: boolean) => {
      if (!pageMeta || items.length === 0) return;
      const urlItems = items.filter((item) => item.isHttpUrl);
      if (urlItems.length === 0) {
        addToast("Selected items do not have HTTP URLs to retry.", "warning");
        return;
      }

      const itemIds = urlItems.map((item) => item.id);
      setInFlightItemIds((prev) => {
        const next = new Set(prev);
        for (const id of itemIds) next.add(id);
        return next;
      });
      setRetriedUrls((prev) => {
        const next = new Set(prev);
        for (const item of urlItems) next.add(item.importData);
        return next;
      });
      setSelectedItemIds((prev) => {
        if (prev.size === 0) return prev;
        const next = new Set(prev);
        for (const id of itemIds) next.delete(id);
        return next;
      });

      pendingTasksRef.current += 1;
      setQueuedTaskCount(pendingTasksRef.current);

      const metaSnapshot = pageMeta;

      submissionChainRef.current = submissionChainRef.current
        .catch(() => {})
        .then(async () => {
          try {
            const result = await retryQueueItems(client, {
              items: urlItems,
              originPageKey: pageKey,
              originPageType: metaSnapshot.pageType,
              isOriginMediaPage: metaSnapshot.isMediaPage,
              apiVersion: metaSnapshot.apiVersion,
              clearDeletionRecords,
              retryPageCache: retryPageCacheRef.current,
              onRetryPageSelected: (cache) => {
                retryPageCacheRef.current = cache;
              },
              onBackgroundSyncComplete: () => {
                if (mountedRef.current) {
                  setActiveSyncCount((c) => Math.max(0, c - 1));
                  if (pendingTasksRef.current === 0) {
                    void loadQueue(true);
                  }
                }
                void refreshQueueSummary(pageKey);
                void fetchPages();
              },
            });

            if (result.backgroundSync) {
              if (mountedRef.current) {
                setActiveSyncCount((c) => c + 1);
              }
              void fetchPages();
            }

            if (urlItems.length > 1 || pendingTasksRef.current === 1) {
              const summaryParts: string[] = [];
              if (result.restoredFromTrashCount > 0) {
                summaryParts.push(
                  `restored ${result.restoredFromTrashCount} from trash`,
                );
              }
              if (result.clearedDeletionCount > 0) {
                summaryParts.push(
                  `cleared ${result.clearedDeletionCount} deletion record(s)`,
                );
              }
              if (result.queuedInPlaceCount > 0) {
                summaryParts.push(
                  `re-queued ${result.queuedInPlaceCount} URL(s)`,
                );
              }
              if (result.queuedOnRetryPageCount > 0) {
                summaryParts.push(
                  `queued ${result.queuedOnRetryPageCount} URL(s) on "${result.retryPageName}"`,
                );
              }

              addToast(
                summaryParts.length > 0
                  ? `Retry queued: ${summaryParts.join(", ")}.`
                  : "Retry queued.",
                "success",
              );
            }
          } catch (err) {
            console.error("Failed to retry queue items:", err);
            if (mountedRef.current) {
              setRetriedUrls((prev) => {
                const next = new Set(prev);
                for (const item of urlItems) next.delete(item.importData);
                return next;
              });
            }
            addToast(
              `Error retrying URL(s): ${err instanceof Error ? err.message : err}`,
              "error",
            );
          } finally {
            pendingTasksRef.current = Math.max(0, pendingTasksRef.current - 1);
            if (mountedRef.current) {
              setQueuedTaskCount(pendingTasksRef.current);
              setInFlightItemIds((prev) => {
                const next = new Set(prev);
                for (const id of itemIds) next.delete(id);
                return next;
              });
              if (pendingTasksRef.current === 0) {
                void loadQueue(true);
                void refreshQueueSummary(pageKey);
              }
            }
          }
        });
    },
    [addToast, fetchPages, loadQueue, pageKey, pageMeta, refreshQueueSummary],
  );

  const handleRequestDeletedRetry = useCallback(
    (items: QueueItem[]) => {
      const needsDeletionRecordClear = items.some((item) => {
        if (item.status !== ImportSeedStatus.DELETED) return false;
        const state = item.hash ? deletedStates.get(item.hash) : "purged";
        return state === "purged";
      });

      if (needsDeletionRecordClear && items.length > 1) {
        setPendingDeletedConfirmItems(items);
      } else {
        enqueueRetry(items, true);
      }
    },
    [deletedStates, enqueueRetry],
  );

  const copySourcesToClipboard = useCallback(
    async (items: QueueItem[], description: string) => {
      if (items.length === 0) return;
      const text = items.map((i) => i.importData).join("\n");
      try {
        await navigator.clipboard.writeText(text);
        addToast(`Copied ${items.length} ${description} to clipboard.`, "info");
      } catch {
        addToast("Failed to copy to clipboard.", "error");
      }
    },
    [addToast],
  );

  const copyNotesToClipboard = useCallback(
    async (items: QueueItem[]) => {
      const notes = items.map((i) => i.note).filter(Boolean);
      if (notes.length === 0) {
        addToast("Selected items have no notes to copy.", "info");
        return;
      }
      try {
        await navigator.clipboard.writeText(notes.join("\n\n"));
        addToast(`Copied ${notes.length} note(s) to clipboard.`, "info");
      } catch {
        addToast("Failed to copy notes to clipboard.", "error");
      }
    },
    [addToast],
  );

  const openUrlsExternally = useCallback((urls: string[]) => {
    for (const url of urls) {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  }, []);

  const handleOpenUrls = useCallback(
    (items: QueueItem[]) => {
      const urls = items.filter((i) => i.isHttpUrl).map((i) => i.importData);
      if (urls.length === 0) return;
      if (urls.length > 10) {
        setPendingOpenManyUrls(urls);
      } else {
        openUrlsExternally(urls);
      }
    },
    [openUrlsExternally],
  );

  const openHashesInVirtualTab = useCallback(
    async (hashes: string[], tabTitle: string) => {
      const uniqueHashes = [...new Set(hashes.filter(Boolean))];
      if (uniqueHashes.length === 0) {
        addToast("No imported files found for those items.", "info");
        return;
      }
      try {
        const response = await client.getFileIdsByHashes(uniqueHashes);
        const fileIds = response.metadata.map((m) => m.file_id).filter(Boolean);
        if (fileIds.length === 0) {
          addToast("No local files matched those hashes.", "info");
          return;
        }
        const vKey = `queue-${pageKey}-${tabTitle.toLowerCase().replace(/\W+/g, "-")}`;
        if (virtualPages[vKey]) {
          await updateVirtualPage(vKey, { name: tabTitle, fileIds });
        } else {
          addVirtualPage(vKey, { name: tabTitle, fileIds });
        }
        await setPage(vKey, "virtual");
        onClose();
      } catch (err) {
        addToast(`Failed to open files in tab: ${err}`, "error");
      }
    },
    [
      addToast,
      addVirtualPage,
      onClose,
      pageKey,
      setPage,
      updateVirtualPage,
      virtualPages,
    ],
  );

  const handleSearchUrlsInTab = useCallback(
    async (items: QueueItem[]) => {
      const urls = items.filter((i) => i.isHttpUrl).map((i) => i.importData);
      if (urls.length === 0) return;
      const hashes = new Set<string>();
      for (const item of items) {
        if (item.hash) hashes.add(item.hash);
      }
      for (const url of urls) {
        try {
          const res = await client.getUrlFiles(url);
          for (const entry of res.url_file_statuses) {
            if (entry.hash) hashes.add(entry.hash);
          }
        } catch {
          // Ignore individual lookup errors
        }
      }
      await openHashesInVirtualTab([...hashes], `url search (${urls.length})`);
    },
    [openHashesInVirtualTab],
  );

  const toggleItemSelection = useCallback(
    (
      itemIndex: number,
      item: QueueItem,
      options: { shiftKey?: boolean; additive?: boolean } = {},
    ) => {
      setSelectedItemIds((prev) => {
        const next = options.additive ? new Set(prev) : new Set(prev);
        const isCurrentlySelected = prev.has(item.id);
        const shouldSelect = !isCurrentlySelected;

        if (options.shiftKey && lastClickedIndexRef.current !== null) {
          const start = Math.min(lastClickedIndexRef.current, itemIndex);
          const end = Math.max(lastClickedIndexRef.current, itemIndex);
          for (let i = start; i <= end; i++) {
            const candidate = filteredItems[i];
            if (candidate) {
              if (shouldSelect) next.add(candidate.id);
              else next.delete(candidate.id);
            }
          }
        } else {
          if (shouldSelect) next.add(item.id);
          else next.delete(item.id);
        }

        lastClickedIndexRef.current = itemIndex;
        return next;
      });
    },
    [filteredItems],
  );

  const handleRowClick = useCallback(
    (itemIndex: number, item: QueueItem, e: React.MouseEvent) => {
      if (isInteractiveTarget(e.target)) {
        return;
      }
      if (e.shiftKey) {
        toggleItemSelection(itemIndex, item, { shiftKey: true });
      } else if (e.ctrlKey || e.metaKey) {
        toggleItemSelection(itemIndex, item, { additive: true });
      } else {
        setSelectedItemIds((prev) => {
          if (prev.size === 1 && prev.has(item.id)) {
            return new Set();
          }
          return new Set([item.id]);
        });
        lastClickedIndexRef.current = itemIndex;
      }
    },
    [toggleItemSelection],
  );

  const handleRowContextMenu = useCallback(
    (itemIndex: number, item: QueueItem, e: React.MouseEvent) => {
      e.preventDefault();
      let contextItems = selectedItems;
      if (!selectedItemIds.has(item.id)) {
        setSelectedItemIds(new Set([item.id]));
        lastClickedIndexRef.current = itemIndex;
        contextItems = [item];
      }
      const x = Math.min(e.clientX, window.innerWidth - 240);
      const y = Math.min(e.clientY, window.innerHeight - 280);
      setRowContextMenu({
        x: Math.max(8, x),
        y: Math.max(8, y),
        items: contextItems,
      });
    },
    [selectedItemIds, selectedItems],
  );

  const toggleExpandedNote = useCallback((id: string) => {
    setExpandedNoteIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const copySingleNoteToClipboard = useCallback(
    async (text: string) => {
      try {
        await navigator.clipboard.writeText(text);
        addToast("Copied full error note to clipboard.", "info");
      } catch {
        addToast("Failed to copy note to clipboard.", "error");
      }
    },
    [addToast],
  );

  const handleScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 300) {
      setVisibleLimit((prev) => prev + VISIBLE_BATCH_STEP);
    }
  }, []);

  useShortcut(
    useMemo(
      () => ({
        Escape: () => {
          if (rowContextMenu) {
            setRowContextMenu(null);
          } else if (showQueueMenu) {
            setShowQueueMenu(false);
          } else if (pendingOpenManyUrls) {
            setPendingOpenManyUrls(null);
          } else if (pendingDeletedConfirmItems) {
            setPendingDeletedConfirmItems(null);
          } else if (selectedItemIds.size > 0) {
            setSelectedItemIds(new Set());
          } else {
            onClose();
          }
        },
        Delete: () => {
          if (
            document.activeElement instanceof HTMLInputElement ||
            document.activeElement instanceof HTMLTextAreaElement
          ) {
            return;
          }
          if (selectedItems.length > 0) {
            handleRemoveItemsFromList(selectedItems);
          }
        },
        "Control+a": (e: KeyboardEvent) => {
          if (
            document.activeElement instanceof HTMLInputElement ||
            document.activeElement instanceof HTMLTextAreaElement ||
            activeTab === "gallery_log"
          ) {
            return;
          }
          e.preventDefault();
          setSelectedItemIds(new Set(filteredItems.map((i) => i.id)));
        },
      }),
      [
        activeTab,
        filteredItems,
        handleRemoveItemsFromList,
        onClose,
        pendingDeletedConfirmItems,
        pendingOpenManyUrls,
        rowContextMenu,
        selectedItemIds.size,
        selectedItems,
        showQueueMenu,
      ],
    ),
  );

  const renderItemBadge = (item: QueueItem) => {
    const isRowInFlight = inFlightItemIds.has(item.id);

    if (item.status === ImportSeedStatus.DELETED) {
      const state = item.hash ? deletedStates.get(item.hash) : undefined;
      if (state === "restored") {
        return (
          <span className="download-queue-badge download-queue-badge-imported">
            Restored
          </span>
        );
      }
      if (
        isRowInFlight ||
        (retriedUrls.has(item.importData) && isSyncingBackground)
      ) {
        return (
          <span className="download-queue-badge download-queue-badge-pending">
            Retrying...
          </span>
        );
      }
      if (state === "in_trash") {
        return (
          <span className="download-queue-badge download-queue-badge-deleted">
            In Trash
          </span>
        );
      }
      return (
        <span className="download-queue-badge download-queue-badge-deleted">
          Deleted
        </span>
      );
    }

    if (
      (isRowInFlight ||
        (retriedUrls.has(item.importData) && isSyncingBackground)) &&
      (item.category === "error" ||
        item.category === "ignored" ||
        item.category === "skipped")
    ) {
      return (
        <span className="download-queue-badge download-queue-badge-pending">
          Retrying...
        </span>
      );
    }

    if (item.status === ImportSeedStatus.VETOED && item.ignoredKind) {
      const suffix =
        item.ignoredKind !== "other" ? ` (${item.ignoredKind})` : "";
      return (
        <span className="download-queue-badge download-queue-badge-ignored">
          Ignored{suffix}
        </span>
      );
    }

    return (
      <span
        className={`download-queue-badge download-queue-badge-${item.category}`}
      >
        {getImportSeedStatusLabel(item.status)}
      </span>
    );
  };

  const renderNoteBlock = (id: string, rawNote: string, category: string) => {
    if (!rawNote) return null;
    if (
      (category === "deleted" &&
        rawNote.trim().toLowerCase() === "previously deleted") ||
      (category === "ignored" && /^(?:403|404)$/.test(rawNote.trim()))
    ) {
      return null;
    }

    const { summary, hasDetails } = summarizeQueueNote(rawNote);
    const isExpanded = expandedNoteIds.has(id);

    return (
      <>
        <span className="download-queue-note">{summary}</span>
        {hasDetails && (
          <span className="download-queue-note-tools">
            <button
              type="button"
              onClick={() => toggleExpandedNote(id)}
              className="download-queue-note-toggle"
            >
              {isExpanded ? "Hide details" : "Details"}
            </button>
            {isExpanded && (
              <button
                type="button"
                onClick={() => void copySingleNoteToClipboard(rawNote)}
                className="download-queue-note-toggle"
                title="Copy full error"
              >
                <ClipboardDocumentIcon className="download-queue-copy-icon" />
                Copy
              </button>
            )}
          </span>
        )}
        {hasDetails && isExpanded && (
          <pre className="download-queue-note-details">{rawNote}</pre>
        )}
      </>
    );
  };

  const summary = queueData?.summary ?? null;
  const showSourceFilter = (queueData?.sources.length ?? 0) > 1;
  const visibleItems = filteredItems.slice(0, visibleLimit);
  const visibleLogs = filteredGalleryLogs.slice(0, visibleLimit);
  const allFilteredSelected =
    filteredItems.length > 0 &&
    filteredItems.every((item) => selectedItemIds.has(item.id));

  const selectedHasDeleted = selectedRetryableItems.some(
    (item) => item.status === ImportSeedStatus.DELETED,
  );
  const selectedHashes = useMemo(
    () =>
      selectedItems
        .map((item) => item.hash)
        .filter((h): h is string => Boolean(h)),
    [selectedItems],
  );

  return (
    <FocusTrap focusTrapOptions={{ allowOutsideClick: true }}>
      <div className="download-queue-modal-container">
        <div className="download-queue-modal-wrapper modal-shell modal-full">
          <div className="download-queue-modal-backdrop" onClick={onClose} />

          <div
            className="download-queue-modal-content modal-panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="download-queue-modal-title"
          >
            {/* Header */}
            <div className="download-queue-modal-header modal-panel-head">
              <div className="download-queue-modal-title-group">
                <h2
                  id="download-queue-modal-title"
                  className="download-queue-modal-title"
                >
                  Download Queue
                  {pageMeta?.name ? ` — ${pageMeta.name}` : ""}
                </h2>
                {pageMeta && (
                  <span className="download-queue-modal-subtitle">
                    {getImporterPageTypeLabel(pageMeta.pageType)}
                    {summary
                      ? ` · ${summary.totalProcessed} / ${summary.totalToProcess} processed`
                      : ""}
                    {hiddenCount > 0 ? ` · ${hiddenCount} removed` : ""}
                    {summary?.isPaused ? " · Paused" : ""}
                  </span>
                )}
              </div>

              <div className="download-queue-modal-header-actions">
                <div
                  className="download-queue-menu-wrapper"
                  ref={queueMenuWrapperRef}
                >
                  <button
                    type="button"
                    onClick={() => setShowQueueMenu((v) => !v)}
                    className="download-queue-menu-trigger"
                    aria-haspopup="menu"
                    aria-expanded={showQueueMenu}
                  >
                    <span>Queue Actions</span>
                    <ChevronDownIcon className="download-queue-chevron" />
                  </button>

                  {showQueueMenu && (
                    <div className="download-queue-dropdown" role="menu">
                      {/* Retry group */}
                      <div className="download-queue-dropdown-section">
                        Retry
                      </div>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={queueBreakdown.errorItems.length === 0}
                        onClick={() => {
                          setShowQueueMenu(false);
                          enqueueRetry(queueBreakdown.errorItems, false);
                        }}
                        className="download-queue-dropdown-item"
                      >
                        Retry {queueBreakdown.errorItems.length} failures
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={queueBreakdown.allIgnoredItems.length === 0}
                        onClick={() => {
                          setShowQueueMenu(false);
                          enqueueRetry(queueBreakdown.allIgnoredItems, false);
                        }}
                        className="download-queue-dropdown-item"
                      >
                        Retry all ignored (
                        {queueBreakdown.allIgnoredItems.length})
                      </button>
                      {queueBreakdown.ignored403Items.length > 0 && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setShowQueueMenu(false);
                            enqueueRetry(queueBreakdown.ignored403Items, false);
                          }}
                          className="download-queue-dropdown-item download-queue-dropdown-item-indent"
                        >
                          Retry 403s ({queueBreakdown.ignored403Items.length})
                        </button>
                      )}
                      {queueBreakdown.ignored404Items.length > 0 && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setShowQueueMenu(false);
                            enqueueRetry(queueBreakdown.ignored404Items, false);
                          }}
                          className="download-queue-dropdown-item download-queue-dropdown-item-indent"
                        >
                          Retry 404s ({queueBreakdown.ignored404Items.length})
                        </button>
                      )}
                      {queueBreakdown.ignoredBlacklistedItems.length > 0 && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setShowQueueMenu(false);
                            enqueueRetry(
                              queueBreakdown.ignoredBlacklistedItems,
                              false,
                            );
                          }}
                          className="download-queue-dropdown-item download-queue-dropdown-item-indent"
                        >
                          Retry blacklisted (
                          {queueBreakdown.ignoredBlacklistedItems.length})
                        </button>
                      )}
                      <button
                        type="button"
                        role="menuitem"
                        disabled={
                          queueBreakdown.unresolvedDeletedItems.length === 0
                        }
                        onClick={() => {
                          setShowQueueMenu(false);
                          handleRequestDeletedRetry(
                            queueBreakdown.unresolvedDeletedItems,
                          );
                        }}
                        className="download-queue-dropdown-item"
                      >
                        Clear deletion records &amp; retry (
                        {queueBreakdown.unresolvedDeletedItems.length})
                      </button>

                      <div className="download-queue-dropdown-divider" />

                      {/* Remove by status group (Hydrus's ClearFileSeeds menu) */}
                      <div className="download-queue-dropdown-section">
                        Remove from List
                      </div>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={queueBreakdown.successfulItems.length === 0}
                        onClick={() => {
                          setShowQueueMenu(false);
                          handleRemoveItemsFromList(
                            queueBreakdown.successfulItems,
                            `Removed ${queueBreakdown.successfulItems.length} 'successful' item(s) from list.`,
                          );
                        }}
                        className="download-queue-dropdown-item"
                      >
                        Remove &apos;successful&apos; (
                        {queueBreakdown.successfulItems.length})
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={queueBreakdown.alreadyInDbItems.length === 0}
                        onClick={() => {
                          setShowQueueMenu(false);
                          handleRemoveItemsFromList(
                            queueBreakdown.alreadyInDbItems,
                            `Removed ${queueBreakdown.alreadyInDbItems.length} 'already in db' item(s) from list.`,
                          );
                        }}
                        className="download-queue-dropdown-item"
                      >
                        Remove &apos;already in db&apos; (
                        {queueBreakdown.alreadyInDbItems.length})
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={queueBreakdown.errorItems.length === 0}
                        onClick={() => {
                          setShowQueueMenu(false);
                          handleRemoveItemsFromList(
                            queueBreakdown.errorItems,
                            `Removed ${queueBreakdown.errorItems.length} 'failed' item(s) from list.`,
                          );
                        }}
                        className="download-queue-dropdown-item"
                      >
                        Remove &apos;failed&apos; (
                        {queueBreakdown.errorItems.length})
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={queueBreakdown.allIgnoredItems.length === 0}
                        onClick={() => {
                          setShowQueueMenu(false);
                          handleRemoveItemsFromList(
                            queueBreakdown.allIgnoredItems,
                            `Removed ${queueBreakdown.allIgnoredItems.length} 'ignored' item(s) from list.`,
                          );
                        }}
                        className="download-queue-dropdown-item"
                      >
                        Remove &apos;ignored&apos; (
                        {queueBreakdown.allIgnoredItems.length})
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={queueBreakdown.allDeletedItems.length === 0}
                        onClick={() => {
                          setShowQueueMenu(false);
                          handleRemoveItemsFromList(
                            queueBreakdown.allDeletedItems,
                            `Removed ${queueBreakdown.allDeletedItems.length} 'previously deleted' item(s) from list.`,
                          );
                        }}
                        className="download-queue-dropdown-item"
                      >
                        Remove &apos;previously deleted&apos; (
                        {queueBreakdown.allDeletedItems.length})
                      </button>
                      {queueBreakdown.skippedItems.length > 0 && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setShowQueueMenu(false);
                            handleRemoveItemsFromList(
                              queueBreakdown.skippedItems,
                              `Removed ${queueBreakdown.skippedItems.length} 'skipped' item(s) from list.`,
                            );
                          }}
                          className="download-queue-dropdown-item"
                        >
                          Remove &apos;skipped&apos; (
                          {queueBreakdown.skippedItems.length})
                        </button>
                      )}
                      {tabCounts.pending > 0 &&
                        queueBreakdown.nonPendingItems.length > 0 && (
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setShowQueueMenu(false);
                              handleRemoveItemsFromList(
                                queueBreakdown.nonPendingItems,
                                `Removed ${queueBreakdown.nonPendingItems.length} finished item(s) from list.`,
                              );
                            }}
                            className="download-queue-dropdown-item"
                          >
                            Remove everything except &apos;queued&apos; (
                            {queueBreakdown.nonPendingItems.length})
                          </button>
                        )}
                      <button
                        type="button"
                        role="menuitem"
                        disabled={sourceFilteredItems.length === 0}
                        onClick={() => {
                          setShowQueueMenu(false);
                          handleRemoveItemsFromList(
                            sourceFilteredItems,
                            `Removed all ${sourceFilteredItems.length} item(s) from list.`,
                          );
                        }}
                        className="download-queue-dropdown-item"
                      >
                        Remove everything ({sourceFilteredItems.length})
                      </button>
                      {hiddenCount > 0 && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setShowQueueMenu(false);
                            handleRestoreDismissed();
                          }}
                          className="download-queue-dropdown-item download-queue-dropdown-item-accent"
                        >
                          Restore {hiddenCount} removed item(s)
                        </button>
                      )}

                      <div className="download-queue-dropdown-divider" />

                      {/* Files & Export group */}
                      <div className="download-queue-dropdown-section">
                        Files &amp; Sources
                      </div>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={queueBreakdown.newImportedItems.length === 0}
                        onClick={() => {
                          setShowQueueMenu(false);
                          void openHashesInVirtualTab(
                            queueBreakdown.newImportedItems
                              .map((i) => i.hash)
                              .filter((h): h is string => Boolean(h)),
                            `${pageMeta?.name ?? "Queue"} (new)`,
                          );
                        }}
                        className="download-queue-dropdown-item"
                      >
                        Show new files in tab (
                        {queueBreakdown.newImportedItems.length})
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={queueBreakdown.successfulItems.length === 0}
                        onClick={() => {
                          setShowQueueMenu(false);
                          void openHashesInVirtualTab(
                            queueBreakdown.successfulItems
                              .map((i) => i.hash)
                              .filter((h): h is string => Boolean(h)),
                            `${pageMeta?.name ?? "Queue"} (all)`,
                          );
                        }}
                        className="download-queue-dropdown-item"
                      >
                        Show all imported files in tab (
                        {queueBreakdown.successfulItems.length})
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={filteredItems.length === 0}
                        onClick={() => {
                          setShowQueueMenu(false);
                          void copySourcesToClipboard(
                            filteredItems,
                            "visible URL(s)",
                          );
                        }}
                        className="download-queue-dropdown-item"
                      >
                        Copy visible URLs ({filteredItems.length})
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={sourceFilteredItems.length === 0}
                        onClick={() => {
                          setShowQueueMenu(false);
                          void copySourcesToClipboard(
                            sourceFilteredItems,
                            "queue URL(s)",
                          );
                        }}
                        className="download-queue-dropdown-item"
                      >
                        Export all sources to clipboard (
                        {sourceFilteredItems.length})
                      </button>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setReverseOrder((v) => !v)}
                  className={`download-queue-icon-button ${
                    reverseOrder ? "download-queue-icon-button-active" : ""
                  }`}
                  title={
                    reverseOrder
                      ? "Reversed order (newest first) — click for queue order"
                      : "Queue order — click to reverse"
                  }
                  aria-label="Reverse display order"
                >
                  <ArrowsUpDownIcon className="download-queue-icon" />
                </button>
                <button
                  type="button"
                  onClick={() => void loadQueue(true)}
                  disabled={isLoading || isRefreshing}
                  className="download-queue-icon-button"
                  title="Refresh queue"
                  aria-label="Refresh queue"
                >
                  <ArrowPathIcon
                    className={`download-queue-icon ${isRefreshing ? "download-queue-icon-spin" : ""}`}
                  />
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="download-queue-close-button modal-close"
                  aria-label="Close"
                >
                  <XMarkIcon className="download-queue-close-icon" />
                </button>
              </div>
            </div>

            {/* Separate status tabs (Failed and Ignored strictly separated) */}
            <div className="download-queue-tabs modal-panel-tabs">
              <div className="download-queue-tabs-list" role="tablist">
                {(
                  [
                    ["all", `All (${tabCounts.all})`],
                    ["pending", `Queued (${tabCounts.pending})`],
                    ["failed", `Failed (${tabCounts.failed})`],
                    ["ignored", `Ignored (${tabCounts.ignored})`],
                    ["deleted", `Deleted (${tabCounts.deleted})`],
                    ...(tabCounts.skipped > 0 || activeTab === "skipped"
                      ? [["skipped", `Skipped (${tabCounts.skipped})`] as const]
                      : []),
                    ["imported", `Imported (${tabCounts.imported})`],
                    ...(tabCounts.galleryLog > 0 || activeTab === "gallery_log"
                      ? [
                          [
                            "gallery_log",
                            `Gallery Log (${tabCounts.galleryLog})`,
                          ] as const,
                        ]
                      : []),
                  ] as const
                ).map(([tabId, label]) => (
                  <button
                    key={tabId}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === tabId}
                    onClick={() => setActiveTab(tabId)}
                    className={`download-queue-tab ${
                      activeTab === tabId
                        ? "download-queue-tab-active"
                        : "download-queue-tab-inactive"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Body */}
            <div className="download-queue-body modal-panel-content">
              {/* Filter & selection bar */}
              <div className="download-queue-controls">
                {activeTab !== "gallery_log" && filteredItems.length > 0 && (
                  <label className="download-queue-select-all">
                    <input
                      type="checkbox"
                      checked={allFilteredSelected}
                      onChange={() => {
                        setSelectedItemIds((prev) => {
                          const next = new Set(prev);
                          if (allFilteredSelected) {
                            for (const item of filteredItems) {
                              next.delete(item.id);
                            }
                          } else {
                            for (const item of filteredItems) {
                              next.add(item.id);
                            }
                          }
                          return next;
                        });
                      }}
                    />
                    <span>
                      {selectedItems.length > 0
                        ? `${selectedItems.length} selected`
                        : "Select all"}
                    </span>
                  </label>
                )}

                <div className="download-queue-search-box">
                  <MagnifyingGlassIcon className="download-queue-search-icon" />
                  <input
                    type="text"
                    value={filterQuery}
                    onChange={(e) => setFilterQuery(e.target.value)}
                    placeholder="Filter URLs or status notes..."
                    className="download-queue-search-input"
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                  />
                  {filterQuery && (
                    <button
                      type="button"
                      onClick={() => setFilterQuery("")}
                      className="download-queue-search-clear"
                      aria-label="Clear filter"
                    >
                      <XMarkIcon className="h-4 w-4" />
                    </button>
                  )}
                </div>

                {showSourceFilter && (
                  <select
                    value={selectedSourceKey}
                    onChange={(e) => setSelectedSourceKey(e.target.value)}
                    className="download-queue-source-select"
                    aria-label="Filter by source"
                  >
                    <option value="all">
                      All sources ({queueData?.sources.length ?? 0})
                    </option>
                    {queueData?.sources.map((src) => (
                      <option key={src.key} value={src.key}>
                        {src.label} ({src.totalProcessed}/{src.totalToProcess}
                        {src.isPaused || src.checkingPaused ? ", paused" : ""})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {summary?.isPaused && (
                <div className="download-queue-banner download-queue-banner-warning">
                  <PauseCircleIcon className="download-queue-banner-icon" />
                  <span>
                    This downloader is currently paused in Hydrus. Retried URLs
                    will stay queued until unpaused or run via a retry tab.
                  </span>
                </div>
              )}

              {/* Scrollable queue list */}
              <div
                className="download-queue-list modal-panel-scroll"
                onScroll={handleScroll}
              >
                {isLoading ? (
                  <div className="download-queue-state">
                    <div className="download-queue-spinner" />
                    <span>Loading download queue...</span>
                  </div>
                ) : loadError ? (
                  <div className="download-queue-state download-queue-state-error">
                    <ExclamationTriangleIcon className="download-queue-state-icon" />
                    <span>{loadError}</span>
                    <PushButton
                      onClick={() => void loadQueue(false)}
                      variant="secondary"
                    >
                      Try Again
                    </PushButton>
                  </div>
                ) : !summary ? (
                  <div className="download-queue-state">
                    <span>This page does not have a Hydrus import queue.</span>
                  </div>
                ) : activeTab === "gallery_log" ? (
                  visibleLogs.length === 0 ? (
                    <div className="download-queue-state">
                      <span>No matching gallery log entries.</span>
                    </div>
                  ) : (
                    <div className="download-queue-rows">
                      {visibleLogs.map((log) => (
                        <div key={log.id} className="download-queue-row">
                          <div className="download-queue-row-main">
                            <div className="download-queue-row-top">
                              <span
                                className={`download-queue-badge download-queue-badge-${log.category}`}
                              >
                                {getImportSeedStatusLabel(log.status)}
                              </span>
                              <a
                                href={log.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="download-queue-url"
                              >
                                {log.url}
                                <ArrowTopRightOnSquareIcon className="download-queue-external-icon" />
                              </a>
                            </div>
                            {(log.note || showSourceFilter || log.modified) && (
                              <div className="download-queue-row-meta">
                                {showSourceFilter && (
                                  <span className="download-queue-source-tag">
                                    {log.sourceLabel}
                                  </span>
                                )}
                                {log.modified ? (
                                  <span className="download-queue-time">
                                    {formatRelativeTimestamp(log.modified)}
                                  </span>
                                ) : null}
                                {renderNoteBlock(
                                  log.id,
                                  log.note,
                                  log.category,
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )
                ) : visibleItems.length === 0 ? (
                  <div className="download-queue-state">
                    <span>
                      {sourceFilteredItems.length === 0
                        ? hiddenCount > 0
                          ? `All ${hiddenCount} item(s) in this queue were removed from view.`
                          : "Queue is empty."
                        : "No queue items match this filter."}
                    </span>
                    {sourceFilteredItems.length === 0 && hiddenCount > 0 && (
                      <PushButton
                        variant="secondary"
                        onClick={handleRestoreDismissed}
                      >
                        Restore {hiddenCount} removed item(s)
                      </PushButton>
                    )}
                  </div>
                ) : (
                  <div className="download-queue-rows">
                    {visibleItems.map((item, visibleIdx) => {
                      const deletedState = item.hash
                        ? deletedStates.get(item.hash)
                        : "purged";
                      const isRowBusy = inFlightItemIds.has(item.id);
                      const isAlreadyQueuedInBg =
                        retriedUrls.has(item.importData) && isSyncingBackground;
                      const canRetryStandard =
                        item.isHttpUrl &&
                        (item.category === "error" ||
                          item.category === "ignored" ||
                          item.category === "skipped");
                      const canRestoreDeleted =
                        item.isHttpUrl &&
                        item.status === ImportSeedStatus.DELETED &&
                        deletedState !== "restored";
                      const isSelected = selectedItemIds.has(item.id);

                      return (
                        <div
                          key={item.id}
                          onClick={(e) => handleRowClick(visibleIdx, item, e)}
                          onContextMenu={(e) =>
                            handleRowContextMenu(visibleIdx, item, e)
                          }
                          className={`download-queue-row download-queue-row-${item.category} ${
                            isSelected ? "download-queue-row-selected" : ""
                          }`}
                        >
                          <div className="download-queue-row-check">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={(e) => {
                                const shiftKey =
                                  e.nativeEvent instanceof MouseEvent &&
                                  e.nativeEvent.shiftKey;
                                toggleItemSelection(visibleIdx, item, {
                                  shiftKey,
                                  additive: true,
                                });
                              }}
                              aria-label={`Select ${item.importData}`}
                            />
                          </div>

                          <div className="download-queue-row-main">
                            <div className="download-queue-row-top">
                              {renderItemBadge(item)}
                              {item.isHttpUrl ? (
                                <a
                                  href={item.importData}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="download-queue-url"
                                >
                                  {item.importData}
                                  <ArrowTopRightOnSquareIcon className="download-queue-external-icon" />
                                </a>
                              ) : (
                                <span className="download-queue-path">
                                  {item.importData}
                                </span>
                              )}
                            </div>

                            {(item.note ||
                              showSourceFilter ||
                              item.modified ||
                              item.created) && (
                              <div className="download-queue-row-meta">
                                {showSourceFilter && (
                                  <span className="download-queue-source-tag">
                                    {item.sourceLabel}
                                  </span>
                                )}
                                {(item.modified ?? item.created) ? (
                                  <span className="download-queue-time">
                                    {formatRelativeTimestamp(
                                      item.modified ?? item.created,
                                    )}
                                  </span>
                                ) : null}
                                {renderNoteBlock(
                                  item.id,
                                  item.note,
                                  item.category,
                                )}
                              </div>
                            )}
                          </div>

                          <div className="download-queue-row-actions">
                            {canRetryStandard && (
                              <button
                                type="button"
                                disabled={isRowBusy || isAlreadyQueuedInBg}
                                onClick={() => enqueueRetry([item], false)}
                                className="download-queue-action-btn"
                                title="Try again"
                              >
                                <ArrowPathIcon
                                  className={`download-queue-action-icon ${isRowBusy ? "download-queue-icon-spin" : ""}`}
                                />
                                <span>
                                  {isRowBusy
                                    ? "Queueing..."
                                    : isAlreadyQueuedInBg
                                      ? "Queued"
                                      : "Retry"}
                                </span>
                              </button>
                            )}

                            {canRestoreDeleted && (
                              <button
                                type="button"
                                disabled={isRowBusy || isAlreadyQueuedInBg}
                                onClick={() => enqueueRetry([item], true)}
                                className="download-queue-action-btn download-queue-action-btn-restore"
                                title={
                                  deletedState === "in_trash"
                                    ? "Undelete from Trash and add to this page"
                                    : "Clear file deletion record and re-download URL"
                                }
                              >
                                <ArrowUturnLeftIcon className="download-queue-action-icon" />
                                <span>
                                  {isRowBusy
                                    ? "Queueing..."
                                    : isAlreadyQueuedInBg
                                      ? "Queued"
                                      : deletedState === "in_trash"
                                        ? "Undelete"
                                        : "Clear & Retry"}
                                </span>
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => handleRemoveItemsFromList([item])}
                              className="download-queue-remove-btn"
                              title="Remove from list"
                              aria-label={`Remove ${item.importData} from list`}
                            >
                              <XMarkIcon className="download-queue-action-icon" />
                            </button>
                          </div>
                        </div>
                      );
                    })}

                    {filteredItems.length > visibleItems.length && (
                      <div className="download-queue-load-more">
                        <PushButton
                          variant="secondary"
                          onClick={() =>
                            setVisibleLimit((prev) => prev + VISIBLE_BATCH_STEP)
                          }
                        >
                          Show more ({visibleItems.length} of{" "}
                          {filteredItems.length})
                        </PushButton>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Footer */}
            <div className="download-queue-footer modal-panel-foot">
              <div className="download-queue-footer-status">
                {queuedTaskCount > 0 ? (
                  <span className="download-queue-syncing">
                    <span className="download-queue-spinner download-queue-spinner-sm" />
                    Queueing {queuedTaskCount} retry request
                    {queuedTaskCount !== 1 ? "s" : ""}...
                  </span>
                ) : isSyncingBackground ? (
                  <span className="download-queue-syncing">
                    <span className="download-queue-spinner download-queue-spinner-sm" />
                    Waiting for background retry imports ({activeSyncCount})...
                  </span>
                ) : selectedItems.length > 0 ? (
                  <span>{selectedItems.length} item(s) selected</span>
                ) : summary ? (
                  <span>{summary.statusText}</span>
                ) : null}
              </div>

              <div className="download-queue-footer-buttons">
                {selectedItems.length > 0 ? (
                  <>
                    {selectedRetryableItems.length > 0 && (
                      <PushButton
                        variant="primary"
                        onClick={() =>
                          enqueueRetry(
                            selectedRetryableItems,
                            selectedHasDeleted,
                          )
                        }
                      >
                        {selectedHasDeleted
                          ? `Clear & Retry (${selectedRetryableItems.length})`
                          : `Try Again (${selectedRetryableItems.length})`}
                      </PushButton>
                    )}

                    <PushButton
                      variant="danger"
                      onClick={() => handleRemoveItemsFromList(selectedItems)}
                    >
                      <span className="download-queue-btn-inline">
                        <TrashIcon className="download-queue-action-icon" />
                        Remove ({selectedItems.length})
                      </span>
                    </PushButton>

                    {selectedHashes.length > 0 && (
                      <PushButton
                        variant="secondary"
                        onClick={() =>
                          void openHashesInVirtualTab(
                            selectedHashes,
                            `Queue selection (${selectedHashes.length})`,
                          )
                        }
                      >
                        <span className="download-queue-btn-inline">
                          <WindowIcon className="download-queue-action-icon" />
                          Open in Tab
                        </span>
                      </PushButton>
                    )}

                    <PushButton
                      variant="secondary"
                      onClick={() =>
                        void copySourcesToClipboard(selectedItems, "URL(s)")
                      }
                    >
                      Copy URLs
                    </PushButton>

                    <PushButton
                      variant="secondary"
                      onClick={() => setSelectedItemIds(new Set())}
                    >
                      Deselect
                    </PushButton>
                  </>
                ) : (
                  <>
                    {activeTab !== "ignored" &&
                      activeTab !== "deleted" &&
                      queueBreakdown.errorItems.length > 0 && (
                        <PushButton
                          variant="primary"
                          onClick={() =>
                            enqueueRetry(queueBreakdown.errorItems, false)
                          }
                        >
                          Retry Failures ({queueBreakdown.errorItems.length})
                        </PushButton>
                      )}

                    {activeTab === "ignored" && (
                      <>
                        {queueBreakdown.ignored403Items.length +
                          queueBreakdown.ignored404Items.length >
                          0 && (
                          <PushButton
                            variant="primary"
                            onClick={() =>
                              enqueueRetry(
                                [
                                  ...queueBreakdown.ignored403Items,
                                  ...queueBreakdown.ignored404Items,
                                ],
                                false,
                              )
                            }
                          >
                            Retry 403/404s (
                            {queueBreakdown.ignored403Items.length +
                              queueBreakdown.ignored404Items.length}
                            )
                          </PushButton>
                        )}
                        {queueBreakdown.allIgnoredItems.length > 0 && (
                          <PushButton
                            variant="secondary"
                            onClick={() =>
                              enqueueRetry(
                                queueBreakdown.allIgnoredItems,
                                false,
                              )
                            }
                          >
                            Retry All Ignored (
                            {queueBreakdown.allIgnoredItems.length})
                          </PushButton>
                        )}
                      </>
                    )}

                    {activeTab === "deleted" &&
                      queueBreakdown.unresolvedDeletedItems.length > 0 && (
                        <PushButton
                          variant="primary"
                          onClick={() =>
                            handleRequestDeletedRetry(
                              queueBreakdown.unresolvedDeletedItems,
                            )
                          }
                        >
                          Restore All Deleted (
                          {queueBreakdown.unresolvedDeletedItems.length})
                        </PushButton>
                      )}
                  </>
                )}

                <PushButton variant="secondary" onClick={onClose}>
                  Close
                </PushButton>
              </div>
            </div>
          </div>
        </div>

        {/* Hydrus-style right-click row context menu */}
        {rowContextMenu && (
          <div
            className="download-queue-dropdown download-queue-context-menu"
            style={{ left: rowContextMenu.x, top: rowContextMenu.y }}
            role="menu"
          >
            <button
              type="button"
              role="menuitem"
              disabled={!rowContextMenu.items.some((i) => i.isHttpUrl)}
              onClick={() => {
                const items = rowContextMenu.items;
                setRowContextMenu(null);
                const hasDeleted = items.some(
                  (i) => i.status === ImportSeedStatus.DELETED,
                );
                enqueueRetry(items, hasDeleted);
              }}
              className="download-queue-dropdown-item"
            >
              {rowContextMenu.items.some(
                (i) => i.status === ImportSeedStatus.DELETED,
              )
                ? "Clear deletion record & try again"
                : "Try again"}
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const items = rowContextMenu.items;
                setRowContextMenu(null);
                handleRemoveItemsFromList(items);
              }}
              className="download-queue-dropdown-item download-queue-dropdown-item-danger"
            >
              Remove from list ({rowContextMenu.items.length})
            </button>

            <div className="download-queue-dropdown-divider" />

            <button
              type="button"
              role="menuitem"
              disabled={!rowContextMenu.items.some((i) => Boolean(i.hash))}
              onClick={() => {
                const hashes = rowContextMenu.items
                  .map((i) => i.hash)
                  .filter((h): h is string => Boolean(h));
                setRowContextMenu(null);
                void openHashesInVirtualTab(
                  hashes,
                  `Queue selection (${hashes.length})`,
                );
              }}
              className="download-queue-dropdown-item"
            >
              Open selected files in new tab
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={!rowContextMenu.items.some((i) => i.isHttpUrl)}
              onClick={() => {
                const items = rowContextMenu.items;
                setRowContextMenu(null);
                void handleSearchUrlsInTab(items);
              }}
              className="download-queue-dropdown-item"
            >
              Search for URLs in Hydrui
            </button>

            <div className="download-queue-dropdown-divider" />

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const items = rowContextMenu.items;
                setRowContextMenu(null);
                void copySourcesToClipboard(items, "URL(s)");
              }}
              className="download-queue-dropdown-item"
            >
              Copy URLs ({rowContextMenu.items.length})
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={!rowContextMenu.items.some((i) => Boolean(i.note))}
              onClick={() => {
                const items = rowContextMenu.items;
                setRowContextMenu(null);
                void copyNotesToClipboard(items);
              }}
              className="download-queue-dropdown-item"
            >
              Copy notes
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={!rowContextMenu.items.some((i) => i.isHttpUrl)}
              onClick={() => {
                const items = rowContextMenu.items;
                setRowContextMenu(null);
                handleOpenUrls(items);
              }}
              className="download-queue-dropdown-item"
            >
              Open URLs in browser
            </button>
          </div>
        )}

        {pendingDeletedConfirmItems && (
          <ConfirmModal
            title="Restore Previously Deleted URLs"
            message={`Restore ${pendingDeletedConfirmItems.length} previously deleted item(s)? Files still in Trash will be undeleted, and purged files will have their deletion records cleared and be re-downloaded.`}
            confirmLabel="Clear & Retry"
            cancelLabel="Cancel"
            onConfirm={() => {
              const items = pendingDeletedConfirmItems;
              setPendingDeletedConfirmItems(null);
              enqueueRetry(items, true);
            }}
            onCancel={() => setPendingDeletedConfirmItems(null)}
          />
        )}

        {pendingOpenManyUrls && (
          <ConfirmModal
            title="Open Many URLs"
            message={`You have ${pendingOpenManyUrls.length} URLs selected — are you sure you want to open them all in new tabs?`}
            confirmLabel="Open All"
            cancelLabel="Cancel"
            onConfirm={() => {
              const urls = pendingOpenManyUrls;
              setPendingOpenManyUrls(null);
              openUrlsExternally(urls);
            }}
            onCancel={() => setPendingOpenManyUrls(null)}
          />
        )}
      </div>
    </FocusTrap>
  );
};

export default DownloadQueueModal;
