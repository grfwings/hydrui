import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FileMetadata } from "@/api/types";
import { ServiceType } from "@/constants/services";
import { client } from "@/store/apiStore";
import { useContextMenuStore } from "@/store/contextMenuStore";
import { usePageStore } from "@/store/pageStore";
import { useServicesStore } from "@/store/servicesStore";

import PageView from "./PageView";
import {
  TOUCH_DRAG_EDGE_MAX_SPEED,
  getEdgeScrollSpeed,
} from "./useTouchDragSelect";

const viewerState = vi.hoisted(() => ({
  calls: 0,
  fileId: null as number | null,
}));

const filterState = vi.hoisted(() => ({
  fileIds: [] as number[],
  excludedCount: 0,
}));

const toastState = vi.hoisted(() => ({
  addToast: vi.fn(() => "toast"),
}));

vi.mock("@/store/pageStore", async () => {
  const { create } = await import("zustand");
  const fileIds = [1, 2, 3, 4, 5, 6];
  const fileIdToIndex = new Map(
    fileIds.map((fileId, index) => [fileId, index]),
  );

  interface MockPageState {
    activePageKey: string;
    fileIds: number[];
    fileIdToIndex: Map<number, number>;
    selectedFilesByPage: Record<string, number[]>;
    activeFileByPage: Record<string, number | null>;
    loadedFiles: {
      file_id: number;
      hash: string;
      is_local: boolean;
      is_trashed: boolean;
    }[];
    metadataLoadController: null;
    isLoadingFiles: boolean;
    error: null;
    pageType: string;
    actions: Record<string, unknown>;
  }

  const usePageStore = create<MockPageState>((set) => ({
    activePageKey: "test",
    fileIds,
    fileIdToIndex,
    selectedFilesByPage: {},
    activeFileByPage: {},
    loadedFiles: fileIds.map((fileId) => ({
      file_id: fileId,
      hash: `hash-${fileId}`,
      is_local: true,
      is_trashed: false,
    })),
    metadataLoadController: null,
    isLoadingFiles: false,
    error: null,
    pageType: "hydrui",
    actions: {
      addVirtualPage: vi.fn(),
      setPage: vi.fn(),
      setSelectedFiles: (pageKey: string, ids: number[]) =>
        set((state) => ({
          selectedFilesByPage: {
            ...state.selectedFilesByPage,
            [pageKey]: ids,
          },
        })),
      addSelectedFiles: (pageKey: string, ids: number[]) =>
        set((state) => {
          const byPage = state.selectedFilesByPage;
          return {
            selectedFilesByPage: {
              ...byPage,
              [pageKey]: [...new Set([...(byPage[pageKey] || []), ...ids])],
            },
          };
        }),
      clearSelectedFiles: (pageKey: string) =>
        set((state) => {
          const byPage = { ...state.selectedFilesByPage };
          delete byPage[pageKey];
          return { selectedFilesByPage: byPage };
        }),
      updatePageContents: async () => {},
      refreshPage: async () => {},
      setActiveFileId: (pageKey: string, fileId: number | null) =>
        set((state) => ({
          activeFileByPage: {
            ...state.activeFileByPage,
            [pageKey]: fileId,
          },
        })),
      markActiveFileAsBetter: vi.fn(async () => {}),
      markActiveFileAsSameQuality: vi.fn(async () => {}),
      markSelectedFilesAsAlternates: vi.fn(async () => {}),
      markActiveFileAsKing: vi.fn(async () => {}),
      addFilesToPage: async () => {},
      removeFilesFromPage: async () => {},
      archiveFiles: async () => {},
      unarchiveFiles: async () => {},
      deleteFiles: async () => {},
      undeleteFiles: async () => {},
      applyFileMetadata: vi.fn(),
    },
  }));

  return { usePageStore };
});

vi.mock("@/store/preferencesStore", () => ({
  usePreferencesStore: () => ({
    thumbnailSize: 100,
    useVirtualViewport: false,
    allowTokenPassing: false,
  }),
}));

vi.mock("@/store/searchStore", () => ({
  useSearchStore: () => ({
    searchStatus: "loaded",
    searchTags: [],
    searchError: null,
  }),
}));

vi.mock("@/store/toastStore", () => ({
  useToastStore: () => ({
    actions: {
      addToast: toastState.addToast,
      removeToast: () => {},
      updateToastProgress: () => {},
    },
  }),
}));

vi.mock("@/store/apiStore", () => ({
  useApiStore: {
    subscribe: () => () => {},
    getState: () => ({ isAuthenticated: false }),
  },
  client: {
    getFileUrl: (fileId: number) => `/file/${fileId}`,
    getThumbnailUrl: (fileId: number) => `/thumbnail/${fileId}`,
    getBridgeUrl: (fileId: number) => Promise.resolve(`/bridge/${fileId}`),
    searchFiles: async () => ({ file_ids: [] }),
    getFileRelationships: async () => ({ file_relationships: {} }),
    getFileIdsByHashes: async () => ({ metadata: [] }),
    migrateFiles: vi.fn(async () => {}),
    deleteFiles: vi.fn(async () => {}),
    getFileMetadata: async (fileIds: number[]) => ({
      version: 1,
      hydrus_version: 1,
      metadata: fileIds.map((file_id) => ({
        file_id,
        hash: `hash-${file_id}`,
      })),
    }),
  },
}));

vi.mock("@/file/renderers", () => ({
  renderDispatch: () => ({}),
}));

// jsdom has no layout. Pin the grid width so geometry-driven selection sees a
// realistic three-column grid instead of the zero-width single column.
vi.mock("./gridMetrics", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./gridMetrics")>();
  return {
    ...actual,
    computeGridMetrics: (
      ...args: Parameters<typeof actual.computeGridMetrics>
    ) => actual.computeGridMetrics(448, args[1], args[2], args[3]),
  };
});

vi.mock("@/components/modals/FileViewerModal/FileViewerModal", () => ({
  default: ({ fileId }: { fileId: number }) => {
    viewerState.calls += 1;
    viewerState.fileId = fileId;
    return null;
  },
}));

vi.mock(
  "@/components/modals/ArchiveDeleteFilterModal/ArchiveDeleteFilterModal",
  () => ({
    default: ({
      files,
      excludedCount,
    }: {
      files: { file_id: number }[];
      excludedCount?: number;
    }) => {
      filterState.fileIds = files.map((file) => file.file_id);
      filterState.excludedCount = excludedCount ?? 0;
      return null;
    },
  }),
);
vi.mock("@/components/modals/BatchAutoTagModal/BatchAutoTagModal", () => ({
  default: () => null,
}));
vi.mock("@/components/modals/ConfirmModal/ConfirmModal", () => ({
  default: ({
    message,
    confirmLabel,
    onConfirm,
  }: {
    message: string;
    confirmLabel: string;
    onConfirm: () => void;
  }) => (
    <>
      <p>{message}</p>
      <button onClick={onConfirm}>{confirmLabel}</button>
    </>
  ),
}));
vi.mock("@/components/modals/EditNotesModal/EditNotesModal", () => ({
  default: () => null,
}));
vi.mock("@/components/modals/EditTagsModal/EditTagsModal", () => ({
  default: () => null,
}));
vi.mock("@/components/modals/EditUrlsModal/EditUrlsModal", () => ({
  default: () => null,
}));
vi.mock(
  "@/components/modals/ExpressionFilterModal/ExpressionFilterModal",
  () => ({ default: () => null }),
);
vi.mock("@/components/modals/ExpressionSortModal/ExpressionSortModal", () => ({
  default: () => null,
}));
vi.mock("@/components/modals/ImportUrlsModal/ImportUrlsModal", () => ({
  default: () => null,
}));
vi.mock("@/components/modals/DownloadQueueModal/DownloadQueueModal", () => ({
  default: () => null,
}));
vi.mock("@/components/modals/TokenPassingModal/TokenPassingModal", () => ({
  default: () => null,
}));

