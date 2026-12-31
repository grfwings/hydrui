import { beforeEach, describe, expect, it, vi } from "vitest";

import { uploadFileToPage } from "./fileUpload";

const mocks = vi.hoisted(() => ({
  uploadFile: vi.fn(),
  addFiles: vi.fn(),
  getFileIdsByHashes: vi.fn(),
  updatePageContents: vi.fn(),
  addFilesToPage: vi.fn(),
  addToast: vi.fn(() => "upload-toast"),
  removeToast: vi.fn(),
  updateToastProgress: vi.fn(),
}));

vi.mock("@/store/apiStore", () => ({
  client: {
    uploadFile: mocks.uploadFile,
    addFiles: mocks.addFiles,
    getFileIdsByHashes: mocks.getFileIdsByHashes,
  },
}));

vi.mock("@/store/pageStore", () => ({
  usePageStore: {
    getState: () => ({
      actions: {
        updatePageContents: mocks.updatePageContents,
        addFilesToPage: mocks.addFilesToPage,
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
        updateToastProgress: mocks.updateToastProgress,
      },
    }),
  },
}));

const photo = () =>
  new File(["image-bytes"], "photo.jpg", { type: "image/jpeg" });

describe("uploadFileToPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.addToast.mockReturnValue("upload-toast");
    mocks.uploadFile.mockResolvedValue({
      status: 1,
      hash: "abc123",
      note: "",
    });
    mocks.addFiles.mockResolvedValue(undefined);
    mocks.updatePageContents.mockResolvedValue(undefined);
    mocks.addFilesToPage.mockResolvedValue(undefined);
  });

  it("uploads to a Hydrus page and adds the hash to that page", async () => {
    const result = await uploadFileToPage(photo(), "page-key", "hydrus");

    expect(result).toBe(true);
    expect(mocks.uploadFile).toHaveBeenCalledWith(
      expect.any(File),
      expect.any(Function),
      expect.any(AbortSignal),
    );
    expect(mocks.addFiles).toHaveBeenCalledWith({
      hashes: ["abc123"],
      page_key: "page-key",
    });
    expect(mocks.updatePageContents).toHaveBeenCalledWith("page-key", "hydrus");
    expect(mocks.addToast).toHaveBeenCalledWith(
      "Uploaded photo.jpg",
      "success",
    );
    expect(mocks.removeToast).toHaveBeenCalledWith("upload-toast");
  });

  it("adds an uploaded file to a non-Hydrus page by file id", async () => {
    mocks.getFileIdsByHashes.mockResolvedValue({
      metadata: [{ file_id: 42 }],
    });

    const result = await uploadFileToPage(photo(), "search-key", "search");

    expect(result).toBe(true);
    expect(mocks.getFileIdsByHashes).toHaveBeenCalledWith(["abc123"]);
    expect(mocks.addFilesToPage).toHaveBeenCalledWith("search-key", "search", [
      42,
    ]);
  });

  it("reports a failed import without adding it to the page", async () => {
    mocks.uploadFile.mockResolvedValue({
      status: 4,
      hash: "abc123",
      note: "unsupported file",
    });

    const result = await uploadFileToPage(photo(), "page-key", "hydrus");

    expect(result).toBe(false);
    expect(mocks.addToast).toHaveBeenCalledWith(
      "Failed to upload photo.jpg: unsupported file",
      "error",
    );
    expect(mocks.addFiles).not.toHaveBeenCalled();
  });

  it("reports a vetoed import without adding it to the page", async () => {
    mocks.uploadFile.mockResolvedValue({
      status: 7,
      hash: "abc123",
      note: "too small",
    });

    const result = await uploadFileToPage(photo(), "page-key", "hydrus");

    expect(result).toBe(false);
    expect(mocks.addToast).toHaveBeenCalledWith(
      "Upload vetoed for photo.jpg: too small",
      "warning",
    );
    expect(mocks.addFiles).not.toHaveBeenCalled();
  });

  it("shows an error toast when the upload request fails", async () => {
    mocks.uploadFile.mockRejectedValue(new Error("network down"));

    const result = await uploadFileToPage(photo(), "page-key", "hydrus");

    expect(result).toBe(false);
    expect(mocks.addToast).toHaveBeenCalledWith(
      "Error uploading photo.jpg: Error: network down",
      "error",
    );
    expect(mocks.addFiles).not.toHaveBeenCalled();
  });
});
