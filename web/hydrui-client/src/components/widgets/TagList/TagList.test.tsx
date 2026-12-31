import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FileMetadata } from "@/api/types";
import { ContentUpdateAction } from "@/constants/contentUpdates";
import { ServiceType } from "@/constants/services";
import { usePageStore } from "@/store/pageStore";
import { usePreferencesStore } from "@/store/preferencesStore";
import { useServicesStore } from "@/store/servicesStore";
import { useUIStateStore } from "@/store/uiStateStore";
import {
  namespaceFilterToSelectValue,
  selectValueToNamespaceFilter,
} from "@/utils/tagNamespaces";

import TagList from "./TagList";

const SERVICE_KEY = "my-tags";

const mocks = vi.hoisted(() => ({
  setPage: vi.fn(),
  setSelectedFiles: vi.fn(),
  addVirtualPage: vi.fn(),
  refreshFileMetadata: vi.fn(),
}));

vi.mock("@/store/apiStore", () => ({
  client: {
    editTags: vi.fn(),
  },
  useApiStore: {
    subscribe: () => () => {},
  },
}));

vi.mock("@/store/pageStore", async () => {
  const { create } = await import("zustand");

  const actions = {
    setPage: mocks.setPage,
    setSelectedFiles: mocks.setSelectedFiles,
    addVirtualPage: mocks.addVirtualPage,
    refreshFileMetadata: mocks.refreshFileMetadata,
  };

  interface MockPageState {
    selectedFilesByPage: Record<string, number[]>;
    activePageKey: string;
    loadedFiles: FileMetadata[];
    isLoadingFiles: boolean;
    isLoadingPaused: boolean;
    loadedFileCount: number;
    pageType: string;
    actions: typeof actions;
  }

  const usePageStore = create<MockPageState>(() => ({
    selectedFilesByPage: {},
    activePageKey: "test-page",
    loadedFiles: [],
    isLoadingFiles: false,
    isLoadingPaused: false,
    loadedFileCount: 0,
    pageType: "hydrui",
    actions,
  }));

  return {
    SEARCH_PAGE_KEY: "search",
    usePageStore,
    usePageActions: () => actions,
  };
});

vi.mock("@/store/searchStore", () => ({
  useSearchStore: () => ({
    actions: { addSearchTag: vi.fn() },
    searchTags: [],
  }),
}));

function makeFile(fileId: number, tags: string[]): FileMetadata {
  return {
    file_id: fileId,
    hash: `hash-${fileId}`,
    mime: "image/png",
    tags: {
      [SERVICE_KEY]: {
        storage_tags: { [ContentUpdateAction.ADD]: tags },
        display_tags: { [ContentUpdateAction.ADD]: tags },
      },
    },
  };
}

function setLoadedFiles(files: FileMetadata[]) {
  act(() => {
    usePageStore.setState({
      loadedFiles: files,
      loadedFileCount: files.length,
    });
  });
}

function getNamespaceSelect(): HTMLSelectElement {
  const select = screen.getByLabelText("Tag namespace");
  if (!(select instanceof HTMLSelectElement)) {
    throw new Error("Namespace select not found.");
  }
  return select;
}

function selectNamespace(filter: string | null) {
  fireEvent.change(getNamespaceSelect(), {
    target: { value: namespaceFilterToSelectValue(filter) },
  });
}

function renderedTagNames() {
  return Array.from(document.querySelectorAll(".tag-list-entry .tag-name")).map(
    (element) => element.textContent,
  );
}