// With the pinned 448px grid, cells are 100px with a 16px gap and 16px
// padding, so cell centers sit at 74 + 116 * column/row.
const DEFAULT_FILE_IDS = [1, 2, 3, 4, 5, 6];

function resetPageStore(fileIds: number[] = DEFAULT_FILE_IDS) {
  usePageStore.setState({
    fileIds,
    fileIdToIndex: new Map(fileIds.map((fileId, index) => [fileId, index])),
    loadedFiles: fileIds.map((fileId) => ({
      file_id: fileId,
      hash: `hash-${fileId}`,
      is_local: true,
      is_trashed: false,
    })),
    selectedFilesByPage: {},
    activeFileByPage: {},
  });
}

function dispatchPointer(
  target: Element,
  type: string,
  properties: Record<string, unknown> = {},
) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const values: Record<string, unknown> = {
    pointerType: "touch",
    pointerId: 1,
    button: 0,
    clientX: 0,
    clientY: 0,
    ...properties,
  };
  for (const [key, value] of Object.entries(values)) {
    Object.defineProperty(event, key, { value, configurable: true });
  }
  fireEvent(target, event);
}

function getFileItem(fileId: number) {
  return screen.getByRole("button", { name: `File ${fileId}` });
}

// Centre of a cell in the pinned three-column grid, in client coordinates.
function cellPoint(index: number) {
  return {
    clientX: 74 + 116 * (index % 3),
    clientY: 74 + 116 * Math.floor(index / 3),
  };
}

function fileIdsFor(...indices: number[]) {
  return indices.map((index) => index + 1);
}

function indexRange(start: number, end: number) {
  return Array.from({ length: end - start + 1 }, (_, offset) => start + offset);
}

function selection() {
  return usePageStore.getState().selectedFilesByPage["test"] ?? [];
}

