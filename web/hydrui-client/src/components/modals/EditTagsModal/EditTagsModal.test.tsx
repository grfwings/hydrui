import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FileMetadata } from "@/api/types";
import { ContentUpdateAction } from "@/constants/contentUpdates";
import { ServiceType } from "@/constants/services";
import { useModelMetaStore } from "@/store/modelMetaStore";
import { useServicesStore } from "@/store/servicesStore";
import { useToastStore } from "@/store/toastStore";
import { useUIStateStore } from "@/store/uiStateStore";
import { type AutotagWorker } from "@/utils/autotag/worker";

import EditTagsModal from "./EditTagsModal";

const SERVICE_KEY = "my-tags";

const mocks = vi.hoisted(() => ({
  editTags: vi.fn(),
  refreshFileMetadata: vi.fn(),
  rasterize: vi.fn(),
  getFileUrl: vi.fn((fileId: number) => `http://test/file/${fileId}`),
  renderedFileIds: [] as number[],
}));

vi.mock("focus-trap-react", () => ({
  FocusTrap: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock("@/store/apiStore", () => ({
  client: {
    editTags: mocks.editTags,
    getFileUrl: mocks.getFileUrl,
    searchTags: vi.fn(),
  },
  useApiStore: {
    subscribe: () => () => {},
  },
}));

vi.mock("@/store/pageStore", () => ({
  usePageActions: () => ({
    refreshFileMetadata: mocks.refreshFileMetadata,
  }),
}));

vi.mock("@/file/renderers", () => ({
  renderDispatch: (file: { file_id: number }) => {
    mocks.renderedFileIds.push(file.file_id);
    return { rasterize: mocks.rasterize };
  },
}));

const worker = {
  loadModel: vi.fn(async () => {}),
  processImage: vi.fn(),
  release: vi.fn(),
};

function makeFile(fileId: number, tags: string[] = []): FileMetadata {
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

function renderModal(activeFileId: number, files: FileMetadata[]) {
  return render(
    <EditTagsModal
      files={files}
      activeFileId={activeFileId}
      onClose={() => {}}
    />,
  );
}

function tagRow(tag: string) {
  const label = screen.getByText(tag);
  const row = label.closest(".edit-tags-modal-tag-item");
  if (!(row instanceof HTMLElement)) {
    throw new Error(`Tag row not found for ${tag}.`);
  }
  return within(row);
}

async function processAutotag() {
  fireEvent.click(screen.getByRole("button", { name: "Autotag" }));
  fireEvent.click(screen.getByRole("button", { name: "Process" }));
  await waitFor(() =>
    expect(useToastStore.getState().actions.addToast).toHaveBeenCalledWith(
      expect.stringContaining("Autotag request succeeded:"),
      "success",
    ),
  );
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Save Changes" })).toBeEnabled(),
  );
}

async function saveChanges() {
  fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
  await waitFor(() => expect(mocks.editTags).toHaveBeenCalled());
}

describe("EditTagsModal autotag scope", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.renderedFileIds.length = 0;
    mocks.editTags.mockResolvedValue(undefined);
    mocks.refreshFileMetadata.mockResolvedValue(undefined);
    mocks.rasterize.mockResolvedValue({ close: vi.fn() });
    worker.processImage.mockReset();
    worker.release.mockReset();

    useServicesStore.setState({
      services: {
        [SERVICE_KEY]: {
          name: "My Tags",
          type: ServiceType.LOCAL_TAG,
          type_pretty: "local tag service",
        },
      },
    });
    useUIStateStore.setState({
      autotagModel: "test-model",
      autotagThreshold: 0.85,
      autotagOverrideThreshold: false,
      lastActiveTagService: SERVICE_KEY,
    });
    useModelMetaStore.setState({
      tagModels: {
        "test-model": {
          name: "test-model",
          type: "roost",
          url: "http://127.0.0.1:21911",
        },
      },
      tagModelNames: ["test-model"],
    });
    vi.spyOn(
      useModelMetaStore.getState().actions,
      "loadTagModel",
    ).mockResolvedValue(worker as AutotagWorker);
    vi.spyOn(useToastStore.getState().actions, "addToast");
    useToastStore.setState({ toasts: [] });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("autotags the focused file and saves its tags only to that file", async () => {
    worker.processImage.mockResolvedValue({
      tagResults: [
        { name: "cat", confidence: 0.99 },
        { name: "dog", confidence: 0.9 },
      ],
    });
    renderModal(2, [makeFile(1), makeFile(2), makeFile(3)]);

    await processAutotag();

    expect(mocks.renderedFileIds).toEqual([2]);
    expect(mocks.rasterize).toHaveBeenCalledTimes(1);
    const [url, file] = mocks.rasterize.mock.calls[0]!;
    expect(String(url)).toContain("/file/2");
    expect(file).toMatchObject({ file_id: 2 });

    await saveChanges();

    expect(mocks.editTags).toHaveBeenCalledTimes(1);
    expect(mocks.editTags).toHaveBeenCalledWith([2], {
      [SERVICE_KEY]: {
        [ContentUpdateAction.ADD]: ["cat", "dog"],
      },
    });
    expect(mocks.editTags).not.toHaveBeenCalledWith(
      [1, 2, 3],
      expect.anything(),
    );
    expect(mocks.refreshFileMetadata).toHaveBeenCalledWith([1, 2, 3]);
  });

  it("does not re-add tags the focused file already has", async () => {
    worker.processImage.mockResolvedValue({
      tagResults: [
        { name: "cat", confidence: 0.99 },
        { name: "dog", confidence: 0.9 },
      ],
    });
    renderModal(2, [makeFile(1), makeFile(2, ["cat"]), makeFile(3)]);

    await processAutotag();

    expect(useToastStore.getState().actions.addToast).toHaveBeenCalledWith(
      "Autotag request succeeded: 2 tags found (1 already set).",
      "success",
    );

    await saveChanges();

    expect(mocks.editTags).toHaveBeenCalledWith([2], {
      [SERVICE_KEY]: {
        [ContentUpdateAction.ADD]: ["dog"],
      },
    });
    expect(mocks.editTags).not.toHaveBeenCalledWith(
      [1, 2, 3],
      expect.anything(),
    );
  });

  it("upgrades a scoped autotag tag to all files when added manually", async () => {
    worker.processImage.mockResolvedValue({
      tagResults: [{ name: "cat", confidence: 0.99 }],
    });
    renderModal(2, [makeFile(1), makeFile(2), makeFile(3)]);

    await processAutotag();

    fireEvent.click(screen.getByRole("button", { name: "Edit Tags" }));
    fireEvent.click(screen.getByTitle("Add to all files"));

    await saveChanges();

    expect(mocks.editTags).toHaveBeenCalledTimes(1);
    expect(mocks.editTags).toHaveBeenCalledWith([1, 2, 3], {
      [SERVICE_KEY]: {
        [ContentUpdateAction.ADD]: ["cat"],
      },
    });
  });

  it("cancels a scoped autotag tag when it is removed from all files", async () => {
    worker.processImage.mockResolvedValue({
      tagResults: [{ name: "cat", confidence: 0.99 }],
    });
    renderModal(2, [makeFile(1), makeFile(2), makeFile(3)]);

    await processAutotag();

    fireEvent.click(screen.getByRole("button", { name: "Edit Tags" }));
    fireEvent.click(screen.getByTitle("Remove from all files"));

    expect(screen.getByRole("button", { name: "Save Changes" })).toBeDisabled();
    expect(mocks.editTags).not.toHaveBeenCalled();
  });

  it("still applies manual edits to every selected file", async () => {
    renderModal(2, [makeFile(1, ["cat"]), makeFile(2), makeFile(3)]);

    fireEvent.click(screen.getByTitle("Add to all files"));

    await saveChanges();

    expect(mocks.editTags).toHaveBeenCalledTimes(1);
    expect(mocks.editTags).toHaveBeenCalledWith([1, 2, 3], {
      [SERVICE_KEY]: {
        [ContentUpdateAction.ADD]: ["cat"],
      },
    });
    expect(mocks.refreshFileMetadata).toHaveBeenCalledWith([1, 2, 3]);
  });

  it("counts a scoped add once for the focused file", async () => {
    worker.processImage.mockResolvedValue({
      tagResults: [
        { name: "cat", confidence: 0.99 },
        { name: "dog", confidence: 0.9 },
      ],
    });
    renderModal(2, [
      makeFile(1, ["cat", "dog"]),
      makeFile(2, ["cat"]),
      makeFile(3, ["cat"]),
    ]);

    await processAutotag();

    fireEvent.click(screen.getByRole("button", { name: "Edit Tags" }));

    await waitFor(() =>
      expect(tagRow("dog").getByText("2/3")).toHaveAttribute(
        "title",
        "Added to the focused file only",
      ),
    );
    expect(tagRow("cat").getByText("3/3")).not.toHaveAttribute("title");
  });
});
