import { beforeEach, describe, expect, it, vi } from "vitest";

import { UPLOADS_PAGE_KEY, uploadFiles } from "./fileUpload";

interface MockToastAction {
  label: string;
  variant?: string;
  callback: () => void;
}

interface MockToastOptions {
  actions?: MockToastAction[];
  duration?: number | false;
  [key: string]: unknown;
}

const mocks = vi.hoisted(() => ({
  uploadFile: vi.fn(),
  getFileIdsByHashes: vi.fn(),
  addToast:
    vi.fn<
      (message: string, type: string, options?: MockToastOptions) => string
    >(),
  removeToast: vi.fn(),
  updateToastMessage: vi.fn(),
  updateToastProgress: vi.fn(),
  addVirtualPage: vi.fn(),
  updateVirtualPage: vi.fn(),
  setPage: vi.fn(),
  openModal: vi.fn(),
  closeModal: vi.fn(),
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

vi.mock("@/store/uploadStore", () => ({
  useUploadStore: {
    getState: () => ({
      actions: {
        openModal: mocks.openModal,
        closeModal: mocks.closeModal,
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

  it("collects structured failures and adds Details and Dismiss to the batch summary", async () => {
    mocks.uploadFile.mockImplementation(async (file: File) => {
      if (file.name === "bad.jpg") {
        return { status: 4, hash: "bad", note: "unsupported file" };
      }
      if (file.name === "vetoed.jpg") {
        return { status: 7, hash: "vetoed", note: "too small" };
      }
      return { status: 1, hash: "good", note: "" };
    });
    mocks.getFileIdsByHashes.mockResolvedValue({
      metadata: [{ file_id: 42, hash: "good" }],
    });

    await uploadFiles([
      photoNamed("good.jpg"),
      photoNamed("bad.jpg"),
      photoNamed("vetoed.jpg"),
    ]);

    const summaryCall = mocks.addToast.mock.calls.find(
      (call) => call[0] === "Uploaded 1 of 3 files (2 failed or skipped)",
    );
    expect(summaryCall).toBeDefined();
    expect(summaryCall?.[1]).toBe("warning");
    expect(summaryCall?.[2]?.duration).toBe(false);
    const actions = summaryCall?.[2]?.actions;
    expect(actions?.map((action) => action.label)).toEqual([
      "Details",
      "Dismiss",
    ]);

    actions?.find((action) => action.label === "Details")?.callback();
    expect(mocks.openModal).toHaveBeenCalledTimes(1);
    expect(mocks.openModal).toHaveBeenCalledWith([
      {
        filename: "bad.jpg",
        reason: "unsupported file",
        outcome: "failed",
      },
      {
        filename: "vetoed.jpg",
        reason: "too small",
        outcome: "vetoed",
      },
    ]);

    actions?.find((action) => action.label === "Dismiss")?.callback();
    expect(mocks.removeToast).toHaveBeenCalledWith("upload-toast");
  });

  it("records request errors and file-id resolve failures for details", async () => {
    mocks.uploadFile.mockImplementation(async (file: File) => {
      if (file.name === "network.jpg") {
        throw new Error("network down");
      }
      return { status: 1, hash: "no-id", note: "" };
    });
    mocks.getFileIdsByHashes.mockResolvedValue({ metadata: [] });

    await uploadFiles([photoNamed("network.jpg"), photoNamed("noid.jpg")]);

    expect(mocks.addToast).toHaveBeenCalledWith(
      "No files uploaded (2 failed or skipped)",
      "error",
      expect.objectContaining({
        duration: false,
        actions: expect.arrayContaining([
          expect.objectContaining({ label: "Details" }),
        ]),
      }),
    );
    const summaryCall = mocks.addToast.mock.calls.find(
      (call) => call[0] === "No files uploaded (2 failed or skipped)",
    );
    summaryCall?.[2]?.actions
      ?.find((action) => action.label === "Details")
      ?.callback();
    expect(mocks.openModal).toHaveBeenCalledWith([
      {
        filename: "network.jpg",
        reason: "Error: network down",
        outcome: "error",
      },
      {
        filename: "noid.jpg",
        reason: "Could not resolve file id",
        outcome: "failed",
      },
    ]);
  });

  it("keeps cancellation summary and retains earlier failures for details", async () => {
    let cancelUpload: (() => void) | undefined;
    mocks.addToast.mockImplementation(
      (_message: string, _type: string, options?: MockToastOptions) => {
        if (options?.actions?.length === 1) {
          cancelUpload = options.actions[0]?.callback;
        }
        return "upload-toast";
      },
    );
    mocks.uploadFile
      .mockResolvedValueOnce({ status: 4, hash: "bad", note: "bad file" })
      .mockImplementationOnce(async () => {
        cancelUpload?.();
        throw new Error("Upload aborted");
      });

    await uploadFiles([photoNamed("bad.jpg"), photoNamed("cancelled.jpg")]);

    expect(mocks.addToast).toHaveBeenCalledWith(
      "Upload cancelled (0/2 uploaded)",
      "warning",
      expect.objectContaining({
        duration: false,
        actions: expect.arrayContaining([
          expect.objectContaining({ label: "Details" }),
          expect.objectContaining({ label: "Dismiss" }),
        ]),
      }),
    );
    const cancelCall = mocks.addToast.mock.calls.find(
      (call) => call[0] === "Upload cancelled (0/2 uploaded)",
    );
    cancelCall?.[2]?.actions
      ?.find((action) => action.label === "Details")
      ?.callback();
    expect(mocks.openModal).toHaveBeenCalledWith([
      { filename: "bad.jpg", reason: "bad file", outcome: "failed" },
    ]);
  });

  it("stores structured details for a single resolve failure without batch actions", async () => {
    mocks.getFileIdsByHashes.mockResolvedValue({ metadata: [] });

    await uploadFiles([photo()]);

    expect(mocks.openModal).not.toHaveBeenCalled();
    expect(mocks.addToast).toHaveBeenCalledWith(
      "Failed to upload photo.jpg: could not resolve file id",
      "error",
    );
  });

  it("keeps each summary toast Details action tied to its own failure batch", async () => {
    mocks.uploadFile.mockImplementation(async (file: File) => ({
      status: 4,
      hash: file.name,
      note: `failed ${file.name}`,
    }));

    await uploadFiles([photoNamed("first-a.jpg"), photoNamed("first-b.jpg")]);
    await uploadFiles([photoNamed("second-a.jpg"), photoNamed("second-b.jpg")]);

    const summaryCalls = mocks.addToast.mock.calls.filter((call) =>
      call[0]?.startsWith("No files uploaded"),
    );
    expect(summaryCalls).toHaveLength(2);

    const firstActions = summaryCalls[0]?.[2]?.actions;
    const secondActions = summaryCalls[1]?.[2]?.actions;
    firstActions?.find((action) => action.label === "Details")?.callback();
    secondActions?.find((action) => action.label === "Details")?.callback();

    expect(mocks.openModal.mock.calls).toEqual([
      [
        [
          {
            filename: "first-a.jpg",
            reason: "failed first-a.jpg",
            outcome: "failed",
          },
          {
            filename: "first-b.jpg",
            reason: "failed first-b.jpg",
            outcome: "failed",
          },
        ],
      ],
      [
        [
          {
            filename: "second-a.jpg",
            reason: "failed second-a.jpg",
            outcome: "failed",
          },
          {
            filename: "second-b.jpg",
            reason: "failed second-b.jpg",
            outcome: "failed",
          },
        ],
      ],
    ]);
  });
});