describe("PageView touch interactions", () => {
  beforeEach(() => {
    viewerState.calls = 0;
    viewerState.fileId = null;
    filterState.fileIds = [];
    resetPageStore();
    useContextMenuStore.getState().actions.closeMenu();
  });

  afterEach(() => {
    // Restore stubs before uninstalling fake timers so a stubbed rAF snapshot
    // taken under fake timers cannot be restored after the real clock.
    vi.unstubAllGlobals();
    vi.useRealTimers();
    act(() => {
      useContextMenuStore.getState().actions.closeMenu();
    });
  });

  it("opens the viewer when a thumbnail is tapped with a touch pointer", async () => {
    render(<PageView pageKey="test" />);
    const item = getFileItem(1);

    dispatchPointer(item, "pointerdown", { pointerType: "touch" });
    dispatchPointer(item, "pointerup", { pointerType: "touch" });
    fireEvent.click(item, { detail: 1 });

    await waitFor(() => expect(viewerState.calls).toBe(1));
    expect(viewerState.fileId).toBe(1);
    // A touch tap opens; it does not select.
    expect(selection()).toEqual([]);
  });

  it("keeps mouse click selection and double-click opening unchanged", async () => {
    render(<PageView pageKey="test" />);
    const item = getFileItem(2);

    dispatchPointer(item, "pointerdown", { pointerType: "mouse", button: 0 });
    fireEvent.click(item, { detail: 1 });

    expect(selection()).toEqual([2]);
    expect(screen.queryByRole("toolbar")).toBeNull();
    expect(viewerState.calls).toBe(0);

    fireEvent.doubleClick(item, { detail: 2 });
    await waitFor(() => expect(viewerState.calls).toBe(1));
    expect(viewerState.fileId).toBe(2);
  });

  it("enters selection mode on long press and swallows the following click", async () => {
    vi.useFakeTimers();
    render(<PageView pageKey="test" />);
    const item = getFileItem(1);

    dispatchPointer(item, "pointerdown", { pointerType: "touch" });
    act(() => {
      vi.advanceTimersByTime(500);
    });

    expect(selection()).toEqual([1]);
    expect(
      within(screen.getByRole("toolbar")).getByText("1 selected"),
    ).toBeInTheDocument();

    // Releasing and the synthetic click must not toggle the file off or open
    // the viewer.
    dispatchPointer(item, "pointerup", { pointerType: "touch" });
    fireEvent.click(item, { detail: 1 });

    expect(selection()).toEqual([1]);
    expect(viewerState.calls).toBe(0);
  });

  it("toggles selection when tapping thumbnails in selection mode", () => {
    vi.useFakeTimers();
    render(<PageView pageKey="test" />);

    dispatchPointer(getFileItem(1), "pointerdown", { pointerType: "touch" });
    act(() => {
      vi.advanceTimersByTime(500);
    });

    const second = getFileItem(2);
    dispatchPointer(second, "pointerdown", { pointerType: "touch" });
    dispatchPointer(second, "pointerup", { pointerType: "touch" });
    fireEvent.click(second, { detail: 1 });

    expect(selection().sort()).toEqual([1, 2]);
    expect(
      within(screen.getByRole("toolbar")).getByText("2 selected"),
    ).toBeInTheDocument();

    dispatchPointer(second, "pointerdown", { pointerType: "touch" });
    dispatchPointer(second, "pointerup", { pointerType: "touch" });
    fireEvent.click(second, { detail: 1 });

    expect(selection()).toEqual([1]);
    expect(
      within(screen.getByRole("toolbar")).getByText("1 selected"),
    ).toBeInTheDocument();
  });

  it("suppresses the native contextmenu from a touch long press", () => {
    vi.useFakeTimers();
    render(<PageView pageKey="test" />);
    const item = getFileItem(1);

    dispatchPointer(item, "pointerdown", { pointerType: "touch" });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    fireEvent.contextMenu(item, { clientX: 20, clientY: 20 });

    expect(useContextMenuStore.getState().isOpen).toBe(false);
    expect(useContextMenuStore.getState().items).toEqual([]);
  });

  it("still opens the context menu on a mouse right-click", () => {
    render(<PageView pageKey="test" />);
    const item = getFileItem(3);

    dispatchPointer(item, "pointerdown", { pointerType: "mouse", button: 2 });
    fireEvent.contextMenu(item, { clientX: 20, clientY: 30 });

    expect(useContextMenuStore.getState().isOpen).toBe(true);
    expect(useContextMenuStore.getState().items.length).toBeGreaterThan(0);
    expect(selection()).toEqual([3]);
  });

  it("opens the existing file menu from the selection bar Actions button", () => {
    vi.useFakeTimers();
    render(<PageView pageKey="test" />);

    dispatchPointer(getFileItem(1), "pointerdown", { pointerType: "touch" });
    act(() => {
      vi.advanceTimersByTime(500);
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Actions for selected files" }),
    );

    expect(useContextMenuStore.getState().isOpen).toBe(true);
    expect(useContextMenuStore.getState().items.length).toBeGreaterThan(0);
    expect(selection()).toEqual([1]);
  });

  it("exits selection mode from the bar", () => {
    vi.useFakeTimers();
    render(<PageView pageKey="test" />);

    dispatchPointer(getFileItem(1), "pointerdown", { pointerType: "touch" });
    act(() => {
      vi.advanceTimersByTime(500);
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Exit selection mode" }),
    );

    expect(selection()).toEqual([]);
    expect(screen.queryByRole("toolbar")).toBeNull();
  });

  it("paints the reading-order range spanned by the long press and the pointer", () => {
    vi.useFakeTimers();
    render(<PageView pageKey="test" />);
    const first = getFileItem(1);

    dispatchPointer(first, "pointerdown", {
      pointerType: "touch",
      clientX: 100,
      clientY: 10,
    });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(selection()).toEqual([1]);

    // Movement below the start threshold must not begin painting.
    dispatchPointer(first, "pointermove", {
      pointerType: "touch",
      clientX: 105,
      clientY: 10,
    });
    expect(selection()).toEqual([1]);

    dispatchPointer(first, "pointermove", {
      pointerType: "touch",
      clientX: 200,
      clientY: 10,
    });
    expect(selection()).toEqual([1, 2]);
    expect(getFileItem(2)).toHaveClass("file-item-touch-selected");
    expect(
      within(screen.getByRole("toolbar")).getByText("2 selected"),
    ).toBeInTheDocument();
    expect(usePageStore.getState().activeFileByPage["test"]).toBe(2);

    // Dragging back to the anchor shrinks the range to the base selection.
    dispatchPointer(first, "pointermove", {
      pointerType: "touch",
      clientX: 100,
      clientY: 10,
    });
    expect(selection()).toEqual([1]);
    expect(usePageStore.getState().activeFileByPage["test"]).toBe(1);

    dispatchPointer(first, "pointermove", {
      pointerType: "touch",
      clientX: 300,
      clientY: 10,
    });
    expect(selection()).toEqual([1, 2, 3]);
    expect(
      within(screen.getByRole("toolbar")).getByText("3 selected"),
    ).toBeInTheDocument();

    // Releasing ends the paint but keeps touch selection mode.
    dispatchPointer(first, "pointerup", {
      pointerType: "touch",
      clientX: 300,
      clientY: 10,
    });
    expect(selection()).toEqual([1, 2, 3]);
    expect(
      within(screen.getByRole("toolbar")).getByText("3 selected"),
    ).toBeInTheDocument();

    // Further movement after release does nothing.
    dispatchPointer(first, "pointermove", {
      pointerType: "touch",
      clientX: 400,
      clientY: 10,
    });
    expect(selection()).toEqual([1, 2, 3]);
  });

  it("selects the reading-order range across rows and shrinks it again", () => {
    vi.useFakeTimers();
    resetPageStore(Array.from({ length: 12 }, (_, index) => index + 1));
    render(<PageView pageKey="test" />);
    const anchor = getFileItem(1);

    dispatchPointer(anchor, "pointerdown", {
      pointerType: "touch",
      ...cellPoint(0),
    });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(selection()).toEqual([1]);

    // One cell to the right, same row.
    dispatchPointer(anchor, "pointermove", {
      pointerType: "touch",
      ...cellPoint(1),
    });
    expect(selection()).toEqual([1, 2]);

    // Two rows down in the middle column. Every cell in reading order between
    // the anchor and the pointer is filled, including the middle row.
    dispatchPointer(anchor, "pointermove", {
      pointerType: "touch",
      ...cellPoint(7),
    });
    expect(selection()).toEqual(fileIdsFor(...indexRange(0, 7)));
    expect(document.querySelectorAll(".file-item-touch-selected")).toHaveLength(
      8,
    );
    expect(
      within(screen.getByRole("toolbar")).getByText("8 selected"),
    ).toBeInTheDocument();
    expect(usePageStore.getState().activeFileByPage["test"]).toBe(8);

    // Dragging back to the anchor removes the range-only cells.
    dispatchPointer(anchor, "pointermove", {
      pointerType: "touch",
      ...cellPoint(0),
    });
    expect(selection()).toEqual([1]);
    expect(document.querySelectorAll(".file-item-touch-selected")).toHaveLength(
      1,
    );
    expect(
      within(screen.getByRole("toolbar")).getByText("1 selected"),
    ).toBeInTheDocument();

    dispatchPointer(anchor, "pointerup", {
      pointerType: "touch",
      ...cellPoint(0),
    });
  });

  it("starts another range drag from a long press while already in selection mode", () => {
    vi.useFakeTimers();
    resetPageStore(Array.from({ length: 12 }, (_, index) => index + 1));
    render(<PageView pageKey="test" />);

    // Enter selection mode on the first file and release.
    const first = getFileItem(1);
    dispatchPointer(first, "pointerdown", {
      pointerType: "touch",
      ...cellPoint(0),
    });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    dispatchPointer(first, "pointerup", {
      pointerType: "touch",
      ...cellPoint(0),
    });
    expect(selection()).toEqual([1]);

    // A second long press on the unselected file 4 adds it and arms a drag.
    const second = getFileItem(4);
    dispatchPointer(second, "pointerdown", {
      pointerType: "touch",
      ...cellPoint(3),
    });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(selection()).toEqual([1, 4]);

    // Drag to the next row and column: the reading-order range 3..7 is added.
    dispatchPointer(second, "pointermove", {
      pointerType: "touch",
      ...cellPoint(7),
    });
    expect(selection()).toEqual([1, 4, 5, 6, 7, 8]);
  });

  it("keeps the rest of the last row selected when a select drag moves back one cell", () => {
    vi.useFakeTimers();
    resetPageStore(Array.from({ length: 12 }, (_, index) => index + 1));
    render(<PageView pageKey="test" />);
    const anchor = getFileItem(1);

    dispatchPointer(anchor, "pointerdown", {
      pointerType: "touch",
      ...cellPoint(0),
    });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(selection()).toEqual([1]);

    // Drag across the whole page: all twelve cells are selected.
    dispatchPointer(anchor, "pointermove", {
      pointerType: "touch",
      ...cellPoint(11),
    });
    expect(selection()).toEqual(fileIdsFor(...indexRange(0, 11)));
    expect(document.querySelectorAll(".file-item-touch-selected")).toHaveLength(
      12,
    );

    // One cell back along the last row must drop only index 11, not the whole
    // right column the old rectangle selected.
    dispatchPointer(anchor, "pointermove", {
      pointerType: "touch",
      ...cellPoint(10),
    });
    expect(selection()).toEqual(fileIdsFor(...indexRange(0, 10)));
    expect(document.querySelectorAll(".file-item-touch-selected")).toHaveLength(
      11,
    );
    expect(
      within(screen.getByRole("toolbar")).getByText("11 selected"),
    ).toBeInTheDocument();
    expect(usePageStore.getState().activeFileByPage["test"]).toBe(11);

    dispatchPointer(anchor, "pointerup", {
      pointerType: "touch",
      ...cellPoint(10),
    });
    expect(selection()).toEqual(fileIdsFor(...indexRange(0, 10)));
  });

  it("deselects the reading-order range from a long press on a selected cell", () => {
    vi.useFakeTimers();
    resetPageStore(Array.from({ length: 12 }, (_, index) => index + 1));
    render(<PageView pageKey="test" />);

    // Select the whole page with a drag and lift.
    const anchor = getFileItem(1);
    dispatchPointer(anchor, "pointerdown", {
      pointerType: "touch",
      ...cellPoint(0),
    });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    dispatchPointer(anchor, "pointermove", {
      pointerType: "touch",
      ...cellPoint(11),
    });
    dispatchPointer(anchor, "pointerup", {
      pointerType: "touch",
      ...cellPoint(11),
    });
    expect(selection()).toEqual(fileIdsFor(...indexRange(0, 11)));

    // Long press the selected index 5. The anchor is removed at press time.
    const selected = getFileItem(6);
    dispatchPointer(selected, "pointerdown", {
      pointerType: "touch",
      ...cellPoint(5),
    });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(selection()).toEqual(fileIdsFor(0, 1, 2, 3, 4, 6, 7, 8, 9, 10, 11));

    // Dragging to index 8 removes the reading-order range 5..8, and leaves
    // every other cell selected.
    dispatchPointer(selected, "pointermove", {
      pointerType: "touch",
      ...cellPoint(8),
    });
    expect(selection()).toEqual(fileIdsFor(0, 1, 2, 3, 4, 9, 10, 11));
    expect(document.querySelectorAll(".file-item-touch-selected")).toHaveLength(
      8,
    );
    expect(usePageStore.getState().activeFileByPage["test"]).toBe(9);

    // Shrinking the range restores the cells the drag had removed.
    dispatchPointer(selected, "pointermove", {
      pointerType: "touch",
      ...cellPoint(6),
    });
    expect(selection()).toEqual(fileIdsFor(0, 1, 2, 3, 4, 7, 8, 9, 10, 11));

    dispatchPointer(selected, "pointerup", {
      pointerType: "touch",
      ...cellPoint(6),
    });
  });

  it("adds the range from a long press on an unselected cell in selection mode", () => {
    vi.useFakeTimers();
    resetPageStore(Array.from({ length: 12 }, (_, index) => index + 1));
    render(<PageView pageKey="test" />);

    // Enter selection mode on file 1 and release.
    const first = getFileItem(1);
    dispatchPointer(first, "pointerdown", {
      pointerType: "touch",
      ...cellPoint(0),
    });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    dispatchPointer(first, "pointerup", {
      pointerType: "touch",
      ...cellPoint(0),
    });
    expect(selection()).toEqual([1]);

    // Long press the unselected index 4: only the anchor is added first.
    const unselected = getFileItem(5);
    dispatchPointer(unselected, "pointerdown", {
      pointerType: "touch",
      ...cellPoint(4),
    });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(selection()).toEqual([1, 5]);

    // Dragging to index 6 adds the reading-order range 4..6.
    dispatchPointer(unselected, "pointermove", {
      pointerType: "touch",
      ...cellPoint(6),
    });
    expect(selection()).toEqual([1, 5, 6, 7]);

    dispatchPointer(unselected, "pointerup", {
      pointerType: "touch",
      ...cellPoint(6),
    });
  });

  it("deselects a stationary selected long press and selects a stationary unselected one", () => {
    vi.useFakeTimers();
    resetPageStore(Array.from({ length: 12 }, (_, index) => index + 1));
    render(<PageView pageKey="test" />);

    const first = getFileItem(1);
    dispatchPointer(first, "pointerdown", {
      pointerType: "touch",
      ...cellPoint(0),
    });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    dispatchPointer(first, "pointerup", {
      pointerType: "touch",
      ...cellPoint(0),
    });
    expect(selection()).toEqual([1]);

    // A stationary press on the unselected file 3 selects only it.
    const third = getFileItem(3);
    dispatchPointer(third, "pointerdown", {
      pointerType: "touch",
      ...cellPoint(2),
    });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    dispatchPointer(third, "pointerup", {
      pointerType: "touch",
      ...cellPoint(2),
    });
    expect(selection()).toEqual([1, 3]);

    // Pressing the now selected file 3 deselects only it.
    dispatchPointer(third, "pointerdown", {
      pointerType: "touch",
      ...cellPoint(2),
    });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    dispatchPointer(third, "pointerup", {
      pointerType: "touch",
      ...cellPoint(2),
    });
    expect(selection()).toEqual([1]);
  });

  it("stops painting when the pointer is cancelled", () => {
    vi.useFakeTimers();
    render(<PageView pageKey="test" />);
    const first = getFileItem(1);

    dispatchPointer(first, "pointerdown", {
      pointerType: "touch",
      clientX: 100,
      clientY: 10,
    });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    dispatchPointer(first, "pointermove", {
      pointerType: "touch",
      clientX: 200,
      clientY: 10,
    });
    expect(selection()).toEqual([1, 2]);

    dispatchPointer(first, "pointercancel", {
      pointerType: "touch",
      clientX: 200,
      clientY: 10,
    });
    dispatchPointer(first, "pointermove", {
      pointerType: "touch",
      clientX: 300,
      clientY: 10,
    });

    expect(selection()).toEqual([1, 2]);
  });

  it("never starts painting for a mouse pointer", () => {
    vi.useFakeTimers();
    render(<PageView pageKey="test" />);
    const first = getFileItem(1);

    dispatchPointer(first, "pointerdown", {
      pointerType: "mouse",
      button: 0,
      clientX: 100,
      clientY: 10,
    });
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(selection()).toEqual([]);

    dispatchPointer(first, "pointermove", {
      pointerType: "mouse",
      clientX: 300,
      clientY: 10,
    });
    expect(selection()).toEqual([]);
    expect(screen.queryByRole("toolbar")).toBeNull();
  });

  it("blocks native touch scrolling on the grid from long press arm until release", () => {
    vi.useFakeTimers();
    render(<PageView pageKey="test" />);
    const grid = document.querySelector(".files-grid") as HTMLDivElement;
    const first = getFileItem(1);

    // Normal one-finger scrolling before a long press is not blocked.
    const beforeLongPress = new Event("touchmove", {
      bubbles: true,
      cancelable: true,
    });
    grid.dispatchEvent(beforeLongPress);
    expect(beforeLongPress.defaultPrevented).toBe(false);

    dispatchPointer(first, "pointerdown", {
      pointerType: "touch",
      clientX: 100,
      clientY: 10,
    });
    act(() => {
      vi.advanceTimersByTime(500);
    });

    // The blocker is scoped to the grid, so touches elsewhere stay untouched.
    const outsideGrid = new Event("touchmove", {
      bubbles: true,
      cancelable: true,
    });
    document.body.dispatchEvent(outsideGrid);
    expect(outsideGrid.defaultPrevented).toBe(false);

    // The blocker must already be active even before the movement threshold
    // is crossed, otherwise iOS can turn the gesture into a native pan and
    // cancel the pointer before custom auto-scroll starts.
    const beforePaint = new Event("touchmove", {
      bubbles: true,
      cancelable: true,
    });
    grid.dispatchEvent(beforePaint);
    expect(beforePaint.defaultPrevented).toBe(true);

    dispatchPointer(first, "pointermove", {
      pointerType: "touch",
      clientX: 200,
      clientY: 10,
    });

    const whilePainting = new Event("touchmove", {
      bubbles: true,
      cancelable: true,
    });
    grid.dispatchEvent(whilePainting);
    expect(whilePainting.defaultPrevented).toBe(true);

    dispatchPointer(first, "pointerup", {
      pointerType: "touch",
      clientX: 200,
      clientY: 10,
    });

    const afterRelease = new Event("touchmove", {
      bubbles: true,
      cancelable: true,
    });
    grid.dispatchEvent(afterRelease);
    expect(afterRelease.defaultPrevented).toBe(false);
  });

  it("leaves native scrolling alone when the finger moves before a long press", () => {
    vi.useFakeTimers();
    render(<PageView pageKey="test" />);
    const grid = document.querySelector(".files-grid") as HTMLDivElement;
    const first = getFileItem(1);

    dispatchPointer(first, "pointerdown", {
      pointerType: "touch",
      ...cellPoint(0),
    });
    // Moving past the long-press threshold cancels the press and allows the
    // browser to scroll normally.
    dispatchPointer(first, "pointermove", {
      pointerType: "touch",
      clientX: 74,
      clientY: 180,
    });
    act(() => {
      vi.advanceTimersByTime(1000);
    });

    const touchMove = new Event("touchmove", {
      bubbles: true,
      cancelable: true,
    });
    grid.dispatchEvent(touchMove);
    expect(touchMove.defaultPrevented).toBe(false);
    expect(selection()).toEqual([]);
    expect(screen.queryByRole("toolbar")).toBeNull();

    dispatchPointer(first, "pointerup", {
      pointerType: "touch",
      clientX: 74,
      clientY: 180,
    });
  });

  it("keeps painting when a thumbnail loses pointer capture so a virtualized anchor can unmount", () => {
    vi.useFakeTimers();
    resetPageStore(Array.from({ length: 12 }, (_, index) => index + 1));
    render(<PageView pageKey="test" />);
    const anchor = getFileItem(1);

    dispatchPointer(anchor, "pointerdown", {
      pointerType: "touch",
      ...cellPoint(0),
    });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    dispatchPointer(anchor, "pointermove", {
      pointerType: "touch",
      ...cellPoint(1),
    });
    expect(selection()).toEqual([1, 2]);

    const lostCapture = new Event("lostpointercapture", { bubbles: true });
    Object.defineProperty(lostCapture, "pointerId", { value: 1 });
    anchor.dispatchEvent(lostCapture);

    dispatchPointer(anchor, "pointermove", {
      pointerType: "touch",
      ...cellPoint(2),
    });
    expect(selection()).toEqual([1, 2, 3]);

    dispatchPointer(anchor, "pointerup", {
      pointerType: "touch",
      ...cellPoint(2),
    });
  });

  it("ends an armed drag and releases scroll blocking if the grid loses pointer capture", () => {
    vi.useFakeTimers();
    render(<PageView pageKey="test" />);
    const grid = document.querySelector(".files-grid") as HTMLDivElement;
    const anchor = getFileItem(1);

    dispatchPointer(anchor, "pointerdown", {
      pointerType: "touch",
      ...cellPoint(0),
    });
    act(() => {
      vi.advanceTimersByTime(500);
    });

    const beforeLoss = new Event("touchmove", {
      bubbles: true,
      cancelable: true,
    });
    grid.dispatchEvent(beforeLoss);
    expect(beforeLoss.defaultPrevented).toBe(true);

    const lostCapture = new Event("lostpointercapture", { bubbles: true });
    Object.defineProperty(lostCapture, "pointerId", { value: 1 });
    act(() => {
      grid.dispatchEvent(lostCapture);
    });

    const afterLoss = new Event("touchmove", {
      bubbles: true,
      cancelable: true,
    });
    grid.dispatchEvent(afterLoss);
    expect(afterLoss.defaultPrevented).toBe(false);

    dispatchPointer(anchor, "pointermove", {
      pointerType: "touch",
      ...cellPoint(1),
    });
    expect(selection()).toEqual([1]);
  });

  it("clears an armed gesture on touchcancel so scrolling cannot stay blocked", () => {
    vi.useFakeTimers();
    render(<PageView pageKey="test" />);
    const grid = document.querySelector(".files-grid") as HTMLDivElement;
    const anchor = getFileItem(1);

    dispatchPointer(anchor, "pointerdown", {
      pointerType: "touch",
      ...cellPoint(0),
    });
    act(() => {
      vi.advanceTimersByTime(500);
    });

    const beforeCancel = new Event("touchmove", {
      bubbles: true,
      cancelable: true,
    });
    grid.dispatchEvent(beforeCancel);
    expect(beforeCancel.defaultPrevented).toBe(true);

    const touchCancel = new Event("touchcancel", {
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(touchCancel, "touches", { value: [] });
    act(() => {
      grid.dispatchEvent(touchCancel);
    });

    const afterCancel = new Event("touchmove", {
      bubbles: true,
      cancelable: true,
    });
    grid.dispatchEvent(afterCancel);
    expect(afterCancel.defaultPrevented).toBe(false);

    dispatchPointer(anchor, "pointermove", {
      pointerType: "touch",
      ...cellPoint(1),
    });
    expect(selection()).toEqual([1]);
  });

  it("removes the grid touchmove blocker when unmounted", () => {
    vi.useFakeTimers();
    const { unmount } = render(<PageView pageKey="test" />);
    const grid = document.querySelector(".files-grid") as HTMLDivElement;
    const anchor = getFileItem(1);

    dispatchPointer(anchor, "pointerdown", {
      pointerType: "touch",
      ...cellPoint(0),
    });
    act(() => {
      vi.advanceTimersByTime(500);
    });

    const armedMove = new Event("touchmove", {
      bubbles: true,
      cancelable: true,
    });
    grid.dispatchEvent(armedMove);
    expect(armedMove.defaultPrevented).toBe(true);

    unmount();

    const afterUnmount = new Event("touchmove", {
      bubbles: true,
      cancelable: true,
    });
    grid.dispatchEvent(afterUnmount);
    expect(afterUnmount.defaultPrevented).toBe(false);
  });

  it("auto-scrolls near the bottom edge and selects across screenfuls", () => {
    vi.useFakeTimers();
    const frames: FrameRequestCallback[] = [];
    const requestAnimationFrameMock = vi.fn(
      (callback: FrameRequestCallback) => {
        frames.push(callback);
        return frames.length;
      },
    );
    vi.stubGlobal("requestAnimationFrame", requestAnimationFrameMock);
    vi.stubGlobal("cancelAnimationFrame", vi.fn());

    const fileCount = 18;
    resetPageStore(Array.from({ length: fileCount }, (_, index) => index + 1));
    render(<PageView pageKey="test" />);
    const grid = document.querySelector(".files-grid") as HTMLDivElement;
    let scrollTop = 0;
    // 6 rows of 100px cells with 16px gaps/padding: 712px tall content in a
    // 240px viewport, so selection must auto-scroll to reach the bottom rows.
    Object.defineProperty(grid, "scrollTop", {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = value;
      },
    });
    Object.defineProperty(grid, "scrollHeight", {
      configurable: true,
      value: 712,
    });
    Object.defineProperty(grid, "clientHeight", {
      configurable: true,
      value: 240,
    });
    grid.getBoundingClientRect = () =>
      ({
        top: 0,
        bottom: 240,
        left: 0,
        right: 448,
        width: 448,
        height: 240,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;
    const setPointerCapture = vi.fn();
    Object.defineProperty(grid, "setPointerCapture", {
      configurable: true,
      value: setPointerCapture,
    });
    Object.defineProperty(grid, "hasPointerCapture", {
      configurable: true,
      value: () => false,
    });
    Object.defineProperty(grid, "releasePointerCapture", {
      configurable: true,
      value: vi.fn(),
    });

    const anchor = getFileItem(1);
    dispatchPointer(anchor, "pointerdown", {
      pointerType: "touch",
      ...cellPoint(0),
    });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(setPointerCapture).toHaveBeenCalledWith(1);

    // Drag to the bottom-right edge and hold without further pointer moves.
    dispatchPointer(anchor, "pointermove", {
      pointerType: "touch",
      clientX: 306,
      clientY: 235,
    });

    // Advance animation frames until every row has scrolled under the finger.
    act(() => {
      for (let frame = 0; frame < 40 && frames.length > 0; frame += 1) {
        const pending = frames.splice(0);
        for (const callback of pending) {
          callback(frame * 16);
        }
      }
    });

    expect(scrollTop).toBe(712 - 240);
    expect(selection()).toEqual(
      Array.from({ length: fileCount }, (_, index) => index + 1),
    );
    expect(getFileItem(fileCount)).toHaveClass("file-item-touch-selected");

    const frameCallsBeforeRelease = requestAnimationFrameMock.mock.calls.length;
    dispatchPointer(anchor, "pointerup", {
      pointerType: "touch",
      clientX: 306,
      clientY: 235,
    });
    const staleFrames = frames.splice(0);
    act(() => {
      for (const callback of staleFrames) {
        callback(1000);
      }
    });
    expect(requestAnimationFrameMock.mock.calls.length).toBe(
      frameCallsBeforeRelease,
    );
    expect(scrollTop).toBe(712 - 240);
  });

  it("auto-scrolls near the top edge and selects back toward earlier rows", () => {
    vi.useFakeTimers();
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal(
      "requestAnimationFrame",
      vi.fn((callback: FrameRequestCallback) => {
        frames.push(callback);
        return frames.length;
      }),
    );
    vi.stubGlobal("cancelAnimationFrame", vi.fn());

    const fileCount = 18;
    resetPageStore(Array.from({ length: fileCount }, (_, index) => index + 1));
    render(<PageView pageKey="test" />);
    const grid = document.querySelector(".files-grid") as HTMLDivElement;
    let scrollTop = 400;
    Object.defineProperty(grid, "scrollTop", {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = value;
      },
    });
    Object.defineProperty(grid, "scrollHeight", {
      configurable: true,
      value: 712,
    });
    Object.defineProperty(grid, "clientHeight", {
      configurable: true,
      value: 240,
    });
    grid.getBoundingClientRect = () =>
      ({
        top: 0,
        bottom: 240,
        left: 0,
        right: 448,
        width: 448,
        height: 240,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;
    Object.defineProperty(grid, "setPointerCapture", {
      configurable: true,
      value: vi.fn(),
    });
    Object.defineProperty(grid, "hasPointerCapture", {
      configurable: true,
      value: () => false,
    });
    Object.defineProperty(grid, "releasePointerCapture", {
      configurable: true,
      value: vi.fn(),
    });

    // File 13 is row 4, visible at scrollTop 400 around clientY 130.
    const anchor = getFileItem(13);
    dispatchPointer(anchor, "pointerdown", {
      pointerType: "touch",
      clientX: 74,
      clientY: 130,
    });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    dispatchPointer(anchor, "pointermove", {
      pointerType: "touch",
      clientX: 74,
      clientY: 5,
    });

    act(() => {
      for (let frame = 0; frame < 40 && frames.length > 0; frame += 1) {
        const pending = frames.splice(0);
        for (const callback of pending) {
          callback(frame * 16);
        }
      }
    });

    expect(scrollTop).toBe(0);
    expect(selection()).toEqual(
      Array.from({ length: 13 }, (_, index) => index + 1),
    );
    expect(getFileItem(1)).toHaveClass("file-item-touch-selected");

    dispatchPointer(anchor, "pointerup", {
      pointerType: "touch",
      clientX: 74,
      clientY: 5,
    });
  });

  it("does not paint while the context menu is open", () => {
    vi.useFakeTimers();
    render(<PageView pageKey="test" />);
    const first = getFileItem(1);

    dispatchPointer(first, "pointerdown", {
      pointerType: "touch",
      clientX: 100,
      clientY: 10,
    });
    act(() => {
      vi.advanceTimersByTime(500);
    });

    act(() => {
      useContextMenuStore.getState().actions.openMenu({ x: 0, y: 0 }, []);
    });

    dispatchPointer(first, "pointermove", {
      pointerType: "touch",
      clientX: 200,
      clientY: 10,
    });
    expect(selection()).toEqual([1]);
  });
});

describe("getEdgeScrollSpeed", () => {
  it("does not scroll away from the edges", () => {
    expect(getEdgeScrollSpeed(300, 0, 600)).toBe(0);
  });

  it("treats the threshold boundaries as no scroll", () => {
    expect(getEdgeScrollSpeed(48, 0, 600)).toBe(0);
    expect(getEdgeScrollSpeed(552, 0, 600)).toBe(0);
  });

  it("scrolls up near the top and down near the bottom", () => {
    expect(getEdgeScrollSpeed(10, 0, 600)).toBeLessThan(0);
    expect(getEdgeScrollSpeed(590, 0, 600)).toBeGreaterThan(0);
  });

  it("ramps up to the maximum speed at an edge", () => {
    expect(getEdgeScrollSpeed(-20, 0, 600)).toBe(-TOUCH_DRAG_EDGE_MAX_SPEED);
    expect(getEdgeScrollSpeed(620, 0, 600)).toBe(TOUCH_DRAG_EDGE_MAX_SPEED);
  });
});

describe("PageView Archive/Delete filter scope", () => {
  beforeEach(() => {
    filterState.fileIds = [];
    filterState.excludedCount = 0;
    resetPageStore();
    useContextMenuStore.getState().actions.closeMenu();
  });

  afterEach(() => {
    act(() => {
      useContextMenuStore.getState().actions.closeMenu();
    });
  });

  function openFileMenu(fileId: number) {
    const item = getFileItem(fileId);
    dispatchPointer(item, "pointerdown", { pointerType: "mouse", button: 2 });
    fireEvent.contextMenu(item, { clientX: 20, clientY: 20 });
    return useContextMenuStore.getState().items;
  }

  it("filters only the selection from the selection-based entry", async () => {
    render(<PageView pageKey="test" />);
    const items = openFileMenu(2);
    expect(selection()).toEqual([2]);

    const entry = items.find((item) => item.id === "archive-delete-filter");
    await act(async () => {
      entry?.onClick?.();
    });

    await waitFor(() => expect(filterState.fileIds).toEqual([2]));
  });

  it("filters every file on the page when nothing is selected", async () => {
    render(<PageView pageKey="test" />);
    const grid = document.querySelector(".files-grid");
    if (!(grid instanceof Element)) throw new Error("grid not found");
    dispatchPointer(grid, "pointerdown", { pointerType: "mouse", button: 2 });
    fireEvent.contextMenu(grid, { clientX: 20, clientY: 20 });

    const items = useContextMenuStore.getState().items;
    expect(items.some((item) => item.id === "archive-delete-filter-page")).toBe(
      false,
    );
    const entry = items.find((item) => item.id === "archive-delete-filter");
    await act(async () => {
      entry?.onClick?.();
    });

    await waitFor(() =>
      expect(filterState.fileIds).toEqual([1, 2, 3, 4, 5, 6]),
    );
  });

  it("limits a whole-page filter to files whose metadata is loaded", async () => {
    usePageStore.setState({
      loadedFiles: [
        {
          file_id: 1,
          hash: "hash-1",
          is_local: true,
          is_trashed: false,
        },
        {
          file_id: 2,
          hash: "hash-2",
          is_local: true,
          is_trashed: false,
        },
      ],
    });

    render(<PageView pageKey="test" />);
    const grid = document.querySelector(".files-grid");
    if (!(grid instanceof Element)) throw new Error("grid not found");
    dispatchPointer(grid, "pointerdown", { pointerType: "mouse", button: 2 });
    fireEvent.contextMenu(grid, { clientX: 20, clientY: 20 });

    const entry = useContextMenuStore
      .getState()
      .items.find((item) => item.id === "archive-delete-filter");
    await act(async () => {
      entry?.onClick?.();
    });

    await waitFor(() => expect(filterState.fileIds).toEqual([1, 2]));
    expect(filterState.excludedCount).toBe(4);
  });
});

describe("PageView relationship menu", () => {
  beforeEach(() => {
    resetPageStore();
    useContextMenuStore.getState().actions.closeMenu();
    vi.clearAllMocks();
  });

  afterEach(() => {
    act(() => {
      useContextMenuStore.getState().actions.closeMenu();
    });
  });

  function openFileMenu(fileId: number) {
    const item = getFileItem(fileId);
    dispatchPointer(item, "pointerdown", { pointerType: "mouse", button: 2 });
    fireEvent.contextMenu(item, { clientX: 20, clientY: 20 });
    return useContextMenuStore.getState().items;
  }

  function getRelationshipsMenu(items: ReturnType<typeof openFileMenu>) {
    return items.find((item) => item.id === "relationship-menu")?.items ?? [];
  }

  function getSetRelationshipMenu(items: ReturnType<typeof openFileMenu>) {
    return getRelationshipsMenu(items).find(
      (item) => item.id === "set-relationship",
    );
  }

  it("offers all relationship actions for a multi-file selection", () => {
    render(<PageView pageKey="test" />);
    act(() => {
      usePageStore.getState().actions.setSelectedFiles("test", [1, 2, 3]);
    });

    const items = openFileMenu(2);
    const setRelationship = getSetRelationshipMenu(items);

    expect(setRelationship?.items?.map((item) => item.id)).toEqual([
      "relationship-better",
      "relationship-same-quality",
      "relationship-alternates",
    ]);
    expect(
      getRelationshipsMenu(items).some((item) => item.id === "set-king"),
    ).toBe(true);
  });

  it("dispatches the matching action for each relationship menu item", async () => {
    render(<PageView pageKey="test" />);
    act(() => {
      usePageStore.getState().actions.setSelectedFiles("test", [1, 2, 3]);
    });

    const items = openFileMenu(2);
    const setRelationship = getSetRelationshipMenu(items);

    for (const id of [
      "relationship-better",
      "relationship-same-quality",
      "relationship-alternates",
    ]) {
      const entry = setRelationship?.items?.find((item) => item.id === id);
      await act(async () => {
        entry?.onClick?.();
      });
    }

    const king = getRelationshipsMenu(items).find(
      (item) => item.id === "set-king",
    );
    await act(async () => {
      king?.onClick?.();
    });

    const actions = usePageStore.getState().actions;
    expect(actions.markActiveFileAsBetter).toHaveBeenCalledTimes(1);
    expect(actions.markActiveFileAsSameQuality).toHaveBeenCalledTimes(1);
    expect(actions.markSelectedFilesAsAlternates).toHaveBeenCalledTimes(1);
    expect(actions.markActiveFileAsKing).toHaveBeenCalledTimes(1);
  });

  function getViewRelatedItem(
    items: ReturnType<typeof openFileMenu>,
    id: string,
  ) {
    return getRelationshipsMenu(items)
      .find((item) => item.id === "view-related")
      ?.items?.find((item) => item.id === id);
  }

  it("offers a view item for each relationship type", () => {
    render(<PageView pageKey="test" />);

    const items = openFileMenu(2);
    const viewRelated = getRelationshipsMenu(items).find(
      (item) => item.id === "view-related",
    );

    expect(viewRelated?.items?.map((item) => item.id)).toEqual([
      "view-duplicates",
      "view-alternates",
      "view-false-positives",
      "view-potential-duplicates",
    ]);
  });

  it("opens the focused file's alternates in a new page", async () => {
    const getFileRelationships = vi
      .spyOn(client, "getFileRelationships")
      .mockResolvedValue({
        file_relationships: {
          "hash-2": {
            is_king: true,
            king: "hash-2",
            king_is_on_file_domain: true,
            king_is_local: true,
            "3": ["hash-5", "hash-6"],
          },
        },
      });
    const getFileIdsByHashes = vi
      .spyOn(client, "getFileIdsByHashes")
      .mockResolvedValue({
        version: 1,
        hydrus_version: 1,
        services: {},
        metadata: [
          { file_id: 5, hash: "hash-5" },
          { file_id: 6, hash: "hash-6" },
        ],
      });

    try {
      render(<PageView pageKey="test" />);
      const items = openFileMenu(2);
      await act(async () => {
        getViewRelatedItem(items, "view-alternates")?.onClick?.();
      });

      const actions = usePageStore.getState().actions;
      await waitFor(() =>
        expect(actions.addVirtualPage).toHaveBeenCalledWith(
          expect.any(String),
          { name: "alternates (2)", fileIds: [5, 6] },
        ),
      );
      expect(getFileRelationships).toHaveBeenCalledWith({ file_id: 2 });
      expect(getFileIdsByHashes).toHaveBeenCalledWith(["hash-5", "hash-6"]);
      expect(actions.setPage).toHaveBeenCalledWith(
        expect.any(String),
        "virtual",
      );
    } finally {
      getFileRelationships.mockRestore();
      getFileIdsByHashes.mockRestore();
    }
  });

  it("reports when the focused file has none of the chosen relationship", async () => {
    const getFileRelationships = vi
      .spyOn(client, "getFileRelationships")
      .mockResolvedValue({
        file_relationships: {
          "hash-2": {
            is_king: true,
            king: "hash-2",
            king_is_on_file_domain: true,
            king_is_local: true,
          },
        },
      });

    try {
      render(<PageView pageKey="test" />);
      const items = openFileMenu(2);
      await act(async () => {
        getViewRelatedItem(items, "view-duplicates")?.onClick?.();
      });

      await waitFor(() =>
        expect(toastState.addToast).toHaveBeenCalledWith(
          "This file has no duplicates.",
          "info",
        ),
      );
      expect(usePageStore.getState().actions.addVirtualPage).not.toBeCalled();
    } finally {
      getFileRelationships.mockRestore();
    }
  });
});

describe("PageView file locations menu", () => {
  const localDomain = (name: string) => ({
    name,
    type: ServiceType.LOCAL_FILE_DOMAIN,
    type_pretty: "local file domain",
  });
  const locationsByFile: Record<number, string[]> = {
    1: ["library"],
    2: ["work"],
    3: ["library", "work"],
  };

  const withLocations = (file: FileMetadata): FileMetadata => {
    const keys = locationsByFile[file.file_id] ?? [];
    return {
      ...file,
      file_services: {
        current: Object.fromEntries(keys.map((key) => [key, {}])),
      },
    };
  };

  beforeEach(() => {
    resetPageStore();
    useServicesStore.setState({
      services: {
        library: localDomain("Library"),
        work: localDomain("Work"),
        reference: localDomain("Reference"),
      },
    });
    usePageStore.setState((state) => ({
      loadedFiles: state.loadedFiles.map(withLocations),
    }));
    useContextMenuStore.getState().actions.closeMenu();
    vi.clearAllMocks();
  });

  afterEach(() => {
    act(() => {
      useContextMenuStore.getState().actions.closeMenu();
    });
    useServicesStore.setState({ services: {} });
    vi.restoreAllMocks();
  });

  function openFileMenu(fileId: number) {
    const item = getFileItem(fileId);
    dispatchPointer(item, "pointerdown", { pointerType: "mouse", button: 2 });
    fireEvent.contextMenu(item, { clientX: 20, clientY: 20 });
    return useContextMenuStore.getState().items;
  }

  it("offers move pairs based on current memberships and distinguishes strict moves", () => {
    render(<PageView pageKey="test" />);
    act(() => {
      usePageStore.getState().actions.setSelectedFiles("test", [1, 3, 5]);
    });

    const locations = openFileMenu(3).find(
      (item) => item.id === "file-locations",
    );
    const actions = locations?.items;
    expect(
      actions
        ?.find((item) => item.id === "currently-in")
        ?.items?.map((item) => item.label),
    ).toEqual(["Library (2)", "Work (1)"]);
    expect(actions?.find((item) => item.id === "move")?.items).toContainEqual(
      expect.objectContaining({
        label: "from Library to Work (2)",
        description:
          "Add the files to the destination and delete from the source. Works when files are already in the destination.",
      }),
    );
    expect(actions).toContainEqual(
      expect.objectContaining({
        label: "Move (strict) from Library to Work (1)",
      }),
    );
  });

  it("moves only the right-clicked file and uses its actual source domain", async () => {
    const getMetadata = vi
      .spyOn(client, "getFileMetadata")
      .mockImplementation(async (fileIds) => ({
        version: 1,
        hydrus_version: 1,
        metadata: fileIds.map((file_id) => ({
          file_id,
          hash: `hash-${file_id}`,
          file_services: {
            current:
              vi.mocked(client.migrateFiles).mock.calls.length > 0
                ? { work: {}, library: {} }
                : { work: {} },
          },
        })),
      }));
    render(<PageView pageKey="test" />);
    act(() => {
      usePageStore.getState().actions.setSelectedFiles("test", [1, 3]);
    });

    const locations = openFileMenu(2).find(
      (item) => item.id === "file-locations",
    );
    const move = locations?.items
      ?.find((item) => item.id === "move")
      ?.items?.find((item) => item.label === "from Work to Library");
    expect(move).toBeDefined();
    await act(async () => {
      move?.onClick?.();
    });
    expect(screen.getByText("Move 1 file from Work to Library?")).toBeVisible();
    expect(client.deleteFiles).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Move" }));
    await waitFor(() =>
      expect(client.deleteFiles).toHaveBeenCalledWith({
        file_ids: [2],
        file_service_key: "work",
      }),
    );
    expect(client.migrateFiles).toHaveBeenCalledWith({
      file_ids: [2],
      file_service_key: "library",
    });
    expect(getMetadata).toHaveBeenCalledWith([2]);
    expect(usePageStore.getState().selectedFilesByPage["test"]).toEqual([2]);
  });

  it("deletes from the named domain only and warns when files will go to trash", async () => {
    vi.spyOn(client, "getFileMetadata").mockImplementation(async (fileIds) => ({
      version: 1,
      hydrus_version: 1,
      metadata: fileIds.map((file_id) =>
        withLocations({ file_id, hash: `hash-${file_id}` }),
      ),
    }));
    render(<PageView pageKey="test" />);
    act(() => {
      usePageStore.getState().actions.setSelectedFiles("test", [1, 2, 3]);
    });

    const deleteFromLibrary = openFileMenu(1)
      .find((item) => item.label === "Delete from")
      ?.items?.find((item) => item.label === "Library (2)");
    expect(deleteFromLibrary).toBeDefined();
    await act(async () => {
      deleteFromLibrary?.onClick?.();
    });
    expect(
      screen.getByText("Delete 2 files from Library? 1 file will go to trash."),
    ).toBeVisible();
    expect(client.deleteFiles).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() =>
      expect(client.deleteFiles).toHaveBeenCalledExactlyOnceWith({
        file_ids: [1, 3],
        file_service_key: "library",
      }),
    );
  });
});
