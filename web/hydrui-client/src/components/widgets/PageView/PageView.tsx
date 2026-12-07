import {
  ArchiveBoxIcon,
  ArchiveBoxXMarkIcon,
  ArrowPathIcon,
  ArrowTopRightOnSquareIcon,
  ArrowUpTrayIcon,
  ArrowUturnDownIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  DocumentIcon,
  EllipsisHorizontalIcon,
  ExclamationCircleIcon,
  FunnelIcon,
  LinkIcon,
  MagnifyingGlassIcon,
  MinusCircleIcon,
  PencilSquareIcon,
  PlusIcon,
  QueueListIcon,
  ShareIcon,
  TagIcon,
  TrashIcon,
  WrenchScrewdriverIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import { ArrowDownTrayIcon } from "@heroicons/react/24/solid";
import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ErrorBoundary } from "react-error-boundary";

import { FileMetadata } from "@/api/types";
import ArchiveDeleteFilterModal from "@/components/modals/ArchiveDeleteFilterModal/ArchiveDeleteFilterModal";
import BatchAutoTagModal from "@/components/modals/BatchAutoTagModal/BatchAutoTagModal";
import ConfirmModal from "@/components/modals/ConfirmModal/ConfirmModal";
import DownloadQueueModal from "@/components/modals/DownloadQueueModal/DownloadQueueModal";
import EditNotesModal from "@/components/modals/EditNotesModal/EditNotesModal";
import EditTagsModal from "@/components/modals/EditTagsModal/EditTagsModal";
import EditUrlsModal from "@/components/modals/EditUrlsModal/EditUrlsModal";
import ExpressionFilterModal from "@/components/modals/ExpressionFilterModal/ExpressionFilterModal";
import ExpressionSortModal from "@/components/modals/ExpressionSortModal/ExpressionSortModal";
import FileViewerModal from "@/components/modals/FileViewerModal/FileViewerModal";
import ImportUrlsModal from "@/components/modals/ImportUrlsModal/ImportUrlsModal";
import TokenPassingModal from "@/components/modals/TokenPassingModal/TokenPassingModal";
import Crash from "@/components/widgets/Crash/Crash";
import ScrollView from "@/components/widgets/ScrollView/ScrollView";
import { HydrusFileType, filetypeEnumToExt } from "@/constants/filetypes";
import {
  getImporterPageTypeLabel,
  isImporterPageType,
} from "@/constants/imports";
import { FileRelationshipStatus } from "@/constants/relationships";
import { renderDispatch } from "@/file/renderers";
import { useContextMenu } from "@/hooks/useContextMenu";
import useLongPress from "@/hooks/useLongPress";
import { useIsCompactLayout } from "@/hooks/useMediaQuery";
import { useShortcut } from "@/hooks/useShortcut";
import { client } from "@/store/apiStore";
import { MenuItem, useContextMenuStore } from "@/store/contextMenuStore";
import { type PageType, usePageStore } from "@/store/pageStore";
import { usePreferencesStore } from "@/store/preferencesStore";
import { useSearchStore } from "@/store/searchStore";
import { useServicesStore } from "@/store/servicesStore";
import { useToastStore } from "@/store/toastStore";
import { isServerMode } from "@/utils/modes";

import { PageSearchBar } from "./PageSearchBar";
import { Thumbnail } from "./Thumbnail";
import {
  getFileLocationMetadata,
  prepareFileLocationAction,
} from "./fileLocationActions";
import { FileLocationAction, fileLocationMenu } from "./fileLocationMenu";
import { GridMetrics, computeGridMetrics } from "./gridMetrics";
import "./index.css";
import {
  createSelectionIndex,
  getSelectionOverflow,
  getSelectionScrollTarget,
  getViewerExitSelection,
  selectionIncludesIndex,
} from "./selectionNavigation";
import useTouchDragSelect from "./useTouchDragSelect";

// Defines the amount of "scroll slack" used to compute item visibility for the
// render view. This combats scroll jank at the cost of making rendering more
// expensive.
const SCROLL_SLACK = 200;

// Clearance, in CSS pixels, for the floating touch selection bar when scrolling
// the last selected file into view.
const TOUCH_SELECTION_BAR_OFFSET = 72;

// Referentially stable empty array.
const EMPTY_ARRAY: never[] = [];

// Wording follows Hydrus's duplicate status names.
const RELATIONSHIP_STATUS_DESCRIPTIONS: Record<FileRelationshipStatus, string> =
  {
    [FileRelationshipStatus.DUPLICATES]: "duplicates",
    [FileRelationshipStatus.ALTERNATES]: "alternates",
    [FileRelationshipStatus.FALSE_POSITIVES]: "not related/false positives",
    [FileRelationshipStatus.POTENTIAL_DUPLICATES]: "potential duplicates",
  };

// Same order as the Hydrus 'file relationships' menu.
const RELATIONSHIP_VIEW_ITEMS = [
  { id: "view-duplicates", status: FileRelationshipStatus.DUPLICATES },
  { id: "view-alternates", status: FileRelationshipStatus.ALTERNATES },
  {
    id: "view-false-positives",
    status: FileRelationshipStatus.FALSE_POSITIVES,
  },
  {
    id: "view-potential-duplicates",
    status: FileRelationshipStatus.POTENTIAL_DUPLICATES,
  },
] as const;

function isTouchPointerType(pointerType: string | undefined): boolean {
  return pointerType === "touch" || pointerType === "pen";
}

function contextMenuCameFromTouch(
  event: React.MouseEvent,
  lastPointerType: string | undefined,
): boolean {
  const sourceCapabilities = (
    event.nativeEvent as
      | (MouseEvent & {
          sourceCapabilities?: { firesTouchEvents?: boolean } | null;
        })
      | undefined
  )?.sourceCapabilities;
  if (sourceCapabilities?.firesTouchEvents) {
    return true;
  }
  return isTouchPointerType(lastPointerType);
}

interface PageViewProps {
  pageKey: string;
}