describe("TagList namespace filter", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useServicesStore.setState({
      services: {
        [SERVICE_KEY]: {
          name: "My Tags",
          type: ServiceType.LOCAL_TAG,
          type_pretty: "local tag service",
        },
      },
    });
    usePreferencesStore.setState({ useVirtualViewport: false });
    useUIStateStore.setState({
      tagNamespaceFilter: null,
      lastActiveTagService: null,
    });
    usePageStore.setState({
      activePageKey: "test-page",
      selectedFilesByPage: {},
      loadedFiles: [
        makeFile(1, ["character:alice", "cat"]),
        makeFile(2, ["character:bob", "character:carol"]),
        makeFile(3, ["series:foo"]),
      ],
      loadedFileCount: 3,
      isLoadingFiles: false,
      isLoadingPaused: false,
      pageType: "hydrus",
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("lists sorted namespace options and filters visible tags", async () => {
    render(<TagList />);

    await waitFor(() =>
      expect(renderedTagNames()).toContain("character:alice"),
    );

    const select = getNamespaceSelect();
    expect(
      Array.from(select.options).map((option) => option.textContent),
    ).toEqual(["All namespaces", "No namespace", "character:", "series:"]);
    expect(renderedTagNames().sort()).toEqual(
      [
        "cat",
        "character:alice",
        "character:bob",
        "character:carol",
        "series:foo",
      ].sort(),
    );

    selectNamespace("character");

    await waitFor(() =>
      expect(renderedTagNames().sort()).toEqual([
        "character:alice",
        "character:bob",
        "character:carol",
      ]),
    );
    expect(useUIStateStore.getState().tagNamespaceFilter).toBe("character");

    selectNamespace("");

    await waitFor(() => expect(renderedTagNames()).toEqual(["cat"]));
    expect(useUIStateStore.getState().tagNamespaceFilter).toBe("");

    selectNamespace("missing");

    await waitFor(() =>
      expect(useUIStateStore.getState().tagNamespaceFilter).toBeNull(),
    );
    expect(renderedTagNames().sort()).toEqual(
      [
        "cat",
        "character:alice",
        "character:bob",
        "character:carol",
        "series:foo",
      ].sort(),
    );
  });

  it("persists the selected namespace across remounts", async () => {
    const { unmount } = render(<TagList />);

    await waitFor(() =>
      expect(renderedTagNames()).toContain("character:alice"),
    );
    selectNamespace("character");
    await waitFor(() => expect(renderedTagNames()).not.toContain("cat"));

    unmount();
    render(<TagList />);

    await waitFor(() =>
      expect(renderedTagNames().sort()).toEqual([
        "character:alice",
        "character:bob",
        "character:carol",
      ]),
    );
    expect(getNamespaceSelect().value).toBe(
      namespaceFilterToSelectValue("character"),
    );
  });

  it("resets the namespace filter when the namespace disappears", async () => {
    render(<TagList />);

    await waitFor(() =>
      expect(renderedTagNames()).toContain("character:alice"),
    );
    selectNamespace("character");
    await waitFor(() =>
      expect(useUIStateStore.getState().tagNamespaceFilter).toBe("character"),
    );

    setLoadedFiles([
      makeFile(1, ["creator:dave", "dog"]),
      makeFile(2, ["creator:eve"]),
    ]);

    await waitFor(() =>
      expect(useUIStateStore.getState().tagNamespaceFilter).toBeNull(),
    );
    await waitFor(() =>
      expect(renderedTagNames().sort()).toEqual(
        ["creator:dave", "creator:eve", "dog"].sort(),
      ),
    );
    expect(selectValueToNamespaceFilter(getNamespaceSelect().value)).toBeNull();
    expect(
      Array.from(getNamespaceSelect().options).map(
        (option) => option.textContent,
      ),
    ).toEqual(["All namespaces", "No namespace", "creator:"]);
  });

  it("range-selects only rows visible in the filtered namespace", async () => {
    render(<TagList />);

    await waitFor(() =>
      expect(renderedTagNames()).toContain("character:alice"),
    );
    selectNamespace("character");

    await waitFor(() =>
      expect(renderedTagNames().sort()).toEqual([
        "character:alice",
        "character:bob",
        "character:carol",
      ]),
    );

    fireEvent.click(screen.getByText("character:alice"), { shiftKey: true });
    fireEvent.click(screen.getByText("character:carol"), { shiftKey: true });

    const selectedRows = Array.from(
      document.querySelectorAll(".tag-list-entry.selected .tag-name"),
    ).map((element) => element.textContent);
    expect(selectedRows.sort()).toEqual([
      "character:alice",
      "character:bob",
      "character:carol",
    ]);
  });
});
