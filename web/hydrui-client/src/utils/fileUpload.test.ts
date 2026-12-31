import { beforeEach, describe, expect, it, vi } from "vitest";

import { UPLOADS_PAGE_KEY, uploadFiles } from "./fileUpload";

const mocks = vi.hoisted(() => ({
  uploadFile: vi.fn(),
  getFileIdsByHashes: vi.fn(),
  addToast: vi.fn(() => "upload-toast"),
  removeToast: vi.fn(),
  updateToastMessage: vi.fn(),
  updateToastProgress: vi.fn(),
  addVirtualPage: vi.fn(),
  updateVirtualPage: vi.fn(),
  setPage: vi.fn(),
  pageState: {
    virtualPages: {} as Record<string, { name: string; fileIds: number[] }>,
    virtualPageKeys: [] as string[],
  },
}));

vi.mock("@/store/apiStore", () => ({
  client: {
    uploadFile: mocks.uploadFile,
    getFileIdsByHashes: mocks.getFileIdsByHashes,
  },
}));

vi.mock("@/store/pageStore", () => ({
  usePageStore: {
    getState: () => ({
      virtualPages: mocks.pageState.virtualPages,
      virtualPageKeys: mocks.pageState.virtualPageKeys,
      actions: {
        addVirtualPage: mocks.addVirtualPage,
        updateVirtualPage: mocks.updateVirtualPage,
        setPage: mocks.setPage,
      },
    }),
  },
}));

vi.mock("@/store/toastStore", () => ({
  useToastStore: {
    getState: () => ({
      actions: {
        addToast: mocks.addToast,
        removeToast: mocks.removeToast,
        updateToastMessage: mocks.updateToastMessage,
        updateToastProgress: mocks.updateToastProgress,
      },
    }),
  },
}));

const photo = () =>
  new File(["image-bytes"], "photo.jpg", { type: "image/jpeg" });

const photoNamed = (name: string) =>
  new File(["image-bytes"], name, { type: "image/jpeg" });

describe("uploadFiles", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.addToast.mockReturnValue("upload-toast");
    mocks.uploadFile.mockResolvedValue({
      status: 1,
      hash: "abc123",
      note: "",
    });
    mocks.getFileIdsByHashes.mockResolvedValue({
      metadata: [{ file_id: 42, hash: "abc123" }],
    });
    mocks.addVirtualPage.mockImplementation(
      (key: string, page: { name: string; fileIds: number[] }) => {
        mocks.pageState.virtualPages[key] = page;
        mocks.pageState.virtualPageKeys.push(key);
      },
    );
    mocks.updateVirtualPage.mockImplementation(
      async (
        key: string,
        updates: Partial<{ name: string; fileIds: number[] }>,
      ) => {
        mocks.pageState.virtualPages[key] = {
          ...mocks.pageState.virtualPages[key]!,
          ...updates,
        };
      },
    );
    mocks.pageState.virtualPages = {};
    mocks.pageState.virtualPageKeys = [];
  });

  it("creates and reveals an Uploads page containing the uploaded file", async () => {
    await uploadFiles([photo()]);

    expect(mocks.uploadFile).toHaveBeenCalledWith(
      expect.any(File),
      expect.any(Function),
      expect.any(AbortSignal),
    );
    expect(mocks.addVirtualPage).toHaveBeenCalledWith(UPLOADS_PAGE_KEY, {
      name: "Uploads (1)",
      fileIds: [42],
    });
    expect(mocks.setPage).toHaveBeenCalledWith(UPLOADS_PAGE_KEY, "virtual");
    expect(mocks.addToast).toHaveBeenCalledWith(
      "Uploading (1/1)",
      "info",
      expect.objectContaining({ duration: false, progress: 0 }),
    );
    expect(mocks.addToast).toHaveBeenCalledWith("Uploaded 1 file", "success");
    expect(mocks.removeToast).toHaveBeenCalledWith("upload-toast");
    expect(mocks.updateToastProgress).toHaveBeenCalledWith("upload-toast", 100);
  });

  it("uses one progress notification for a batch of files", async () => {
    const files = [
      photoNamed("one.jpg"),
      photoNamed("two.jpg"),
      photoNamed("three.jpg"),
    ];
    mocks.uploadFile.mockImplementation(async (file: File) => ({
      status: 1,
      hash: file.name,
      note: "",
    }));
    mocks.getFileIdsByHashes.mockImplementation(async ([hash]: string[]) => ({
      metadata: [{ file_id: (hash ?? "").length, hash: hash ?? "" }],
    }));

    await uploadFiles(files);

    expect(mocks.addToast).toHaveBeenCalledTimes(2);
    expect(mocks.addToast).toHaveBeenNthCalledWith(
      1,
      "Uploading (1/3)",
      "info",
      expect.objectContaining({ duration: false, progress: 0 }),
    );
    expect(mocks.addToast).toHaveBeenNthCalledWith(
      2,
      "Uploaded 3 files",
      "success",
    );
    expect(mocks.updateToastMessage.mock.calls.map((call) => call[1])).toEqual([
      "Uploading (1/3)",
      "Uploading (2/3)",
      "Uploading (3/3)",
    ]);
    expect(mocks.removeToast).toHaveBeenCalledTimes(1);
    expect(mocks.removeToast).toHaveBeenCalledWith("upload-toast");
    expect(mocks.setPage).toHaveBeenCalledWith(UPLOADS_PAGE_KEY, "virtual");
  });

  it("reveals an existing Uploads page and appends new files without duplicates", async () => {
    mocks.pageState.virtualPages[UPLOADS_PAGE_KEY] = {
      name: "Uploads (1)",
      fileIds: [7],
    };
    mocks.pageState.virtualPageKeys = [UPLOADS_PAGE_KEY];

    await uploadFiles([photo(), photo()]);

    expect(mocks.addVirtualPage).not.toHaveBeenCalled();
    expect(mocks.updateVirtualPage).toHaveBeenCalledWith(UPLOADS_PAGE_KEY, {
      name: "Uploads (2)",
      fileIds: [7, 42],
    });
    expect(mocks.setPage).toHaveBeenCalledWith(UPLOADS_PAGE_KEY, "virtual");
  });

  it("reports a failed import without creating or revealing a page", async () => {
    mocks.uploadFile.mockResolvedValue({
      status: 4,
      hash: "abc123",
      note: "unsupported file",
    });

    await uploadFiles([photo()]);

    expect(mocks.addToast).toHaveBeenCalledWith(
      "Failed to upload photo.jpg: unsupported file",
      "error",
    );
    expect(mocks.addVirtualPage).not.toHaveBeenCalled();
    expect(mocks.setPage).not.toHaveBeenCalled();
  });

  it("reports a vetoed import without creating or revealing a page", async () => {
    mocks.uploadFile.mockResolvedValue({
      status: 7,
      hash: "abc123",
      note: "too small",
    });

    await uploadFiles([photo()]);

    expect(mocks.addToast).toHaveBeenCalledWith(
      "Upload vetoed for photo.jpg: too small",
      "warning",
    );
    expect(mocks.addVirtualPage).not.toHaveBeenCalled();
    expect(mocks.setPage).not.toHaveBeenCalled();
  });

  it("shows an error toast when the upload request fails", async () => {
    mocks.uploadFile.mockRejectedValue(new Error("network down"));

    await uploadFiles([photo()]);

    expect(mocks.addToast).toHaveBeenCalledWith(
      "Error uploading photo.jpg: Error: network down",
      "error",
    );
    expect(mocks.addVirtualPage).not.toHaveBeenCalled();
    expect(mocks.setPage).not.toHaveBeenCalled();
  });
});