const PageViewImpl: React.FC<PageViewProps> = ({ pageKey }) => {
  const {
    actions: {
      addVirtualPage,
      setPage,
      setSelectedFiles,
      addSelectedFiles,
      clearSelectedFiles,
      updatePageContents,
      refreshQueueSummary,
      refreshPage,
      setActiveFileId,
      markActiveFileAsBetter,
      markActiveFileAsSameQuality,
      markSelectedFilesAsAlternates,
      markActiveFileAsKing,
      addFilesToPage,
      removeFilesFromPage,
      archiveFiles,
      unarchiveFiles,
      deleteFiles,
      undeleteFiles,
      applyFileMetadata,
    },
    selectedFilesByPage,
    activeFileByPage,
    fileIds,
    fileIdToIndex,
    loadedFiles,
    metadataLoadController,
    isLoadingFiles,
    error,
    pageType,
    activeHydrusPageType = null,
    activePageQueueSummary = null,
  } = usePageStore();

  const { thumbnailSize, useVirtualViewport, allowTokenPassing } =
    usePreferencesStore();
  const isCompactLayout = useIsCompactLayout();

  const {
    actions: { addToast, removeToast, updateToastProgress },
  } = useToastStore();
  const { searchStatus, searchTags, searchError } = useSearchStore();
  const { showContextMenu } = useContextMenu();

  const gridRef = useRef<HTMLDivElement>(null);
  const [, setFocusedFileId] = useState<number | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const inverseSelection = useRef(false);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(
    null,
  );
  const [dragEnd, setDragEnd] = useState<{ x: number; y: number } | null>(null);
  const dragStartSelectionRef = useRef<number[]>([]);

  // Modal state
  const [modalIndex, setModalIndex] = useState<number>(-1);
  const [showEditTagsModal, setShowEditTagsModal] = useState(false);
  const [showEditUrlsModal, setShowEditUrlsModal] = useState(false);
  const [showEditNotesModal, setShowEditNotesModal] = useState(false);
  const [locationConfirmation, setLocationConfirmation] =
    useState<React.ComponentProps<typeof ConfirmModal> | null>(null);
  const [showImportUrlsModal, setShowImportUrlsModal] = useState(false);
  const [showDownloadQueueModal, setShowDownloadQueueModal] = useState(false);
  const [showTokenPassingModal, setShowTokenPassingModal] = useState(false);
  const [showBatchAutotagModal, setShowBatchAutotagModal] = useState(false);
  const [showConfirmDeleteModal, setShowConfirmDeleteModal] = useState(false);
  const [showExpressionFilterModal, setShowExpressionFilterModal] =
    useState(false);
  const [showExpressionSortModal, setShowExpressionSortModal] = useState(false);
  const [showArchiveDeleteFilter, setShowArchiveDeleteFilter] = useState(false);
  const [archiveDeleteFilterFiles, setArchiveDeleteFilterFiles] = useState<
    FileMetadata[]
  >([]);
  const [
    archiveDeleteFilterExcludedCount,
    setArchiveDeleteFilterExcludedCount,
  ] = useState(0);
  const archiveDeleteFilterOriginRef = useRef<{
    pageKey: string;
    pageType: PageType;
  } | null>(null);
  const [tagEditFiles, setTagEditFiles] = useState<FileMetadata[]>([]);
  const [tagEditActiveFileId, setTagEditActiveFileId] = useState<number | null>(
    null,
  );
  const [urlEditFiles, setUrlEditFiles] = useState<FileMetadata[]>([]);
  const [batchAutotagFiles, setBatchAutotagFiles] = useState<FileMetadata[]>(
    [],
  );
  const [editNotesFile, setEditNotesFile] = useState<FileMetadata | null>(null);
  const [deleteFileIds, setDeleteFileIds] = useState<number[]>([]);
  const inModal =
    modalIndex !== -1 ||
    showEditTagsModal ||
    showEditUrlsModal ||
    showEditNotesModal ||
    locationConfirmation !== null ||
    showImportUrlsModal ||
    showDownloadQueueModal ||
    showTokenPassingModal ||
    showBatchAutotagModal ||
    showConfirmDeleteModal ||
    showExpressionFilterModal ||
    showExpressionSortModal ||
    showArchiveDeleteFilter;

  const isImporterPage =
    pageType === "hydrus" &&
    (isImporterPageType(activeHydrusPageType) ||
      activePageQueueSummary !== null);

  // Poll queue summary while a downloader tab has active pending imports.
  useEffect(() => {
    if (
      pageType !== "hydrus" ||
      !activePageQueueSummary ||
      activePageQueueSummary.pendingCount <= 0 ||
      !refreshQueueSummary
    ) {
      return;
    }
    const intervalId = window.setInterval(() => {
      void refreshQueueSummary(pageKey);
    }, 5000);
    return () => {
      window.clearInterval(intervalId);
    };
  }, [activePageQueueSummary, pageKey, pageType, refreshQueueSummary]);

  // Keep the touch drag guard current without re-registering its listeners.
  const modalOpenRef = useRef(inModal);
  useEffect(() => {
    modalOpenRef.current = inModal;
  }, [inModal]);
  const canPaintTouchDragSelect = useCallback(() => !modalOpenRef.current, []);

  // Keep the grid geometry current without re-registering the drag listeners.
  const gridMetricsRef = useRef<GridMetrics | null>(null);
  const getTouchDragGridMetrics = useCallback(() => gridMetricsRef.current, []);

  const { begin: beginTouchDragSelect } = useTouchDragSelect({
    pageKey,
    gridRef,
    canPaint: canPaintTouchDragSelect,
    getGridMetrics: getTouchDragGridMetrics,
  });

  const [renderView, setRenderView] = useState({
    firstIndex: 0,
    lastIndex: fileIds.length,
    topRows: 0,
    bottomRows: 0,
    viewHeight: 0,
  });
  const [selectionOverflow, setSelectionOverflow] = useState({
    above: 0,
    below: 0,
  });
  const pendingViewerSelectionRef = useRef<number | null>(null);

  const selectedFiles = selectedFilesByPage[pageKey] || EMPTY_ARRAY;
  const activeFileId = activeFileByPage[pageKey];
  const selectionIndex = useMemo(
    () =>
      createSelectionIndex(
        selectedFiles,
        fileIdToIndex,
        selectedFiles === fileIds,
      ),
    [fileIdToIndex, fileIds, selectedFiles],
  );
  const isFileSelected = useCallback(
    (fileId: number) => {
      const index = fileIdToIndex.get(fileId);
      return (
        index !== undefined && selectionIncludesIndex(selectionIndex, index)
      );
    },
    [fileIdToIndex, selectionIndex],
  );

  const archiveFilesById = useCallback(
    async (files: number[]) => {
      try {
        await archiveFiles(files);
      } catch (e) {
        addToast(`Error archiving files: ${e}`, "error");
      }
    },
    [addToast, archiveFiles],
  );

  const unarchiveFilesById = useCallback(
    async (files: number[]) => {
      try {
        await unarchiveFiles(files);
      } catch (e) {
        addToast(`Error unarchiving files: ${e}`, "error");
      }
    },
    [addToast, unarchiveFiles],
  );

  const deleteFilesById = useCallback((files: number[]) => {
    setDeleteFileIds(files);
    setShowConfirmDeleteModal(true);
  }, []);

  const performDelete = useCallback(async () => {
    setShowConfirmDeleteModal(false);
    try {
      await deleteFiles(deleteFileIds);
    } catch (e) {
      addToast(`Error deleting files: ${e}`, "error");
    }
  }, [addToast, deleteFileIds, deleteFiles]);

  const undeleteFilesById = useCallback(
    async (files: number[]) => {
      try {
        await undeleteFiles(files);
      } catch (e) {
        addToast(`Error undeleting files: ${e}`, "error");
      }
    },
    [addToast, undeleteFiles],
  );

  const openArchiveDeleteFilter = useCallback(
    async (candidateFileIds: number[], demandMetadata: boolean) => {
      if (candidateFileIds.length === 0) {
        return;
      }

      const candidateFileIdSet = new Set(candidateFileIds);
      const orderedFileIds = fileIds.filter((fileId) =>
        candidateFileIdSet.has(fileId),
      );

      const loadedById = new Map(
        usePageStore
          .getState()
          .loadedFiles.filter(
            (file): file is FileMetadata => file !== undefined,
          )
          .map((file) => [file.file_id, file]),
      );

      try {
        // A whole-page filter only covers what is already loaded. Demanding
        // metadata for a large page would block behind the loading toast for
        // every chunk, and the unloaded tail is usually only the part past the
        // eager-load threshold.
        const metadata = demandMetadata
          ? metadataLoadController
            ? await metadataLoadController.demandFetchMetadata(orderedFileIds)
            : orderedFileIds
                .map((fileId) => loadedById.get(fileId))
                .filter((file): file is FileMetadata => file !== undefined)
          : orderedFileIds
              .map((fileId) => loadedById.get(fileId))
              .filter((file): file is FileMetadata => file !== undefined);

        const missingMetadataCount = orderedFileIds.filter(
          (fileId) => !loadedById.has(fileId),
        ).length;

        const metadataById = new Map(
          metadata.map((file) => [file.file_id, file]),
        );
        const files = orderedFileIds
          .map((fileId) => metadataById.get(fileId))
          .filter((file): file is FileMetadata => file !== undefined)
          .filter((file) => file.is_local === true && !file.is_trashed);

        if (files.length === 0) {
          addToast("No loaded files to filter on this page.", "info");
          return;
        }

        archiveDeleteFilterOriginRef.current = { pageKey, pageType };
        setArchiveDeleteFilterFiles(files);
        setArchiveDeleteFilterExcludedCount(missingMetadataCount);
        setShowArchiveDeleteFilter(true);
      } catch (e) {
        if (e instanceof Error && e.message === "Canceled") {
          return;
        }
        addToast(`Error preparing Archive/Delete filter: ${e}`, "error");
      }
    },
    [addToast, fileIds, metadataLoadController, pageKey, pageType],
  );

  // Filters the selection when there is one and the whole page otherwise. The
  // selection is read when the entry runs: right-clicking an unselected file
  // selects it just before the menu opens, so a captured value would be stale.
  const launchArchiveDeleteFilter = useCallback(() => {
    const currentSelection =
      usePageStore.getState().selectedFilesByPage[pageKey] ?? [];
    return currentSelection.length > 0
      ? openArchiveDeleteFilter(currentSelection, true)
      : openArchiveDeleteFilter(fileIds, false);
  }, [fileIds, openArchiveDeleteFilter, pageKey]);

  const closeArchiveDeleteFilter = useCallback(
    (didSave: boolean) => {
      setShowArchiveDeleteFilter(false);
      setArchiveDeleteFilterFiles([]);
      setArchiveDeleteFilterExcludedCount(0);

      const origin = archiveDeleteFilterOriginRef.current;
      archiveDeleteFilterOriginRef.current = null;
      if (!didSave || origin === null) {
        return;
      }

      const state = usePageStore.getState();
      if (
        state.activePageKey !== origin.pageKey ||
        state.pageType !== origin.pageType
      ) {
        return;
      }

      void refreshPage(origin.pageKey, origin.pageType).catch((error) => {
        console.error(
          "Failed to refresh page after Archive/Delete filter:",
          error,
        );
      });
    },
    [refreshPage],
  );

  const selectAllFiles = useCallback(() => {
    const { fileIds } = usePageStore.getState();
    setSelectedFiles(pageKey, fileIds);
  }, [pageKey, setSelectedFiles]);

  const findSimilarFiles = async (distance: number) => {
    const selectedFiles = selectedFilesByPage[pageKey] || [];
    const selectedFileHashes = metadataLoadController
      ? (await metadataLoadController.demandFetchMetadata(selectedFiles)).map(
          (f) => f.hash,
        )
      : loadedFiles.filter((f) => isFileSelected(f.file_id)).map((f) => f.hash);
    const query =
      "system:similar to " +
      selectedFileHashes.join(", ") +
      " with distance of " +
      distance;
    let abortController: AbortController | null = null;
    if (typeof AbortController !== "undefined") {
      abortController = new AbortController();
    }
    const toast = addToast("Searching for similar files...", "info", {
      duration: false,
      actions: [
        {
          variant: "danger",
          label: "Cancel",
          callback: () => {
            abortController?.abort();
            removeToast(toast);
          },
        },
      ],
    });
    const results = await client.searchFiles(
      { tags: [query] },
      abortController?.signal,
    );
    removeToast(toast);
    if (abortController?.signal.aborted) {
      return;
    }
    // Open a new virtual page with the results
    addVirtualPage(query, {
      name: "files (" + results.file_ids.length + ")",
      fileIds: results.file_ids,
    });
    setPage(query, "virtual");
  };

  // Open the files that have the given relationship with one file in a new
  // page, like Hydrus's 'view N duplicates/alternates/...' menu items.
  const openRelatedFiles = async (
    fileId: number,
    status: FileRelationshipStatus,
  ) => {
    const description = RELATIONSHIP_STATUS_DESCRIPTIONS[status];
    try {
      const response = await client.getFileRelationships({ file_id: fileId });
      const relationships = Object.values(response.file_relationships)[0];
      const hashes = relationships?.[status] ?? [];
      if (hashes.length === 0) {
        addToast(`This file has no ${description}.`, "info");
        return;
      }
      const files = await client.getFileIdsByHashes(hashes);
      const fileIds = files.metadata.map((file) => file.file_id);
      const newPageKey = Math.random().toString(36).substring(2);
      addVirtualPage(newPageKey, {
        name: `${description} (${fileIds.length})`,
        fileIds,
      });
      setPage(newPageKey, "virtual");
    } catch (e) {
      addToast(`Error loading ${description}: ${e}`, "error");
    }
  };

  useShortcut(
    useMemo(
      () =>
        inModal
          ? {}
          : {
              "Control+a": selectAllFiles,
              Delete: () => deleteFilesById(selectedFiles),
              F7: () => archiveFilesById(selectedFiles),
            },
      [
        inModal,
        selectAllFiles,
        deleteFilesById,
        archiveFilesById,
        selectedFiles,
      ],
    ),
  );

  const viewMenuItems: MenuItem[] = [
    {
      id: "select-all",
      label: "Select All",
      onClick: selectAllFiles,
    },
    {
      id: "archive-delete-filter",
      label: "Archive/Delete Filter",
      icon: <FunnelIcon />,
      onClick: launchArchiveDeleteFilter,
    },
    {
      id: "divider5",
      divider: true,
      label: "",
    },
    {
      id: "import-url",
      label: "Import URL",
      icon: <ArrowUpTrayIcon />,
      onClick: () => {
        setShowImportUrlsModal(true);
      },
    },
    ...(isImporterPage
      ? [
          {
            id: "download-queue",
            label: "Download Queue...",
            icon: <QueueListIcon />,
            onClick: () => {
              setShowDownloadQueueModal(true);
            },
          },
        ]
      : []),
    {
      id: "refresh",
      label: "Refresh",
      icon: <ArrowPathIcon />,
      onClick: () => {
        refreshPage(pageKey, pageType);
      },
    },
  ];

  const viewUtilityMenuItems: MenuItem[] = [
    {
      id: "expr-filter",
      label: "Filter View with Expression...",
      onClick: () => {
        setShowExpressionFilterModal(true);
      },
    },
    {
      id: "expr-sort",
      label: "Sort View with Expression...",
      onClick: () => {
        setShowExpressionSortModal(true);
      },
    },
  ];

  const viewMenuWithUtilityItems: MenuItem[] = [
    {
      id: "utilities",
      label: "Utilities",
      icon: <WrenchScrewdriverIcon />,
      items: [...viewUtilityMenuItems],
    },
    {
      id: "divider6",
      divider: true,
      label: "",
    },
    ...viewMenuItems,
  ];

  // Grid geometry (columns, rows, effective cell size) for the current viewport.
  const [gridMetrics, setGridMetrics] = useState<GridMetrics>(() =>
    computeGridMetrics(0, fileIds.length, thumbnailSize, false),
  );
  useEffect(() => {
    gridMetricsRef.current = gridMetrics;
  }, [gridMetrics]);

  // Touch-specific selection mode. Mouse users keep the existing behaviour and
  // never enter this mode.
  const [touchSelectionMode, setTouchSelectionMode] = useState(false);
  const actionsButtonRef = useRef<HTMLButtonElement>(null);
  const lastPointerTypeRef = useRef<string | undefined>(undefined);

  const updateSelectionOverflow = useCallback(() => {
    const grid = gridRef.current;
    if (!grid) return;

    const nextOverflow = getSelectionOverflow({
      selectionIndex,
      columns: gridMetrics.columns,
      itemSize: gridMetrics.cellSize,
      gapSize: gridMetrics.gap,
      paddingSize: gridMetrics.padding,
      scrollTop: grid.scrollTop,
      viewportHeight: grid.clientHeight,
    });
    setSelectionOverflow((currentOverflow) =>
      currentOverflow.above === nextOverflow.above &&
      currentOverflow.below === nextOverflow.below
        ? currentOverflow
        : nextOverflow,
    );
  }, [gridMetrics, selectionIndex]);

  const scrollToSelectionEdge = useCallback(
    (edge: "top" | "bottom") => {
      const grid = gridRef.current;
      if (!grid) return;

      const target = getSelectionScrollTarget(
        edge,
        {
          selectionIndex,
          columns: gridMetrics.columns,
          itemSize: gridMetrics.cellSize,
          gapSize: gridMetrics.gap,
          paddingSize: gridMetrics.padding,
        },
        grid.clientHeight,
      );
      if (target === null) return;

      // The touch selection bar floats over the bottom of the grid; leave room
      // for it when scrolling the last selected item into view.
      const barOffset =
        touchSelectionMode && edge === "bottom"
          ? TOUCH_SELECTION_BAR_OFFSET
          : 0;
      const scrollTop = Math.min(
        target + barOffset,
        Math.max(0, grid.scrollHeight - grid.clientHeight),
      );
      if (typeof grid.scrollTo === "function") {
        grid.scrollTo({ top: scrollTop, behavior: "smooth" });
      } else {
        grid.scrollTop = scrollTop;
        updateSelectionOverflow();
      }
    },
    [gridMetrics, selectionIndex, touchSelectionMode, updateSelectionOverflow],
  );

  const handleRecalculateRenderView = useCallback(
    (filesLength: number, metrics: GridMetrics) => {
      if (!useVirtualViewport) return;
      if (!gridRef.current) return;
      const { rows, columns, cellSize, gap, padding } = metrics;
      const rowSize = cellSize + gap;
      const maxRow = Math.max(0, rows - 1);
      const firstRow = Math.min(
        maxRow,
        Math.max(
          0,
          Math.ceil(
            (-SCROLL_SLACK + gridRef.current.scrollTop - padding - cellSize) /
              rowSize,
          ),
        ),
      );
      const lastRow = Math.min(
        maxRow,
        Math.max(
          0,
          Math.floor(
            (SCROLL_SLACK +
              gridRef.current.scrollTop +
              gridRef.current.parentElement!.clientHeight -
              padding) /
              rowSize,
          ),
        ),
      );
      const topRows = firstRow;
      const bottomRows = maxRow - lastRow;
      const firstIndex = firstRow * columns;
      const lastIndex = Math.min((lastRow + 1) * columns, filesLength);
      const viewHeight = rows * rowSize + padding * 2 - gap;
      setRenderView((currentView) => {
        if (
          currentView.firstIndex === firstIndex &&
          currentView.lastIndex === lastIndex &&
          currentView.topRows === topRows &&
          currentView.bottomRows === bottomRows &&
          currentView.viewHeight === viewHeight
        ) {
          return currentView;
        }
        return {
          firstIndex,
          lastIndex,
          topRows,
          bottomRows,
          viewHeight,
        };
      });
    },
    [useVirtualViewport],
  );

  useLayoutEffect(() => {
    const calculateDimensions = () => {
      if (!gridRef.current) return;
      const nextMetrics = computeGridMetrics(
        gridRef.current.clientWidth,
        fileIds.length,
        thumbnailSize,
        isCompactLayout,
      );
      setGridMetrics((currentMetrics) =>
        currentMetrics.columns === nextMetrics.columns &&
        currentMetrics.rows === nextMetrics.rows &&
        currentMetrics.cellSize === nextMetrics.cellSize &&
        currentMetrics.gap === nextMetrics.gap &&
        currentMetrics.padding === nextMetrics.padding
          ? currentMetrics
          : nextMetrics,
      );
      handleRecalculateRenderView(fileIds.length, nextMetrics);
    };

    calculateDimensions();

    // ResizeObserver isn't supported in Servo yet, so let's have a fallback for now.
    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(calculateDimensions);
      if (gridRef.current) {
        resizeObserver.observe(gridRef.current);
      }
    } else {
      window.addEventListener("resize", calculateDimensions);
    }

    return () => {
      if (resizeObserver) {
        resizeObserver.disconnect();
      } else {
        window.removeEventListener("resize", calculateDimensions);
      }
    };
  }, [
    fileIds.length,
    handleRecalculateRenderView,
    isCompactLayout,
    thumbnailSize,
  ]);

  useLayoutEffect(() => {
    updateSelectionOverflow();
  }, [updateSelectionOverflow, renderView.viewHeight]);

  // Reprioritize metadata loading when scrolling w/ debounce
  useEffect(() => {
    function reprioritizeRenderView() {
      if (!metadataLoadController) {
        return;
      }
      metadataLoadController.reprioritize(
        fileIds.slice(renderView.firstIndex, renderView.lastIndex),
      );
    }
    if (!metadataLoadController) {
      return;
    }
    const timeout = setTimeout(reprioritizeRenderView, 1000);
    return () => {
      clearTimeout(timeout);
    };
  }, [
    fileIds,
    metadataLoadController,
    renderView.firstIndex,
    renderView.lastIndex,
  ]);

  // Reprioritize metadata loading when trying to load a file modal
  useEffect(() => {
    if (!metadataLoadController) {
      return;
    }
    if (modalIndex === -1 || fileIds[modalIndex] === undefined) {
      return;
    }
    metadataLoadController.reprioritize([fileIds[modalIndex]]);
  }, [metadataLoadController, modalIndex, fileIds]);

  // Handle drag and drop
  useEffect(() => {
    const handleDrop = async (event: DragEvent) => {
      event.preventDefault();
      for (const file of event.dataTransfer!.files) {
        let abortController: AbortController | null = null;
        if (typeof AbortController !== "undefined") {
          abortController = new AbortController();
        }
        const toastId = addToast(`Uploading ${file.name}...`, "info", {
          duration: false,
          actions: [
            {
              variant: "danger",
              label: "Cancel",
              callback: () => {
                abortController?.abort();
                removeToast(toastId);
              },
            },
          ],
        });
        try {
          const response = await client.uploadFile(
            file,
            (progress) => {
              updateToastProgress(toastId, progress);
            },
            abortController?.signal,
          );
          addToast(
            `Uploaded ${file.name}${response.note ? `: ${response.note}` : ""}`,
            "success",
          );
          if (pageType === "hydrus") {
            await client.addFiles({
              hashes: [response.hash],
              page_key: pageKey,
            });
            await updatePageContents(pageKey, pageType);
          } else {
            const identifiers = await client.getFileIdsByHashes([
              response.hash,
            ]);
            if (identifiers.metadata[0] && identifiers.metadata[0].file_id) {
              await addFilesToPage(pageKey, pageType, [
                identifiers.metadata[0].file_id,
              ]);
            } else {
              console.warn(
                `Hydrus API did not return file id for hash ${response.hash}`,
              );
            }
          }
        } finally {
          removeToast(toastId);
        }
      }
    };

    const handleDragOver = (event: DragEvent) => {
      event.preventDefault();
      if (event.dataTransfer) {
        event.dataTransfer.dropEffect = "copy";
        event.dataTransfer.effectAllowed = "copy";
      }
    };

    const handleDragEnter = (event: DragEvent) => {
      event.preventDefault();
      if (event.dataTransfer) {
        event.dataTransfer.dropEffect = "copy";
        event.dataTransfer.effectAllowed = "copy";
      }
    };

    window.addEventListener("drop", handleDrop);
    window.addEventListener("dragover", handleDragOver);
    window.addEventListener("dragenter", handleDragEnter);
    return () => {
      window.removeEventListener("drop", handleDrop);
      window.removeEventListener("dragover", handleDragOver);
      window.removeEventListener("dragenter", handleDragEnter);
    };
  }, [
    pageKey,
    setSelectedFiles,
    addToast,
    removeToast,
    updateToastProgress,
    pageType,
    updatePageContents,
    addFilesToPage,
  ]);

  // Handle click outside of file items
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (gridRef.current && event.target instanceof Element) {
        // Check if the click was on the grid but not on a file item
        if (
          gridRef.current.contains(event.target) &&
          !event.target.closest("[data-file-item]") &&
          !event.shiftKey &&
          !event.ctrlKey
        ) {
          // Ignore clicks on the scrollbar
          const gridRect = gridRef.current.getBoundingClientRect();
          if (
            event.pageX - gridRect.left + gridRef.current.scrollLeft >
            gridRef.current.clientWidth
          ) {
            return;
          }
          clearSelectedFiles(pageKey);
          setActiveFileId(pageKey, null);
        }
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [pageKey, clearSelectedFiles, setActiveFileId]);

  const toggleTouchSelection = useCallback(
    (fileId: number) => {
      const state = usePageStore.getState();
      const currentSelection = state.selectedFilesByPage[pageKey] || [];
      const currentActive = state.activeFileByPage[pageKey] ?? null;

      if (currentSelection.includes(fileId)) {
        const nextSelection = currentSelection.filter((id) => id !== fileId);
        setSelectedFiles(pageKey, nextSelection, { offerRestore: false });
        if (currentActive === fileId) {
          setActiveFileId(
            pageKey,
            nextSelection[nextSelection.length - 1] ?? null,
          );
        }
      } else {
        setSelectedFiles(pageKey, [...currentSelection, fileId], {
          offerRestore: false,
        });
        setActiveFileId(pageKey, fileId);
      }
    },
    [pageKey, setActiveFileId, setSelectedFiles],
  );

  const exitTouchSelection = useCallback(() => {
    setTouchSelectionMode(false);
    clearSelectedFiles(pageKey, { offerRestore: false });
    setActiveFileId(pageKey, null);
  }, [clearSelectedFiles, pageKey, setActiveFileId]);

  const handleFileLongPress = useCallback(
    (event: React.PointerEvent) => {
      if (useContextMenuStore.getState().isOpen) {
        return;
      }
      const target = event.target;
      if (!(target instanceof Element)) {
        return;
      }
      const fileItem = target.closest("[data-file-id]");
      const fileId = Number(fileItem?.getAttribute("data-file-id"));
      if (!fileItem || !Number.isFinite(fileId)) {
        return;
      }

      navigator.vibrate?.(10);

      // The drag hook owns the anchor's selection state: it reads the
      // selection snapshot from before the press, adds the range when the
      // anchor was unselected, and removes it when the anchor was selected.
      if (!touchSelectionMode) {
        setTouchSelectionMode(true);
      }
      setActiveFileId(pageKey, fileId);
      // If the finger keeps moving, extend the reading-order range from this
      // thumbnail.
      beginTouchDragSelect(event, fileId);
    },
    [beginTouchDragSelect, pageKey, setActiveFileId, touchSelectionMode],
  );

  const { consumeClickSuppression, ...longPressHandlers } = useLongPress(
    handleFileLongPress,
    { delay: 500, moveThreshold: 10 },
  );

  const openFileViewer = (fileId: number) => {
    const fileIndex = fileIdToIndex.get(fileId);
    if (fileIndex !== undefined) {
      pendingViewerSelectionRef.current = null;
      setModalIndex(fileIndex);
    }
  };

  const handleFileTouchTap = (fileId: number) => {
    if (touchSelectionMode) {
      toggleTouchSelection(fileId);
      return;
    }
    openFileViewer(fileId);
  };

  const handleFileClick = (fileId: number, event: React.MouseEvent) => {
    // Touch and pen taps are handled separately from mouse clicks. The
    // pointerdown that produced this click is recorded by the grid viewport.
    if (event.detail > 0 && isTouchPointerType(lastPointerTypeRef.current)) {
      event.preventDefault();
      // The first click of a touch sequence performs the action; later
      // synthesized clicks/double-clicks are ignored.
      if (event.detail > 1 || consumeClickSuppression()) {
        return;
      }
      handleFileTouchTap(fileId);
      return;
    }

    if (event.detail > 1) {
      return;
    }

    const selectedFiles = selectedFilesByPage[pageKey] || [];
    const activeFileId = activeFileByPage[pageKey];

    if (event.ctrlKey || event.metaKey) {
      // Toggle selection with Ctrl/Cmd
      if (isFileSelected(fileId)) {
        setSelectedFiles(
          pageKey,
          selectedFiles.filter((id) => id !== fileId),
          { offerRestore: false },
        );
        if (activeFileId === fileId) {
          setActiveFileId(pageKey, null);
        }
      } else {
        addSelectedFiles(pageKey, [fileId]);
        if (!activeFileId) {
          setActiveFileId(pageKey, fileId);
        }
      }
    } else if (event.shiftKey && selectedFiles.length > 0 && activeFileId) {
      // Select range with Shift
      const currentIndex = fileIdToIndex.get(fileId);
      const activeIndex = fileIdToIndex.get(activeFileId);

      if (currentIndex !== undefined && activeIndex !== undefined) {
        const start = Math.min(currentIndex, activeIndex);
        const end = Math.max(currentIndex, activeIndex);
        const rangeIds = fileIds.slice(start, end + 1);

        setSelectedFiles(pageKey, rangeIds);
      }
    } else {
      // Regular click - select only this file
      setSelectedFiles(pageKey, [fileId]);
      setActiveFileId(pageKey, fileId);
    }
  };

  const handleFileDoubleClick = (fileId: number) => {
    // Touch uses a single tap to open the viewer; ignore the synthetic
    // double-click some browsers emit after two quick taps.
    if (isTouchPointerType(lastPointerTypeRef.current)) {
      return;
    }
    // Double click - open modal
    openFileViewer(fileId);
  };

  const handleViewContextMenu = (event: React.MouseEvent) => {
    event.preventDefault();
    // Long-press on touch devices emits a native contextmenu event. Suppress
    // it there; right-click with a mouse still opens the view menu.
    if (contextMenuCameFromTouch(event, lastPointerTypeRef.current)) {
      return;
    }
    showContextMenu(event, viewMenuWithUtilityItems);
  };

  const handleFileContextMenu = (event: React.MouseEvent, fileId: number) => {
    event.preventDefault();
    event.stopPropagation();

    // Long-press on touch devices emits a native contextmenu event. Touch
    // users reach this menu through the selection bar instead.
    if (contextMenuCameFromTouch(event, lastPointerTypeRef.current)) {
      return;
    }

    openFileContextMenu({ x: event.clientX, y: event.clientY }, fileId);
  };

  const requestFileLocationAction = async (action: FileLocationAction) => {
    const showError = (error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      addToast(`Could not ${action.kind} files: ${message}`, "error");
    };
    try {
      const prepared = await prepareFileLocationAction(
        action,
        useServicesStore.getState().services,
        applyFileMetadata,
      );
      if (usePageStore.getState().activePageKey !== pageKey) return;
      if (!prepared) {
        addToast("No selected files match this action.", "info");
        return;
      }
      setLocationConfirmation({
        title: prepared.title,
        message: prepared.message,
        confirmLabel: prepared.confirmLabel,
        cancelLabel: "Cancel",
        onCancel: () => setLocationConfirmation(null),
        onConfirm: async () => {
          setLocationConfirmation(null);
          try {
            await prepared.run();
            addToast(prepared.successMessage, "success");
          } catch (error) {
            showError(error);
          }
        },
      });
    } catch (error) {
      showError(error);
    }
  };

  const openFileContextMenu = (
    position: { x: number; y: number },
    fileId: number,
  ) => {
    let selectedFiles = selectedFilesByPage[pageKey] || [];
    const fileWasSelected = isFileSelected(fileId);

    // If the file isn't in the current selection, select only it
    if (!fileWasSelected) {
      setSelectedFiles(pageKey, [fileId]);
      selectedFiles = [fileId];
    }
    // Always make this file active
    setActiveFileId(pageKey, fileId);

    // Get the selected files' metadata
    const selectedFileMetadata = loadedFiles.filter((f) =>
      fileWasSelected ? isFileSelected(f.file_id) : f.file_id === fileId,
    );
    const services = useServicesStore.getState().services;
    const buildLocationItems = (files: FileMetadata[]) =>
      fileLocationMenu(files, services, requestFileLocationAction);
    const loadingLocations =
      Object.keys(services).length > 0 &&
      selectedFileMetadata.length < selectedFiles.length;
    const loadingItem: MenuItem = {
      id: "file-locations",
      label: "Loading locations…",
      disabled: true,
    };

    // Show context menu
    const items: MenuItem[] = [
      {
        id: "open-new-tab",
        label: "Open in New Tab",
        icon: <ArrowTopRightOnSquareIcon />,
        onClick: () => {
          window.open(client.getFileUrl(fileId), "_blank");
        },
      },
      {
        id: "open-new-page",
        label: "Open in New Page",
        icon: <PlusIcon />,
        onClick: () => {
          const newPageKey = Math.random().toString(36).substring(2);
          addVirtualPage(newPageKey, {
            name: "files (" + selectedFiles.length + ")",
            fileIds: [...selectedFiles],
          });
          setPage(newPageKey, "virtual");
        },
      },
      {
        id: "find-similar",
        label: "Find Similar",
        icon: <MagnifyingGlassIcon />,
        items: [
          {
            id: "similar-0",
            label: "Exact match",
            onClick: () => findSimilarFiles(0),
          },
          {
            id: "similar-2",
            label: "Very similar",
            onClick: () => findSimilarFiles(2),
          },
          {
            id: "similar-4",
            label: "Similar",
            onClick: () => findSimilarFiles(4),
          },
          {
            id: "similar-8",
            label: "Speculative",
            onClick: () => findSimilarFiles(8),
          },
        ],
      },
      {
        id: "relationship-menu",
        label: "Relationships",
        icon: <LinkIcon />,
        items: [
          {
            id: "open-best",
            label: "Open best files in new page",
            icon: <LinkIcon />,
            onClick: async () => {
              const hashes = metadataLoadController
                ? (
                    await metadataLoadController.demandFetchMetadata(
                      selectedFiles,
                    )
                  ).map((f) => f.hash)
                : selectedFileMetadata.map((f) => f.hash);
              const relationships = await client.getFileRelationships({
                hashes,
              });
              const kingHashes = new Set(
                Object.values(relationships.file_relationships).map(
                  (file) => file.king,
                ),
              );
              const files = await client.getFileIdsByHashes([...kingHashes]);
              const fileIds = files.metadata.map((file) => file.file_id);
              const newPageKey = Math.random().toString(36).substring(2);
              addVirtualPage(newPageKey, {
                name: `best files (${fileIds.length})`,
                fileIds,
              });
              setPage(newPageKey, "virtual");
            },
          },
          {
            id: "view-related",
            label: "View this file's relationships",
            icon: <LinkIcon />,
            items: RELATIONSHIP_VIEW_ITEMS.map(({ id, status }) => ({
              id,
              label: `View ${RELATIONSHIP_STATUS_DESCRIPTIONS[status]}`,
              onClick: () => {
                void openRelatedFiles(fileId, status);
              },
            })),
          },
          {
            id: "set-relationship",
            label: "Set Relationship",
            icon: <LinkIcon />,
            disabled: selectedFiles.length < 2,
            items: [
              {
                id: "relationship-better",
                label: "This file is better than all selected files",
                onClick: () => {
                  markActiveFileAsBetter();
                },
              },
              {
                id: "relationship-same-quality",
                label: "Set all selected as same quality duplicates",
                onClick: () => {
                  markActiveFileAsSameQuality();
                },
              },
              {
                id: "relationship-alternates",
                label: "Set all selected as alternates",
                onClick: () => {
                  markSelectedFilesAsAlternates();
                },
              },
            ],
          },
          {
            id: "set-king",
            label: "Set this file as the best quality of its group",
            icon: <LinkIcon />,
            onClick: () => {
              markActiveFileAsKing();
            },
          },
        ],
      },
      {
        id: "remove-files",
        label: "Remove files",
        icon: <MinusCircleIcon />,
        disabled: pageType === "hydrus",
        onClick: () => {
          removeFilesFromPage(pageKey, pageType, selectedFiles);
        },
      },
      {
        id: "divider1",
        divider: true,
        label: "",
      },
      {
        id: "share",
        label: "Share",
        icon: <ShareIcon />,
        items: [
          {
            id: "copy-image",
            label: `Copy Image`,
            icon: <ArrowUpTrayIcon />,
            onClick: async () => {
              const toast = addToast(
                "Copying image to clipboard (Fetching and rendering...)",
                "info",
                {
                  duration: false,
                },
              );
              let blob: Blob;
              try {
                const currentIndex = fileIdToIndex.get(fileId);
                if (currentIndex === undefined) return;
                const fileData = metadataLoadController
                  ? (
                      await metadataLoadController.demandFetchMetadata([fileId])
                    )[0]
                  : loadedFiles[currentIndex];
                if (!fileData) return;
                const renderer = renderDispatch(fileData);
                const bitmap = await renderer.rasterize(
                  new URL(client.getFileUrl(fileId), document.URL),
                  { ...fileData },
                );
                const canvas = document.createElement("canvas");
                canvas.width = bitmap.width;
                canvas.height = bitmap.height;
                const ctx = canvas.getContext("2d");
                if (!ctx) {
                  throw new Error("Failed to get 2D rendering context");
                }
                ctx.drawImage(bitmap, 0, 0, bitmap.width, bitmap.height);
                blob = await new Promise<Blob>((resolve, reject) => {
                  canvas.toBlob((blob) => {
                    if (blob) {
                      resolve(blob);
                    } else {
                      reject(new Error("Rendering canvas to blob failed"));
                    }
                  });
                });
              } catch (e) {
                addToast(`Error copying image to clipboard: ${e}`, "error");
                return;
              } finally {
                removeToast(toast);
              }
              const copyToClipboard = async () => {
                try {
                  await navigator.clipboard.write([
                    new ClipboardItem({ [blob.type]: blob }),
                  ]);
                  addToast("Image copied to clipboard.", "success");
                } catch (e) {
                  const toast = addToast(
                    `Error copying image to clipboard: ${e}. Try again?`,
                    "error",
                    {
                      duration: false,
                      actions: [
                        {
                          label: "Retry",
                          variant: "primary",
                          callback: async () => {
                            removeToast(toast);
                            await copyToClipboard();
                          },
                        },
                      ],
                    },
                  );
                }
              };
              await copyToClipboard();
            },
          },
          {
            id: "copy-hashes",
            label: `Copy Hash${selectedFileMetadata.length > 1 ? "es" : ""}`,
            icon: <LinkIcon />,
            onClick: () => {
              navigator.clipboard.writeText(
                selectedFileMetadata.map((f) => f.hash).join("\n"),
              );
            },
          },
          {
            id: "copy-file-ids",
            label: `Copy ID${selectedFileMetadata.length > 1 ? "s" : ` (${fileId})`}`,
            icon: <LinkIcon />,
            onClick: () => {
              navigator.clipboard.writeText(
                selectedFileMetadata.map((f) => f.file_id).join("\n"),
              );
            },
          },
          {
            id: "copy-urls",
            label: `Copy URL${selectedFileMetadata.length > 1 ? "s" : ""}`,
            icon: <LinkIcon />,
            onClick: () => {
              navigator.clipboard.writeText(
                selectedFileMetadata
                  .map((f) => client.getFileUrl(f.file_id))
                  .join("\n"),
              );
            },
          },
          {
            id: "download",
            label: `Download${selectedFiles.length > 1 ? " all as ZIP" : ""}`,
            icon: <ArrowDownTrayIcon />,
            onClick: async () => {
              const files = metadataLoadController
                ? await metadataLoadController.demandFetchMetadata(
                    selectedFiles,
                  )
                : selectedFileMetadata;
              if (files.length > 1) {
                let abortController: AbortController | null = null;
                if (typeof AbortController !== "undefined") {
                  abortController = new AbortController();
                }
                const fileCount = selectedFiles.length;
                const toastId = addToast(
                  `Downloading ${fileCount} files...`,
                  "info",
                  {
                    duration: false,
                    actions: [
                      {
                        variant: "danger",
                        label: "Cancel",
                        callback: () => {
                          abortController?.abort();
                          removeToast(toastId);
                        },
                      },
                    ],
                  },
                );
                try {
                  const { BlobWriter, ZipWriter } = await import(
                    "@/utils/zipjs"
                  );
                  const zipBlobWriter = new BlobWriter("application/zip");
                  const zipWriter = new ZipWriter(zipBlobWriter);
                  let filesDone = 0;
                  await Promise.all(
                    files.map(async (meta) => {
                      const url = client.getFileUrl(meta.file_id);
                      const response = await fetch(
                        url,
                        abortController
                          ? { signal: abortController.signal }
                          : {},
                      );
                      if (!response.ok) {
                        throw new Error(
                          `Failed to download file ${meta.file_id}: ${response.status} ${response.statusText}`,
                        );
                      }
                      const blob = await response.blob();
                      const filetype =
                        meta.filetype_enum ??
                        HydrusFileType.APPLICATION_OCTET_STREAM;
                      const ext = filetypeEnumToExt.get(filetype) || "bin";
                      await zipWriter.add(`${meta.hash}.${ext}`, blob.stream());
                      updateToastProgress(
                        toastId,
                        (100 * ++filesDone) / fileCount,
                      );
                    }),
                  );
                  abortController?.signal.throwIfAborted?.();
                  await zipWriter.close();
                  const zipBlob = await zipBlobWriter.getData();
                  abortController?.signal.throwIfAborted?.();
                  let url: string | undefined = undefined;
                  try {
                    url = URL.createObjectURL(zipBlob);
                    const a = document.createElement("a");
                    a.href = url;
                    a.download = "files.zip";
                    a.click();
                  } finally {
                    setTimeout(() => {
                      if (url) URL.revokeObjectURL(url);
                    }, 10);
                  }
                  addToast("Download as ZIP operation finished.", "success");
                } catch (e: unknown) {
                  addToast(`Download as ZIP operation failed: ${e}`, "error");
                } finally {
                  removeToast(toastId);
                }
              } else if (files.length === 1 && files[0]) {
                const meta = files[0];
                const a = document.createElement("a");
                a.href = client.getFileUrl(meta.file_id, true);
                a.click();
              }
            },
          },
        ],
      },
      {
        id: "divider2",
        divider: true,
        label: "",
      },
      {
        id: "edit-tags",
        label: "Edit Tags",
        icon: <TagIcon />,
        onClick: async () => {
          setTagEditActiveFileId(fileId);
          setTagEditFiles(
            metadataLoadController
              ? await metadataLoadController.demandFetchMetadata(selectedFiles)
              : selectedFileMetadata,
          );
          setShowEditTagsModal(true);
        },
      },
      {
        id: "edit-urls",
        label: "Edit URLs",
        icon: <LinkIcon />,
        onClick: async () => {
          setUrlEditFiles(
            metadataLoadController
              ? await metadataLoadController.demandFetchMetadata(selectedFiles)
              : selectedFileMetadata,
          );
          setShowEditUrlsModal(true);
        },
      },
      {
        id: "edit-notes",
        label: "Edit Notes",
        icon: <PencilSquareIcon />,
        onClick: async () => {
          const currentIndex = fileIdToIndex.get(fileId);
          if (currentIndex === undefined) return;
          const file = metadataLoadController
            ? (await metadataLoadController.demandFetchMetadata([fileId]))[0]
            : loadedFiles[currentIndex];
          if (!file) {
            return;
          }
          setEditNotesFile(file);
          setShowEditNotesModal(true);
        },
      },
      {
        id: "manage",
        label: "Manage",
        icon: <DocumentIcon />,
        items: [
          {
            id: "archive",
            label: "Archive",
            icon: <ArchiveBoxIcon />,
            onClick: () => archiveFilesById(selectedFiles),
          },
          {
            id: "unarchive",
            label: "Re-inbox",
            icon: <ArchiveBoxXMarkIcon />,
            onClick: () => unarchiveFilesById(selectedFiles),
          },
          {
            id: "delete",
            label: "Delete",
            icon: <TrashIcon />,
            onClick: () => deleteFilesById(selectedFiles),
          },
          {
            id: "undelete",
            label: "Undelete",
            icon: <ArrowUturnDownIcon />,
            onClick: () => undeleteFilesById(selectedFiles),
          },
        ],
      },
      ...(loadingLocations
        ? [loadingItem]
        : buildLocationItems(selectedFileMetadata)),
      {
        id: "divider3",
        divider: true,
        label: "",
      },
      {
        id: "utilities",
        label: "Utilities",
        icon: <WrenchScrewdriverIcon />,
        items: [
          {
            id: "sauce-nao",
            label: "Sauce Nao Lookup",
            onClick: async () => {
              const toast = addToast("Preparing Sauce Nao request...", "info", {
                duration: false,
              });
              try {
                const thumbnail = await (
                  await fetch(client.getThumbnailUrl(fileId))
                ).blob();
                const dataTransfer = new DataTransfer();
                const file = new File([thumbnail], "image.jpg");
                dataTransfer.items.add(file);
                const form = document.createElement("form");
                const fileInput = document.createElement("input");
                const urlInput = document.createElement("input");
                const submitInput = document.createElement("input");
                form.target = "_blank";
                form.enctype = "multipart/form-data";
                form.method = "post";
                form.action = "https://saucenao.com/search.php";
                form.style.display = "none";
                fileInput.type = "file";
                fileInput.name = "file";
                fileInput.files = dataTransfer.files;
                urlInput.type = "text";
                urlInput.name = "url";
                urlInput.value = "Paste Image URL";
                submitInput.type = "submit";
                submitInput.value = "SEARCH";
                form.appendChild(fileInput);
                form.appendChild(urlInput);
                form.appendChild(submitInput);
                document.body.appendChild(form);
                submitInput.click();
                document.body.removeChild(form);
                addToast("Dispatched Sauce Nao request.", "success");
              } catch (e) {
                addToast(`Error creating Sauce Nao request: ${e}`, "error");
              } finally {
                removeToast(toast);
              }
            },
          },
          {
            id: "photopea",
            label: "Open in Photopea",
            onClick: async () => {
              // Paranoid as it may be, users should be aware of the risks.
              if (!isServerMode && !allowTokenPassing) {
                setShowTokenPassingModal(true);
                return;
              }
              const filesToOpen = await Promise.all(
                selectedFileMetadata.map(async (meta) => {
                  const url = await client.getBridgeUrl(meta.file_id);
                  return {
                    url,
                    meta,
                  };
                }),
              );
              window.open(
                `https://www.photopea.com#${encodeURIComponent(
                  JSON.stringify({
                    files: filesToOpen.map((file) => file.url),
                    script: `${filesToOpen
                      .map(
                        (file, i) =>
                          `if(app.activeDocument==app.documents[${i}])app.activeDocument.name="file_${file.meta.file_id}"`,
                      )
                      .join(";")}`,
                  }),
                )}`,
              );
            },
          },
          {
            id: "batch-autotag",
            label: "Batch Autotag...",
            onClick: () => {
              setBatchAutotagFiles(selectedFileMetadata);
              setShowBatchAutotagModal(true);
            },
          },
          {
            id: "divider7",
            divider: true,
            label: "",
          },
          ...viewUtilityMenuItems,
        ],
      },
      {
        id: "divider4",
        divider: true,
        label: "",
      },
      ...viewMenuItems,
    ];
    useContextMenuStore.getState().actions.openMenu(position, items);
    if (loadingLocations) {
      const loadedIds = new Set(
        selectedFileMetadata.map((file) => file.file_id),
      );
      const missingIds = selectedFiles.filter((id) => !loadedIds.has(id));
      const replaceLoadingItem = (locationItems: MenuItem[]) => {
        useContextMenuStore.setState((state) =>
          state.items === items
            ? {
                items: items.flatMap((item) =>
                  item === loadingItem ? locationItems : [item],
                ),
              }
            : state,
        );
      };
      const loadMissing = metadataLoadController
        ? metadataLoadController.demandFetchMetadata(missingIds)
        : getFileLocationMetadata(missingIds);
      void loadMissing.then(
        (metadata) =>
          replaceLoadingItem(
            buildLocationItems([...selectedFileMetadata, ...metadata]),
          ),
        () =>
          replaceLoadingItem([
            { ...loadingItem, label: "Could not load locations" },
          ]),
      );
    }
  };

  // Selection mode ends when the selection becomes empty, or when the page
  // changes.
  useEffect(() => {
    if (touchSelectionMode && selectedFiles.length === 0) {
      setTouchSelectionMode(false);
    }
  }, [selectedFiles.length, touchSelectionMode]);

  const previousPageKeyRef = useRef(pageKey);
  useEffect(() => {
    if (previousPageKeyRef.current === pageKey) {
      return;
    }
    previousPageKeyRef.current = pageKey;
    setTouchSelectionMode(false);
  }, [pageKey]);

  // Escape exits touch selection mode (nice-to-have back-gesture equivalent).
  useEffect(() => {
    if (!touchSelectionMode) {
      return;
    }
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") {
        return;
      }
      if (useContextMenuStore.getState().isOpen) {
        return;
      }
      event.preventDefault();
      exitTouchSelection();
    };
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [exitTouchSelection, touchSelectionMode]);

  const openSelectionActions = () => {
    const fileId =
      activeFileId != null && selectedFiles.includes(activeFileId)
        ? activeFileId
        : selectedFiles[0];
    if (fileId === undefined) {
      return;
    }

    // Anchor the existing file context menu to the Actions button.
    const rect = actionsButtonRef.current?.getBoundingClientRect();
    openFileContextMenu(
      { x: rect ? rect.left + rect.width / 2 : 0, y: rect ? rect.top : 0 },
      fileId,
    );
  };

  // Modal navigation handlers
  const handleModalClose = () => {
    pendingViewerSelectionRef.current = fileIds[modalIndex] ?? null;
    setModalIndex(-1);
  };

  useEffect(() => {
    if (modalIndex !== -1) return;
    const lastViewedFileId = pendingViewerSelectionRef.current;
    pendingViewerSelectionRef.current = null;
    if (lastViewedFileId === null) return;

    const currentSelection =
      usePageStore.getState().selectedFilesByPage[pageKey] || [];
    const viewerExitSelection = getViewerExitSelection(
      currentSelection,
      lastViewedFileId,
    );
    if (!viewerExitSelection) return;

    setSelectedFiles(pageKey, viewerExitSelection);
    setActiveFileId(pageKey, lastViewedFileId);
  }, [modalIndex, pageKey, setActiveFileId, setSelectedFiles]);

  const modalHasPrevious = modalIndex > 0;
  const modalHasNext = modalIndex < fileIds.length - 1;

  const handleModalPrevious = () => {
    if (modalHasPrevious) {
      setModalIndex(modalIndex - 1);
    }
  };

  const handleModalNext = () => {
    if (modalHasNext) {
      setModalIndex(modalIndex + 1);
    }
  };

  // Handle keyboard navigation
  const handleFileKeyDown = (fileId: number, event: React.KeyboardEvent) => {
    const currentIndex = fileIdToIndex.get(fileId);
    if (currentIndex === undefined) return;

    let nextIndex: number | null = null;
    const cols = gridMetrics.columns;

    switch (event.key) {
      case "ArrowLeft":
        event.preventDefault();
        if (currentIndex % cols > 0) {
          nextIndex = currentIndex - 1;
        }
        break;

      case "ArrowRight":
        event.preventDefault();
        if (
          currentIndex % cols < cols - 1 &&
          currentIndex < fileIds.length - 1
        ) {
          nextIndex = currentIndex + 1;
        }
        break;

      case "ArrowUp":
        event.preventDefault();
        if (currentIndex >= cols) {
          nextIndex = currentIndex - cols;
        }
        break;

      case "ArrowDown":
        event.preventDefault();
        if (currentIndex + cols < fileIds.length) {
          nextIndex = currentIndex + cols;
        }
        break;

      case "Enter":
      case " ":
        event.preventDefault();
        if (event.ctrlKey || event.metaKey) {
          // Toggle selection with Ctrl/Cmd
          if (selectionIncludesIndex(selectionIndex, currentIndex)) {
            setSelectedFiles(
              pageKey,
              selectedFiles.filter((id) => id !== fileId),
              { offerRestore: false },
            );
            if (activeFileId === fileId) {
              setActiveFileId(pageKey, null);
            }
          } else {
            addSelectedFiles(pageKey, [fileId]);
            if (!activeFileId) {
              setActiveFileId(pageKey, fileId);
            }
          }
        } else if (event.shiftKey && selectedFiles.length > 0 && activeFileId) {
          // Select range with Shift
          const activeIndex = fileIdToIndex.get(activeFileId);
          if (activeIndex !== undefined) {
            const start = Math.min(currentIndex, activeIndex);
            const end = Math.max(currentIndex, activeIndex);
            const rangeIds = fileIds.slice(start, end + 1);
            setSelectedFiles(pageKey, rangeIds);
          }
        } else {
          // Regular activation
          setSelectedFiles(pageKey, [fileId]);
          setActiveFileId(pageKey, fileId);
          if (event.key === "Enter") {
            // Open modal on Enter
            setModalIndex(currentIndex);
          }
        }
        break;
    }

    if (nextIndex !== null && nextIndex >= 0 && nextIndex < fileIds.length) {
      const nextFileId = fileIds[nextIndex];
      if (nextFileId) {
        setFocusedFileId(nextFileId);
        document
          .querySelector<HTMLElement>(`[data-file-id="${nextFileId}"]`)
          ?.focus();
      }
    }
  };

  // Handle mouse down to start drag
  const handleMouseDown = (event: React.MouseEvent) => {
    // Only start drag on left click and if clicking the grid background
    if (event.button !== 0 || event.target !== gridRef.current) return;

    const grid = gridRef.current;
    if (!grid) return;
    // Ignore clicks on the scrollbar
    const gridRect = grid.getBoundingClientRect();
    if (event.pageX - gridRect.left + grid.scrollLeft > grid.clientWidth) {
      return;
    }

    event.preventDefault();
    setIsDragging(true);

    const { pageX, pageY } = event;
    const mouseX = pageX - gridRect.left + grid.scrollLeft;
    const mouseY = pageY - gridRect.top + grid.scrollTop;
    setDragStart({ x: mouseX, y: mouseY });
    setDragEnd({ x: mouseX, y: mouseY });

    // Store current selection to support Shift+drag
    dragStartSelectionRef.current =
      event.shiftKey || event.ctrlKey ? selectedFilesByPage[pageKey] || [] : [];

    inverseSelection.current = event.ctrlKey;

    // Clear selection if not holding Shift or Ctrl
    if (!event.shiftKey && !event.ctrlKey) {
      clearSelectedFiles(pageKey);
      setActiveFileId(pageKey, null);
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
    }
  };

  // Handle mouse move during drag
  const handleMouseMove = useCallback(
    (event: MouseEvent) => {
      if (!isDragging || !dragStart || !gridRef.current) return;

      const { pageX, pageY } = event;
      const grid = gridRef.current;
      const gridRect = grid.getBoundingClientRect();
      const mouseX = pageX - gridRect.left + grid.scrollLeft;
      let mouseY = pageY - gridRect.top + grid.scrollTop;
      const scrollSpeed = 50;

      // Scroll up if mouse is near top edge and the scroll position is not already at the top
      if (event.pageY - gridRect.top < 50 && grid.scrollTop > 0) {
        grid.scrollTop = Math.max(0, grid.scrollTop - scrollSpeed);
        mouseY -= scrollSpeed;
      }

      // Scroll down if mouse is near bottom edge
      if (event.pageY - gridRect.top > grid.clientHeight - 50) {
        grid.scrollTop = Math.min(
          grid.scrollHeight - grid.clientHeight,
          grid.scrollTop + scrollSpeed,
        );
        mouseY += scrollSpeed;
      }

      setDragEnd({
        x: mouseX,
        y: mouseY,
      });

      const selectionRect = {
        left: Math.min(dragStart.x, mouseX),
        top: Math.min(dragStart.y, mouseY),
        width: Math.abs(mouseX - dragStart.x),
        height: Math.abs(mouseY - dragStart.y),
      };

      const selectedFiles: number[] = [];
      const { columns: cols, cellSize, gap, padding } = gridMetrics;
      const rowSize = cellSize + gap;
      const maxRow = Math.max(0, Math.ceil(fileIds.length / cols) - 1);
      const firstRow = Math.min(
        maxRow,
        Math.max(
          0,
          Math.ceil((selectionRect.top - padding - cellSize) / rowSize),
        ),
      );
      const lastRow = Math.min(
        maxRow,
        Math.max(
          0,
          Math.floor(
            (selectionRect.top + selectionRect.height - padding) / rowSize,
          ),
        ),
      );
      const gridWidth = grid.clientWidth - padding * 2;
      const extraWidth = gridWidth - cols * cellSize - (cols - 1) * gap;
      const horizontalGutter = extraWidth / cols / 2;
      const firstFileIndex = firstRow * cols;
      const lastFileIndex = Math.min((lastRow + 1) * cols, fileIds.length);
      for (let i = firstFileIndex; i < lastFileIndex; i++) {
        const fileId = fileIds[i];
        if (!fileId) {
          console.warn(`Invalid file index: ${i} - This is probably a bug.`);
          continue;
        }
        const row = Math.floor(i / cols);
        const col = i % cols;
        const fileLeft =
          padding +
          horizontalGutter +
          col * (cellSize + horizontalGutter * 2 + gap);
        const fileTop = padding + row * rowSize;
        const fileRight = fileLeft + cellSize;
        const fileBottom = fileTop + cellSize;
        const intersects = !(
          fileRight < selectionRect.left ||
          fileLeft > selectionRect.left + selectionRect.width ||
          fileBottom < selectionRect.top ||
          fileTop > selectionRect.top + selectionRect.height
        );
        if (intersects) {
          selectedFiles.push(fileId);
        }
      }

      // Update selection
      let fileIdsToSelect = [];
      if (inverseSelection.current) {
        const selectedFileSet = new Set(selectedFiles);
        fileIdsToSelect = dragStartSelectionRef.current.filter(
          (id) => !selectedFileSet.has(id),
        );
      } else {
        fileIdsToSelect = [
          ...new Set([...dragStartSelectionRef.current, ...selectedFiles]),
        ];
      }

      if (
        fileIdsToSelect.length !== 0 ||
        (selectedFilesByPage[pageKey] &&
          selectedFilesByPage[pageKey].length !== 0)
      ) {
        setSelectedFiles(pageKey, fileIdsToSelect, { offerRestore: false });
      }

      // Update active file
      if (fileIdsToSelect.length > 0 && fileIdsToSelect[0]) {
        if (
          !activeFileByPage[pageKey] ||
          !fileIdsToSelect.includes(activeFileByPage[pageKey])
        ) {
          setActiveFileId(pageKey, fileIdsToSelect[0]);
        }
      } else if (fileIdsToSelect.length === 0 && activeFileByPage[pageKey]) {
        if (activeFileByPage[pageKey]) {
          setActiveFileId(pageKey, null);
        }
      }
    },
    [
      isDragging,
      dragStart,
      fileIds,
      pageKey,
      setSelectedFiles,
      setActiveFileId,
      activeFileByPage,
      selectedFilesByPage,
      gridMetrics,
    ],
  );

  // Handle mouse up to end drag
  const handleMouseUp = useCallback(() => {
    if (!isDragging) return;

    setIsDragging(false);
    setDragStart(null);
    setDragEnd(null);
    dragStartSelectionRef.current = [];
  }, [isDragging]);

  useEffect(() => {
    if (!isDragging) {
      return;
    }
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, [isDragging, handleMouseMove, handleMouseUp]);

  const isLoading =
    isLoadingFiles || (pageType === "search" && searchStatus === "loading");

  let renderFiles: number[];
  if (useVirtualViewport) {
    renderFiles = fileIds.slice(renderView.firstIndex, renderView.lastIndex);
  } else {
    renderFiles = fileIds;
  }

  return (
    <div className="page-view-container">
      {/* Render SearchBar only in search mode */}
      {pageType === "search" && (
        <div className="page-search-bar-container">
          <PageSearchBar />
        </div>
      )}
      {isImporterPage && (
        <div className="page-queue-bar">
          <div className="page-queue-bar-info">
            <span className="page-queue-bar-type">
              {activePageQueueSummary?.label ??
                getImporterPageTypeLabel(activeHydrusPageType)}
            </span>
            {activePageQueueSummary && (
              <>
                <span className="page-queue-bar-progress">
                  {activePageQueueSummary.totalProcessed} /{" "}
                  {activePageQueueSummary.totalToProcess} processed
                </span>
                {activePageQueueSummary.pendingCount > 0 && (
                  <span className="page-queue-pill page-queue-pill-pending">
                    {activePageQueueSummary.pendingCount} queued
                  </span>
                )}
                {activePageQueueSummary.failedCount > 0 && (
                  <span className="page-queue-pill page-queue-pill-error">
                    {activePageQueueSummary.failedCount} failed
                  </span>
                )}
                {activePageQueueSummary.ignoredCount > 0 && (
                  <span className="page-queue-pill page-queue-pill-ignored">
                    {activePageQueueSummary.ignoredCount} ignored
                  </span>
                )}
                {activePageQueueSummary.deletedCount > 0 && (
                  <span className="page-queue-pill page-queue-pill-deleted">
                    {activePageQueueSummary.deletedCount} deleted
                  </span>
                )}
                {activePageQueueSummary.isPaused && (
                  <span className="page-queue-pill page-queue-pill-paused">
                    Paused
                  </span>
                )}
              </>
            )}
          </div>
          <div className="page-queue-bar-actions">
            <button
              type="button"
              className="page-queue-bar-button page-queue-bar-button-primary"
              onClick={() => setShowDownloadQueueModal(true)}
            >
              <QueueListIcon className="page-queue-bar-icon" />
              <span>Manage Queue</span>
            </button>
            <button
              type="button"
              className="page-queue-bar-button"
              onClick={() => setShowImportUrlsModal(true)}
              title="Import URLs"
            >
              <ArrowUpTrayIcon className="page-queue-bar-icon" />
              <span>Import URL</span>
            </button>
          </div>
        </div>
      )}
      <div
        className={`files-grid-viewport ${
          touchSelectionMode ? "files-grid-viewport-touch-selection" : ""
        }`}
        onPointerDownCapture={(event) => {
          // Remember what kind of pointer started the interaction. Clicks
          // synthesized from a touch/pen tap follow this pointerdown.
          lastPointerTypeRef.current = event.pointerType;
        }}
      >
        <ScrollView
          ref={gridRef}
          className={`files-grid ${
            touchSelectionMode ? "files-grid-touch-selection" : ""
          }`}
          style={{
            gridTemplateColumns: isCompactLayout
              ? `repeat(${gridMetrics.columns}, minmax(0, 1fr))`
              : `repeat(${gridMetrics.columns}, minmax(${thumbnailSize}px, 1fr))`,
            gap: `${gridMetrics.gap}px`,
            cursor: isDragging ? "crosshair" : undefined,
          }}
          onMouseDown={handleMouseDown}
          onContextMenu={handleViewContextMenu}
          onScroll={() => {
            handleRecalculateRenderView(fileIds.length, gridMetrics);
            updateSelectionOverflow();
          }}
          loaded={fileIds.length !== 0 && renderView.lastIndex !== 0}
        >
          {/* Selection rectangle */}
          {isDragging && dragStart && dragEnd && (
            <div
              className="page-selection-rectangle"
              style={{
                left: Math.min(dragStart.x, dragEnd.x),
                top: Math.min(dragStart.y, dragEnd.y),
                width: Math.abs(dragEnd.x - dragStart.x),
                height: Math.abs(dragEnd.y - dragStart.y),
              }}
            />
          )}

          {isLoading && fileIds.length === 0 ? (
            // Loading state
            <div className="files-grid-loading">
              <div className="page-loading-spinner"></div>
            </div>
          ) : error ? (
            // Error state
            <div className="files-grid-error">
              <div>{error}</div>
            </div>
          ) : fileIds.length === 0 ? (
            // Empty state
            <div className="files-grid-empty">
              {pageType === "search" ? (
                !searchTags.length ? (
                  <>
                    <MagnifyingGlassIcon className="files-grid-empty-icon" />
                    <div>Start your search</div>
                    <div className="files-grid-empty-text">
                      Add tags above to find files
                    </div>
                  </>
                ) : searchStatus === "initial" ? (
                  <>
                    <MagnifyingGlassIcon className="files-grid-empty-icon" />
                    <div>
                      Edit the search query or press the search button to start
                    </div>
                    <div className="files-grid-empty-text">
                      Your search query is ready.
                    </div>
                  </>
                ) : searchError ? (
                  <>
                    <ExclamationCircleIcon className="files-grid-error-icon" />
                    <div>Error loading search results</div>
                    <div className="files-grid-empty-text">
                      Error: {searchError}
                    </div>
                  </>
                ) : (
                  <>
                    <MagnifyingGlassIcon className="files-grid-empty-icon" />
                    <div>No search results</div>
                    <div className="files-grid-empty-text">
                      Try different tags
                    </div>
                  </>
                )
              ) : (
                <>
                  <div>No files in this page</div>
                  {isImporterPage && (
                    <div className="files-grid-empty-actions">
                      <button
                        type="button"
                        className="page-queue-bar-button page-queue-bar-button-primary"
                        onClick={() => setShowDownloadQueueModal(true)}
                      >
                        <QueueListIcon className="page-queue-bar-icon" />
                        <span>View Download Queue</span>
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          ) : (
            // Files grid
            renderFiles.map((fileId, i) => {
              const fileIndex = useVirtualViewport
                ? renderView.firstIndex + i
                : i;
              const isSelected = selectionIncludesIndex(
                selectionIndex,
                fileIndex,
              );
              return (
                <div
                  key={fileId}
                  data-file-item
                  data-file-id={fileId}
                  className={`file-item ${
                    isSelected
                      ? activeFileId === fileId
                        ? "file-item-active"
                        : "file-item-selected"
                      : ""
                  } ${
                    touchSelectionMode && isSelected
                      ? "file-item-touch-selected"
                      : ""
                  }`}
                  style={{
                    width: `${gridMetrics.cellSize}px`,
                    height: `${gridMetrics.cellSize}px`,
                    marginTop:
                      useVirtualViewport && i < gridMetrics.columns
                        ? renderView.topRows *
                          (gridMetrics.cellSize + gridMetrics.gap)
                        : 0,
                  }}
                  onClick={(e) => handleFileClick(fileId, e)}
                  onDoubleClick={() => handleFileDoubleClick(fileId)}
                  onKeyDown={(e) => handleFileKeyDown(fileId, e)}
                  onMouseUp={(e) => {
                    if (e.button === 1) {
                      e.preventDefault();
                      window.open(client.getFileUrl(fileId), "_blank");
                    }
                  }}
                  onContextMenu={(e) => handleFileContextMenu(e, fileId)}
                  tabIndex={0}
                  role="button"
                  aria-selected={isSelected}
                  aria-label={`File ${fileId}`}
                  {...longPressHandlers}
                >
                  <Thumbnail fileId={fileId} className="thumbnail-wrapper" />
                  {touchSelectionMode && isSelected && (
                    <span
                      className="file-item-selection-badge"
                      aria-hidden="true"
                    >
                      <CheckIcon className="file-item-selection-badge-icon" />
                    </span>
                  )}
                </div>
              );
            })
          )}
          <div
            style={{
              pointerEvents: "none",
              paddingBottom: useVirtualViewport
                ? renderView.bottomRows *
                  (gridMetrics.cellSize + gridMetrics.gap)
                : 0,
            }}
          ></div>
        </ScrollView>

        {touchSelectionMode && selectedFiles.length > 0 && (
          <div
            className="touch-selection-bar"
            role="toolbar"
            aria-label="Selection actions"
          >
            <button
              type="button"
              className="touch-selection-bar-button touch-selection-bar-exit"
              onClick={exitTouchSelection}
              aria-label="Exit selection mode"
              title="Exit selection mode"
            >
              <XMarkIcon className="touch-selection-bar-icon" />
            </button>
            <span className="touch-selection-bar-count" aria-live="polite">
              {selectedFiles.length} selected
            </span>
            <button
              type="button"
              className="touch-selection-bar-button"
              onClick={selectAllFiles}
            >
              Select all
            </button>
            <button
              ref={actionsButtonRef}
              type="button"
              className="touch-selection-bar-button touch-selection-bar-actions"
              onClick={openSelectionActions}
              aria-label="Actions for selected files"
            >
              <EllipsisHorizontalIcon className="touch-selection-bar-icon" />
              <span>Actions</span>
            </button>
          </div>
        )}

        {selectionOverflow.above > 0 && (
          <button
            type="button"
            className="page-selection-overflow-indicator page-selection-overflow-indicator-top"
            onClick={() => scrollToSelectionEdge("top")}
            title={`Show ${selectionOverflow.above} selected file${selectionOverflow.above === 1 ? "" : "s"} above`}
            aria-label={`Show selected files above (${selectionOverflow.above})`}
          >
            <ChevronUpIcon className="page-selection-overflow-icon" />
            <span>{selectionOverflow.above} selected</span>
          </button>
        )}

        {selectionOverflow.below > 0 && (
          <button
            type="button"
            className="page-selection-overflow-indicator page-selection-overflow-indicator-bottom"
            onClick={() => scrollToSelectionEdge("bottom")}
            title={`Show ${selectionOverflow.below} selected file${selectionOverflow.below === 1 ? "" : "s"} below`}
            aria-label={`Show selected files below (${selectionOverflow.below})`}
          >
            <span>{selectionOverflow.below} selected</span>
            <ChevronDownIcon className="page-selection-overflow-icon" />
          </button>
        )}
      </div>

      {modalIndex !== -1 && fileIds[modalIndex] && (
        <FileViewerModal
          fileId={fileIds[modalIndex]}
          fileData={loadedFiles[modalIndex]}
          onClose={handleModalClose}
          onPrevious={handleModalPrevious}
          onNext={handleModalNext}
          hasPrevious={modalHasPrevious}
          hasNext={modalHasNext}
        />
      )}

      {showEditTagsModal && tagEditActiveFileId !== null && (
        <EditTagsModal
          files={tagEditFiles}
          activeFileId={tagEditActiveFileId}
          onClose={() => setShowEditTagsModal(false)}
        />
      )}

      {locationConfirmation && <ConfirmModal {...locationConfirmation} />}

      {showImportUrlsModal && (
        <ImportUrlsModal
          pageKey={pageKey}
          pageType={pageType}
          onClose={() => setShowImportUrlsModal(false)}
        />
      )}

      {showDownloadQueueModal && (
        <DownloadQueueModal
          pageKey={pageKey}
          onClose={() => setShowDownloadQueueModal(false)}
        />
      )}

      {showEditUrlsModal && (
        <EditUrlsModal
          files={urlEditFiles}
          onClose={() => setShowEditUrlsModal(false)}
        />
      )}

      {showEditNotesModal && editNotesFile && (
        <EditNotesModal
          file={editNotesFile}
          onClose={() => setShowEditNotesModal(false)}
        />
      )}

      {showTokenPassingModal && (
        <TokenPassingModal
          onClose={() => setShowTokenPassingModal(false)}
        ></TokenPassingModal>
      )}

      {showBatchAutotagModal && (
        <BatchAutoTagModal
          files={batchAutotagFiles}
          onClose={() => setShowBatchAutotagModal(false)}
        ></BatchAutoTagModal>
      )}

      {showConfirmDeleteModal && (
        <ConfirmModal
          title="Delete files"
          message={`Are you sure you want to send ${deleteFileIds.length} file(s) to trash?`}
          confirmLabel="Delete"
          cancelLabel="Cancel"
          onCancel={() => setShowConfirmDeleteModal(false)}
          onConfirm={() => performDelete()}
        />
      )}

      {showExpressionFilterModal && (
        <ExpressionFilterModal
          onClose={() => setShowExpressionFilterModal(false)}
        />
      )}

      {showExpressionSortModal && (
        <ExpressionSortModal
          onClose={() => setShowExpressionSortModal(false)}
        />
      )}

      {showArchiveDeleteFilter && archiveDeleteFilterFiles.length > 0 && (
        <ArchiveDeleteFilterModal
          files={archiveDeleteFilterFiles}
          excludedCount={archiveDeleteFilterExcludedCount}
          onClose={closeArchiveDeleteFilter}
        />
      )}
    </div>
  );
};

function PageView(props: PageViewProps) {
  const [errorInfo, setErrorInfo] = useState<React.ErrorInfo>();
  return (
    <ErrorBoundary
      fallbackRender={(props) => (
        <Crash componentName="PageView" errorInfo={errorInfo} {...props} />
      )}
      onError={(_, errorInfo) => setErrorInfo(errorInfo)}
    >
      <PageViewImpl {...props} />
    </ErrorBoundary>
  );
}

export default PageView;
