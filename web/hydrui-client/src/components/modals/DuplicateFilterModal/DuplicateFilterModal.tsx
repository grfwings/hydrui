import { XMarkIcon } from "@heroicons/react/24/solid";
import { FocusTrap } from "focus-trap-react";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { FileMetadata } from "@/api/types";
import { getFileTimeImported } from "@/components/widgets/FilePreview/fileMetadata";
import FileViewer from "@/components/widgets/FileViewer/FileViewer";
import { SearchBar } from "@/components/widgets/PageView/SearchBar";
import PushButton from "@/components/widgets/PushButton/PushButton";
import { ContentUpdateAction } from "@/constants/contentUpdates";
import {
  DUPLICATE_PAIR_SORT_TYPE_LABELS,
  DuplicatePairSortType,
  PIXEL_DUPLICATES_MODE_LABELS,
  POTENTIALS_SEARCH_TYPE_LABELS,
  PixelDuplicatesMode,
  PotentialsSearchType,
} from "@/constants/duplicates";
import { useShortcut } from "@/hooks/useShortcut";
import { client } from "@/store/apiStore";
import { useServices } from "@/store/servicesStore";
import { useToastActions } from "@/store/toastStore";
import {
  DEFAULT_DUPLICATE_SEARCH_OPTIONS,
  DuplicateDecision,
  DuplicateFilterAction,
  DuplicatePair,
  DuplicateSearchOptions,
  buildPotentialPairsParams,
  buildPotentialsSearchParams,
  buildRelationshipPayload,
  findNextActionablePairIndex,
  getBetterAction,
  getDecisionCounts,
  pairsFromApi,
} from "@/utils/duplicateFilter";
import { getSearchFileDomains } from "@/utils/fileDomains";
import {
  formatDuration,
  formatFileSize,
  formatTimestamp,
} from "@/utils/format";

import "./index.css";

interface DuplicateFilterModalProps {
  onClose: (didApply: boolean) => void;
}

type Stage = "prepare" | "filter" | "commit" | "done";

function isViewerInteractiveTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    Boolean(target.closest("button, a, input, select, textarea, video"))
  );
}

function getTagCount(file: FileMetadata): number {
  const tags = new Set<string>();
  for (const service of Object.values(file.tags ?? {})) {
    for (const tag of service.display_tags?.[ContentUpdateAction.ADD] ?? []) {
      tags.add(tag);
    }
  }
  return tags.size;
}

function FileSummary({
  file,
  services,
}: {
  file: FileMetadata;
  services: ReturnType<typeof useServices>;
}) {
  const dimensions =
    file.width && file.height ? `${file.width} × ${file.height}` : null;
  const imported = getFileTimeImported(file, services);
  const duration =
    file.duration && file.duration > 0
      ? formatDuration(Math.ceil(file.duration / 1000))
      : null;

  return (
    <div className="duplicate-filter-summary">
      <span>{formatFileSize(file.size)}</span>
      {dimensions && <span>{dimensions}</span>}
      {file.mime && <span>{file.mime}</span>}
      {duration && <span>{duration}</span>}
      {imported !== undefined && (
        <span title="Import time">Imported {formatTimestamp(imported)}</span>
      )}
      <span>{getTagCount(file)} tags</span>
    </div>
  );
}

const DuplicateFilterModal: React.FC<DuplicateFilterModalProps> = ({
  onClose,
}) => {
  const services = useServices();
  const { addToast } = useToastActions();
  const fileDomains = useMemo(() => getSearchFileDomains(services), [services]);

  const [options, setOptions] = useState<DuplicateSearchOptions>(() => ({
    ...DEFAULT_DUPLICATE_SEARCH_OPTIONS,
    searchTags1: [],
    searchTags2: [],
  }));
  const [count, setCount] = useState<number | null>(null);
  const [countLoading, setCountLoading] = useState(false);
  const [countError, setCountError] = useState<string | null>(null);
  const [countRefreshKey, setCountRefreshKey] = useState(0);

  const [stage, setStage] = useState<Stage>("prepare");
  const [pairs, setPairs] = useState<DuplicatePair[]>([]);
  const [currentIndex, setCurrentIndex] = useState<number | null>(null);
  const [decisions, setDecisions] = useState<DuplicateDecision[]>([]);
  const [deleteWorse, setDeleteWorse] = useState(true);
  const [metadata, setMetadata] = useState<{
    a?: FileMetadata | undefined;
    b?: FileMetadata | undefined;
  }>({});
  const [metadataLoading, setMetadataLoading] = useState(false);
  const [metadataError, setMetadataError] = useState<string | null>(null);
  const [activeSide, setActiveSide] = useState<"a" | "b">("a");
  const [pairLoading, setPairLoading] = useState(false);
  const [pairError, setPairError] = useState<string | null>(null);
  const [finishMode, setFinishMode] = useState(false);
  const [isApplying, setIsApplying] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [appliedTotal, setAppliedTotal] = useState(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const touchStartRef = useRef<{
    identifier: number;
    x: number;
    y: number;
  } | null>(null);
  const lastTouchTapTimeRef = useRef(0);
  const currentPair = currentIndex !== null ? pairs[currentIndex] : undefined;
  const decisionCounts = useMemo(
    () => getDecisionCounts(decisions),
    [decisions],
  );
  const searchParams = useMemo(
    () => buildPotentialsSearchParams(options),
    [options],
  );
  const pairReady =
    !metadataLoading && metadata.a !== undefined && metadata.b !== undefined;
  const activeFile = activeSide === "a" ? metadata.a : metadata.b;
  const activeTitle = activeSide === "a" ? "File One" : "File Two";
  const otherTitle = activeSide === "a" ? "File Two" : "File One";

  // Live count on the preparation screen.
  useEffect(() => {
    if (stage !== "prepare") {
      return;
    }
    const controller =
      typeof AbortController !== "undefined" ? new AbortController() : null;
    setCountLoading(true);
    setCountError(null);
    const timeout = window.setTimeout(async () => {
      try {
        const response = await client.getPotentialsCount(
          searchParams,
          controller?.signal,
        );
        if (controller?.signal.aborted) {
          return;
        }
        setCount(response.potential_duplicates_count);
      } catch (error) {
        if (controller?.signal.aborted) {
          return;
        }
        setCount(null);
        setCountError(error instanceof Error ? error.message : String(error));
      } finally {
        if (!controller?.signal.aborted) {
          setCountLoading(false);
        }
      }
    }, 300);

    return () => {
      window.clearTimeout(timeout);
      controller?.abort();
    };
  }, [stage, searchParams, countRefreshKey]);

  const loadNextBatch = useCallback(async () => {
    setPairLoading(true);
    setPairError(null);
    try {
      const response = await client.getPotentialPairs(
        buildPotentialPairsParams(options),
      );
      const nextPairs = pairsFromApi(response);
      setDecisions([]);
      if (nextPairs.length === 0) {
        setPairs([]);
        setCurrentIndex(null);
        setStage("done");
        return;
      }
      setPairs(nextPairs);
      setCurrentIndex(0);
      setStage("filter");
    } catch (error) {
      setPairError(error instanceof Error ? error.message : String(error));
      addToast(`Error loading potential duplicate pairs: ${error}`, "error");
      setStage("prepare");
    } finally {
      setPairLoading(false);
    }
  }, [addToast, options]);

  const startFiltering = useCallback(() => {
    if (countLoading || pairLoading || (count !== null && count === 0)) {
      return;
    }
    setFinishMode(false);
    setAppliedTotal(0);
    setApplyError(null);
    void loadNextBatch();
  }, [count, countLoading, loadNextBatch, pairLoading]);

  useEffect(() => {
    setActiveSide("a");
  }, [currentPair]);

  // Load metadata for the currently displayed pair.
  useEffect(() => {
    if (stage !== "filter" || !currentPair) {
      return;
    }
    const controller =
      typeof AbortController !== "undefined" ? new AbortController() : null;
    setMetadataLoading(true);
    setMetadataError(null);
    setMetadata({});
    client
      .getFileMetadataByHashes(
        [currentPair.hashA, currentPair.hashB],
        controller?.signal,
      )
      .then((response) => {
        if (controller?.signal.aborted) {
          return;
        }
        const byHash = new Map(
          response.metadata.map((file) => [file.hash, file]),
        );
        const fileA = byHash.get(currentPair.hashA);
        const fileB = byHash.get(currentPair.hashB);
        setMetadata({ a: fileA, b: fileB });
        const missing = [
          fileA ? null : "File One",
          fileB ? null : "File Two",
        ].filter((label): label is string => label !== null);
        if (missing.length > 0) {
          setMetadataError(
            `Could not load metadata for ${missing.join(", ")}.`,
          );
        }
      })
      .catch((error) => {
        if (controller?.signal.aborted) {
          return;
        }
        setMetadataError(
          error instanceof Error ? error.message : String(error),
        );
      })
      .finally(() => {
        if (!controller?.signal.aborted) {
          setMetadataLoading(false);
        }
      });

    return () => {
      controller?.abort();
    };
  }, [stage, currentPair]);

  const toggleActiveSide = useCallback(() => {
    if (metadata.a && metadata.b) {
      setActiveSide((current) => (current === "a" ? "b" : "a"));
    }
  }, [metadata.a, metadata.b]);

  const handleViewerClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (isViewerInteractiveTarget(event.target)) {
        return;
      }
      // Browsers that emit a synthetic click after a touch tap should not
      // toggle a second time. Mouse/trackpad clicks outside this window work.
      if (Date.now() - lastTouchTapTimeRef.current < 700) {
        return;
      }
      toggleActiveSide();
    },
    [toggleActiveSide],
  );

  const handleViewerTouchStart = useCallback(
    (event: React.TouchEvent<HTMLDivElement>) => {
      // Any multi-touch gesture (e.g. pinch) is not a tap.
      if (event.touches.length !== 1) {
        touchStartRef.current = null;
        return;
      }
      if (isViewerInteractiveTarget(event.target)) {
        touchStartRef.current = null;
        return;
      }
      const touch = event.touches[0];
      if (!touch) {
        touchStartRef.current = null;
        return;
      }
      touchStartRef.current = {
        identifier: touch.identifier,
        x: touch.clientX,
        y: touch.clientY,
      };
    },
    [],
  );

  const handleViewerTouchMove = useCallback(
    (event: React.TouchEvent<HTMLDivElement>) => {
      const touchStart = touchStartRef.current;
      if (!touchStart) {
        return;
      }
      if (event.touches.length !== 1) {
        touchStartRef.current = null;
        return;
      }
      const touch = event.touches[0];
      if (!touch) {
        touchStartRef.current = null;
        return;
      }
      const movedX = Math.abs(touch.clientX - touchStart.x);
      const movedY = Math.abs(touch.clientY - touchStart.y);
      if (movedX > 12 || movedY > 12) {
        touchStartRef.current = null;
      }
    },
    [],
  );

  const handleViewerTouchEnd = useCallback(
    (event: React.TouchEvent<HTMLDivElement>) => {
      const touchStart = touchStartRef.current;
      if (!touchStart) {
        return;
      }
      touchStartRef.current = null;
      if (event.touches.length > 0) {
        return;
      }
      const touch = event.changedTouches?.[0] ?? event.touches[0];
      if (touch) {
        const movedX = Math.abs(touch.clientX - touchStart.x);
        const movedY = Math.abs(touch.clientY - touchStart.y);
        if (movedX > 12 || movedY > 12) {
          return;
        }
      }
      lastTouchTapTimeRef.current = Date.now();
      toggleActiveSide();
    },
    [toggleActiveSide],
  );

  const handleViewerTouchCancel = useCallback(() => {
    touchStartRef.current = null;
  }, []);

  const recordDecision = useCallback(
    (action: DuplicateFilterAction) => {
      if (currentIndex === null || !currentPair || isApplying || !pairReady) {
        return;
      }
      const decision: DuplicateDecision = {
        pairIndex: currentIndex,
        pair: currentPair,
        action,
      };
      const nextDecisions = [
        ...decisions.filter((item) => item.pairIndex !== currentIndex),
        decision,
      ];
      const nextIndex = findNextActionablePairIndex(
        pairs,
        currentIndex + 1,
        nextDecisions,
      );
      setDecisions(nextDecisions);
      if (nextIndex === null) {
        setFinishMode(false);
        setApplyError(null);
        setStage("commit");
      } else {
        setCurrentIndex(nextIndex);
      }
    },
    [currentIndex, currentPair, decisions, isApplying, pairReady, pairs],
  );

  const handleBack = useCallback(() => {
    if (isApplying || decisions.length === 0) {
      return;
    }
    const lastDecision = decisions[decisions.length - 1];
    if (!lastDecision) {
      return;
    }
    setDecisions(decisions.slice(0, -1));
    setCurrentIndex(lastDecision.pairIndex);
    setFinishMode(false);
    setApplyError(null);
    setStage("filter");
  }, [decisions, isApplying]);

  const handleFinish = useCallback(() => {
    if (isApplying) {
      return;
    }
    if (decisions.length === 0) {
      onClose(appliedTotal > 0);
      return;
    }
    setFinishMode(true);
    setApplyError(null);
    setStage("commit");
  }, [appliedTotal, decisions.length, isApplying, onClose]);

  const handleApply = useCallback(
    async (finishAfter: boolean) => {
      if (isApplying) {
        return;
      }
      const payload = buildRelationshipPayload(decisions);
      if (payload.length === 0) {
        if (finishAfter) {
          onClose(appliedTotal > 0);
        }
        return;
      }

      setIsApplying(true);
      setApplyError(null);
      try {
        await client.setFileRelationships({ relationships: payload });
        const nextAppliedTotal = appliedTotal + payload.length;
        setAppliedTotal(nextAppliedTotal);

        if (finishAfter) {
          addToast(
            `Applied ${nextAppliedTotal} duplicate filter decision${nextAppliedTotal === 1 ? "" : "s"}.`,
            "success",
          );
          onClose(true);
          return;
        }

        addToast(
          `Applied ${payload.length} duplicate filter decision${payload.length === 1 ? "" : "s"}.`,
          "success",
        );
        setDecisions([]);
        setApplyError(null);
        await loadNextBatch();
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        setApplyError(message);
        addToast(`Error applying duplicate decisions: ${message}`, "error");
      } finally {
        setIsApplying(false);
      }
    },
    [addToast, appliedTotal, decisions, isApplying, loadNextBatch, onClose],
  );

  const handleDiscardAndClose = useCallback(() => {
    if (isApplying) {
      return;
    }
    onClose(appliedTotal > 0);
  }, [appliedTotal, isApplying, onClose]);

  const addSearchTag = useCallback(
    (key: "searchTags1" | "searchTags2") => (tag: string) => {
      setOptions((prev) => {
        if (prev[key].includes(tag)) {
          return prev;
        }
        return { ...prev, [key]: [...prev[key], tag] };
      });
    },
    [],
  );

  const removeSearchTag = useCallback(
    (key: "searchTags1" | "searchTags2") => (tag: string) => {
      setOptions((prev) => ({
        ...prev,
        [key]: prev[key].filter((item) => item !== tag),
      }));
    },
    [],
  );

  useShortcut(
    useMemo(() => {
      if (isApplying) {
        return {};
      }
      if (stage === "prepare") {
        return { Escape: () => onClose(appliedTotal > 0) };
      }
      if (stage === "filter") {
        return {
          Escape: handleFinish,
          Backspace: handleBack,
          "1": () => recordDecision(getBetterAction("a", deleteWorse)),
          "2": () => recordDecision(getBetterAction("b", deleteWorse)),
          ArrowLeft: () => setActiveSide("a"),
          ArrowRight: () => setActiveSide("b"),
          s: () => recordDecision("same-quality"),
          a: () => recordDecision("alternates"),
          n: () => recordDecision("not-related"),
          ArrowDown: () => recordDecision("skip"),
        };
      }
      if (stage === "commit") {
        return {
          Escape: () =>
            decisions.length > 0 ? handleBack() : handleDiscardAndClose(),
          Backspace: handleBack,
        };
      }
      return { Escape: () => onClose(appliedTotal > 0) };
    }, [
      appliedTotal,
      decisions.length,
      deleteWorse,
      handleBack,
      handleDiscardAndClose,
      handleFinish,
      isApplying,
      onClose,
      recordDecision,
      stage,
    ]),
  );

  return (
    <FocusTrap
      focusTrapOptions={{
        allowOutsideClick: true,
        escapeDeactivates: false,
        initialFocus: () => containerRef.current ?? document.body,
        fallbackFocus: () => containerRef.current ?? document.body,
      }}
    >
      <div
        ref={containerRef}
        className="duplicate-filter-container"
        role="dialog"
        aria-modal="true"
        aria-label="Duplicate filter"
        tabIndex={-1}
      >
        {stage === "prepare" && (
          <>
            <div className="duplicate-filter-header">
              <div className="duplicate-filter-title">Duplicate Filter</div>
              <button
                type="button"
                className="duplicate-filter-close"
                onClick={() => onClose(appliedTotal > 0)}
                aria-label="Close duplicate filter"
              >
                <XMarkIcon className="duplicate-filter-close-icon" />
              </button>
            </div>
            <div className="duplicate-filter-prepare-body">
              <div className="duplicate-filter-field">
                <label className="duplicate-filter-label" htmlFor="dupe-domain">
                  File domain
                </label>
                <select
                  id="dupe-domain"
                  className="duplicate-filter-select"
                  value={options.fileServiceKey ?? ""}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    setOptions((prev) => ({
                      ...prev,
                      fileServiceKey: value || null,
                    }));
                  }}
                >
                  <option value="">All local files</option>
                  {fileDomains.map((domain) => (
                    <option key={domain.serviceKey} value={domain.serviceKey}>
                      {domain.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="duplicate-filter-field">
                <label className="duplicate-filter-label" htmlFor="dupe-match">
                  Pair match
                </label>
                <select
                  id="dupe-match"
                  className="duplicate-filter-select"
                  value={options.potentialsSearchType}
                  onChange={(event) => {
                    const value = Number(
                      event.currentTarget.value,
                    ) as PotentialsSearchType;
                    setOptions((prev) => ({
                      ...prev,
                      potentialsSearchType: value,
                    }));
                  }}
                >
                  {Object.entries(POTENTIALS_SEARCH_TYPE_LABELS).map(
                    ([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ),
                  )}
                </select>
              </div>
              <div className="duplicate-filter-field duplicate-filter-search">
                <label className="duplicate-filter-label">
                  {options.potentialsSearchType ===
                  PotentialsSearchType.DIFFERENT_SEARCHES
                    ? "Search one"
                    : "Search filter"}
                </label>
                <SearchBar
                  searchTags={options.searchTags1}
                  addSearchTag={addSearchTag("searchTags1")}
                  removeSearchTag={removeSearchTag("searchTags1")}
                />
              </div>
              {options.potentialsSearchType ===
                PotentialsSearchType.DIFFERENT_SEARCHES && (
                <div className="duplicate-filter-field duplicate-filter-search">
                  <label className="duplicate-filter-label">Search two</label>
                  <SearchBar
                    searchTags={options.searchTags2}
                    addSearchTag={addSearchTag("searchTags2")}
                    removeSearchTag={removeSearchTag("searchTags2")}
                  />
                </div>
              )}
              <div className="duplicate-filter-options-grid">
                <div className="duplicate-filter-field">
                  <label
                    className="duplicate-filter-label"
                    htmlFor="dupe-pixel"
                  >
                    Pixel duplicates
                  </label>
                  <select
                    id="dupe-pixel"
                    className="duplicate-filter-select"
                    value={options.pixelDuplicates}
                    onChange={(event) => {
                      const value = Number(
                        event.currentTarget.value,
                      ) as PixelDuplicatesMode;
                      setOptions((prev) => ({
                        ...prev,
                        pixelDuplicates: value,
                      }));
                    }}
                  >
                    {Object.entries(PIXEL_DUPLICATES_MODE_LABELS).map(
                      ([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ),
                    )}
                  </select>
                </div>
                <div className="duplicate-filter-field">
                  <label className="duplicate-filter-label" htmlFor="dupe-dist">
                    Max search distance
                  </label>
                  <input
                    id="dupe-dist"
                    className="duplicate-filter-input"
                    type="number"
                    min={0}
                    max={32}
                    value={options.maxHammingDistance}
                    onChange={(event) => {
                      const value = Math.max(
                        0,
                        Math.min(32, Number(event.currentTarget.value) || 0),
                      );
                      setOptions((prev) => ({
                        ...prev,
                        maxHammingDistance: value,
                      }));
                    }}
                  />
                </div>
                <div className="duplicate-filter-field">
                  <label className="duplicate-filter-label" htmlFor="dupe-sort">
                    Pair order
                  </label>
                  <select
                    id="dupe-sort"
                    className="duplicate-filter-select"
                    value={options.sortType}
                    onChange={(event) => {
                      const value = Number(
                        event.currentTarget.value,
                      ) as DuplicatePairSortType;
                      setOptions((prev) => ({
                        ...prev,
                        sortType: value,
                      }));
                    }}
                  >
                    {Object.entries(DUPLICATE_PAIR_SORT_TYPE_LABELS).map(
                      ([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ),
                    )}
                  </select>
                </div>
                <div className="duplicate-filter-checks">
                  <label className="duplicate-filter-check">
                    <input
                      type="checkbox"
                      checked={options.sortAscending}
                      onChange={(event) => {
                        const checked = event.currentTarget.checked;
                        setOptions((prev) => ({
                          ...prev,
                          sortAscending: checked,
                        }));
                      }}
                    />
                    Ascending sort
                  </label>
                  <label className="duplicate-filter-check">
                    <input
                      type="checkbox"
                      checked={options.groupMode}
                      onChange={(event) => {
                        const checked = event.currentTarget.checked;
                        setOptions((prev) => ({
                          ...prev,
                          groupMode: checked,
                        }));
                      }}
                    />
                    Group mode
                  </label>
                </div>
              </div>
              <div className="duplicate-filter-count" role="status">
                {countLoading
                  ? "Counting potential duplicate pairs…"
                  : countError
                    ? `Could not count potential duplicate pairs: ${countError}`
                    : count === null
                      ? "Potential duplicate count unavailable."
                      : `${count.toLocaleString()} potential duplicate pair${count === 1 ? "" : "s"} found.`}
                {countError && (
                  <button
                    type="button"
                    className="duplicate-filter-retry"
                    onClick={() => setCountRefreshKey((value) => value + 1)}
                  >
                    Retry
                  </button>
                )}
              </div>
              {pairError && (
                <div className="duplicate-filter-error" role="alert">
                  {pairError}
                </div>
              )}
            </div>
            <div className="duplicate-filter-footer">
              <PushButton
                variant="secondary"
                onClick={() => onClose(appliedTotal > 0)}
                disabled={pairLoading}
              >
                Cancel
              </PushButton>
              <PushButton
                variant="primary"
                onClick={startFiltering}
                disabled={
                  countLoading ||
                  pairLoading ||
                  countError !== null ||
                  count === null ||
                  count === 0
                }
              >
                {pairLoading ? "Loading pairs…" : "Start Filtering"}
              </PushButton>
            </div>
          </>
        )}

        {stage === "filter" && currentPair && (
          <>
            <div className="duplicate-filter-header">
              <div className="duplicate-filter-progress">
                Pair {currentIndex !== null ? currentIndex + 1 : 0} /{" "}
                {pairs.length}
              </div>
              <div className="duplicate-filter-counts">
                <span>Better: {decisionCounts.better}</span>
                <span>Same: {decisionCounts.sameQuality}</span>
                <span>Alternates: {decisionCounts.alternates}</span>
                <span>Not related: {decisionCounts.notRelated}</span>
                <span>Skipped: {decisionCounts.skipped}</span>
              </div>
            </div>
            <div
              className="duplicate-filter-single"
              data-active-side={activeSide}
            >
              <div className="duplicate-filter-viewer-toolbar">
                <div
                  className="duplicate-filter-side-tabs"
                  role="tablist"
                  aria-label="File to compare"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeSide === "a"}
                    className={`duplicate-filter-side-tab ${activeSide === "a" ? "is-active" : ""}`}
                    onClick={() => setActiveSide("a")}
                  >
                    File One
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeSide === "b"}
                    className={`duplicate-filter-side-tab ${activeSide === "b" ? "is-active" : ""}`}
                    onClick={() => setActiveSide("b")}
                  >
                    File Two
                  </button>
                </div>
                {activeFile ? (
                  <FileSummary file={activeFile} services={services} />
                ) : (
                  <div className="duplicate-filter-pane-subtitle">
                    {metadataLoading
                      ? "Loading metadata…"
                      : "Metadata unavailable"}
                  </div>
                )}
              </div>
              <div
                className="duplicate-filter-single-viewer"
                onClick={handleViewerClick}
                onTouchStart={handleViewerTouchStart}
                onTouchMove={handleViewerTouchMove}
                onTouchEnd={handleViewerTouchEnd}
                onTouchCancel={handleViewerTouchCancel}
                title={`Tap or click to switch to ${otherTitle}`}
              >
                {metadataLoading ? (
                  <div className="duplicate-filter-viewer-loading">
                    <div className="page-loading-spinner"></div>
                  </div>
                ) : (
                  <>
                    {metadata.a && (
                      <div
                        className={`duplicate-filter-viewer-layer ${activeSide === "a" ? "is-active" : ""}`}
                        aria-hidden={activeSide !== "a"}
                      >
                        <FileViewer
                          fileId={metadata.a.file_id}
                          fileData={metadata.a}
                          autoPlay={false}
                          loop={false}
                        />
                      </div>
                    )}
                    {metadata.b && (
                      <div
                        className={`duplicate-filter-viewer-layer ${activeSide === "b" ? "is-active" : ""}`}
                        aria-hidden={activeSide !== "b"}
                      >
                        <FileViewer
                          fileId={metadata.b.file_id}
                          fileData={metadata.b}
                          autoPlay={false}
                          loop={false}
                        />
                      </div>
                    )}
                    {!metadata.a && !metadata.b && (
                      <div className="duplicate-filter-viewer-empty">
                        {metadataError ?? "No file to display."}
                      </div>
                    )}
                    {metadata.a && metadata.b && (
                      <div
                        className="duplicate-filter-tap-hint"
                        aria-hidden="true"
                      >
                        Tap / click to switch to {otherTitle}
                      </div>
                    )}
                  </>
                )}
              </div>
              <div className="duplicate-filter-single-footer">
                <PushButton
                  variant={deleteWorse ? "danger" : "primary"}
                  onClick={() =>
                    recordDecision(getBetterAction(activeSide, deleteWorse))
                  }
                  disabled={isApplying || !pairReady}
                >
                  {activeTitle} is better
                  {deleteWorse ? " & delete other" : " (keep both)"}
                </PushButton>
              </div>
            </div>
            {metadataError && (
              <div className="duplicate-filter-error" role="alert">
                {metadataError}
              </div>
            )}
            <div className="duplicate-filter-actions">
              <label className="duplicate-filter-delete-toggle">
                <input
                  type="checkbox"
                  checked={deleteWorse}
                  onChange={(event) =>
                    setDeleteWorse(event.currentTarget.checked)
                  }
                />
                Delete the worse file when choosing which is better
              </label>
              <div className="duplicate-filter-action-buttons">
                <PushButton
                  variant="primary"
                  onClick={() => recordDecision("same-quality")}
                  disabled={isApplying || !pairReady}
                >
                  Same quality
                </PushButton>
                <PushButton
                  variant="secondary"
                  onClick={() => recordDecision("alternates")}
                  disabled={isApplying || !pairReady}
                >
                  Related alternates
                </PushButton>
                <PushButton
                  variant="secondary"
                  onClick={() => recordDecision("not-related")}
                  disabled={isApplying || !pairReady}
                >
                  Not related
                </PushButton>
                <PushButton
                  variant="secondary"
                  onClick={() => recordDecision("skip")}
                  disabled={isApplying || !pairReady}
                >
                  Skip
                </PushButton>
                <PushButton
                  variant="secondary"
                  onClick={handleBack}
                  disabled={isApplying || decisions.length === 0}
                >
                  Back
                </PushButton>
                <PushButton
                  variant="secondary"
                  onClick={handleFinish}
                  disabled={isApplying}
                >
                  Finish
                </PushButton>
              </div>
            </div>
          </>
        )}

        {stage === "commit" && (
          <div className="duplicate-filter-finish">
            <div className="duplicate-filter-finish-card">
              <h2 className="duplicate-filter-finish-title">
                {finishMode ? "Apply duplicate decisions?" : "Batch complete"}
              </h2>
              <p className="duplicate-filter-finish-summary">
                {decisionCounts.relationships} relationship decision
                {decisionCounts.relationships === 1 ? "" : "s"} ready
                {decisionCounts.skipped > 0
                  ? ` (${decisionCounts.skipped} skipped)`
                  : ""}
                .
              </p>
              <ul className="duplicate-filter-finish-list">
                {decisionCounts.better > 0 && (
                  <li>Better/worse decisions: {decisionCounts.better}</li>
                )}
                {decisionCounts.sameQuality > 0 && (
                  <li>Same quality: {decisionCounts.sameQuality}</li>
                )}
                {decisionCounts.alternates > 0 && (
                  <li>Alternates: {decisionCounts.alternates}</li>
                )}
                {decisionCounts.notRelated > 0 && (
                  <li>Not related: {decisionCounts.notRelated}</li>
                )}
                {decisionCounts.skipped > 0 && (
                  <li>Skipped: {decisionCounts.skipped}</li>
                )}
              </ul>
              {applyError && (
                <p className="duplicate-filter-error" role="alert">
                  {applyError}
                </p>
              )}
              <div className="duplicate-filter-finish-buttons">
                <PushButton
                  variant="secondary"
                  onClick={handleDiscardAndClose}
                  disabled={isApplying}
                >
                  Discard & close
                </PushButton>
                {decisions.length > 0 && (
                  <PushButton
                    variant="secondary"
                    onClick={handleBack}
                    disabled={isApplying}
                  >
                    Back
                  </PushButton>
                )}
                {decisionCounts.relationships > 0 ? (
                  <>
                    {!finishMode && (
                      <PushButton
                        variant="primary"
                        onClick={() => void handleApply(true)}
                        disabled={isApplying}
                      >
                        Apply & finish
                      </PushButton>
                    )}
                    <PushButton
                      variant="primary"
                      onClick={() => void handleApply(finishMode)}
                      disabled={isApplying}
                    >
                      {isApplying
                        ? "Applying…"
                        : finishMode
                          ? "Apply & finish"
                          : "Apply & continue"}
                    </PushButton>
                  </>
                ) : (
                  <PushButton
                    variant="primary"
                    onClick={handleDiscardAndClose}
                    disabled={isApplying}
                  >
                    Close
                  </PushButton>
                )}
              </div>
            </div>
          </div>
        )}

        {stage === "done" && (
          <div className="duplicate-filter-finish">
            <div className="duplicate-filter-finish-card">
              <h2 className="duplicate-filter-finish-title">
                No more potential duplicate pairs
              </h2>
              <p className="duplicate-filter-finish-summary">
                {appliedTotal > 0
                  ? `Applied ${appliedTotal} duplicate filter decision${appliedTotal === 1 ? "" : "s"}.`
                  : "Nothing else matched your duplicate search."}
              </p>
              <div className="duplicate-filter-finish-buttons">
                <PushButton
                  variant="primary"
                  onClick={() => onClose(appliedTotal > 0)}
                >
                  Close
                </PushButton>
              </div>
            </div>
          </div>
        )}
      </div>
    </FocusTrap>
  );
};

export default DuplicateFilterModal;
