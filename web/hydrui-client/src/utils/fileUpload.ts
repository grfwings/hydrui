import { client } from "@/store/apiStore";
import { usePageStore } from "@/store/pageStore";
import { useToastStore } from "@/store/toastStore";
import { type UploadFailure, useUploadStore } from "@/store/uploadStore";

const UPLOAD_FAILED_STATUS = 4;
const UPLOAD_VETOED_STATUS = 7;

export const UPLOADS_PAGE_KEY = "hydrui-uploads-tab";
const UPLOADS_PAGE_NAME = "Uploads";

function uploadsPageName(fileCount: number) {
  return `${UPLOADS_PAGE_NAME} (${fileCount})`;
}

type UploadOutcome = "success" | "failed" | "vetoed" | "cancelled" | "error";

interface UploadFileResult {
  fileId: number | null;
  outcome: UploadOutcome;
  failure?: UploadFailure;
  failureDetail?: string;
}

/**
 * Create the Uploads page or reveal the existing one and add the newly
 * uploaded files to it. Each upload batch appends to the same page until the
 * user closes it, so closing the tab starts a fresh Uploads page next time.
 */
export async function revealUploadsPage(fileIds: number[]): Promise<void> {
  const uniqueFileIds = Array.from(new Set(fileIds));
  if (uniqueFileIds.length === 0) {
    return;
  }

  const state = usePageStore.getState();
  const existingPage = state.virtualPageKeys.includes(UPLOADS_PAGE_KEY)
    ? state.virtualPages[UPLOADS_PAGE_KEY]
    : undefined;

  if (existingPage) {
    const mergedFileIds = Array.from(
      new Set([...existingPage.fileIds, ...uniqueFileIds]),
    );
    await state.actions.updateVirtualPage(UPLOADS_PAGE_KEY, {
      name: uploadsPageName(mergedFileIds.length),
      fileIds: mergedFileIds,
    });
  } else {
    state.actions.addVirtualPage(UPLOADS_PAGE_KEY, {
      name: uploadsPageName(uniqueFileIds.length),
      fileIds: uniqueFileIds,
    });
  }

  await state.actions.setPage(UPLOADS_PAGE_KEY, "virtual");
}

/**
 * Upload one file without touching notifications directly; the batch caller
 * owns the single shared progress toast.
 */
async function uploadFile(
  file: File,
  abortController: AbortController | null,
  onProgress: (progress: number) => void,
): Promise<UploadFileResult> {
  try {
    const response = await client.uploadFile(
      file,
      onProgress,
      abortController?.signal,
    );

    const note = response.note ? `: ${response.note}` : "";
    if (response.status === UPLOAD_FAILED_STATUS) {
      return {
        fileId: null,
        outcome: "failed",
        failure: {
          filename: file.name,
          reason: response.note?.trim() || "Upload failed",
          outcome: "failed",
        },
        failureDetail: `${file.name}${note}`,
      };
    }
    if (response.status === UPLOAD_VETOED_STATUS) {
      return {
        fileId: null,
        outcome: "vetoed",
        failure: {
          filename: file.name,
          reason: response.note?.trim() || "Upload vetoed",
          outcome: "vetoed",
        },
        failureDetail: `${file.name}${note}`,
      };
    }

    try {
      const identifiers = await client.getFileIdsByHashes([response.hash]);
      const fileId = identifiers.metadata[0]?.file_id;
      if (fileId === undefined) {
        console.warn(
          `Hydrus API did not return file id for hash ${response.hash}`,
        );
        return {
          fileId: null,
          outcome: "failed",
          failure: {
            filename: file.name,
            reason: "Could not resolve file id",
            outcome: "failed",
          },
          failureDetail: `${file.name}: could not resolve file id`,
        };
      }
      return { fileId, outcome: "success" };
    } catch (error) {
      console.warn(
        `Failed to resolve file id for uploaded hash ${response.hash}:`,
        error,
      );
      return {
        fileId: null,
        outcome: "failed",
        failure: {
          filename: file.name,
          reason: `${error}`,
          outcome: "failed",
        },
        failureDetail: `${file.name}: ${error}`,
      };
    }
  } catch (error) {
    if (error instanceof Error && error.message === "Upload aborted") {
      return { fileId: null, outcome: "cancelled" };
    }
    return {
      fileId: null,
      outcome: "error",
      failure: {
        filename: file.name,
        reason: `${error}`,
        outcome: "error",
      },
      failureDetail: `${file.name}: ${error}`,
    };
  }
}

/** Upload files one at a time behind a single shared progress notification. */
export async function uploadFiles(files: File[]): Promise<void> {
  if (files.length === 0) {
    return;
  }

  const { addToast, removeToast, updateToastMessage, updateToastProgress } =
    useToastStore.getState().actions;

  const totalFiles = files.length;
  const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
  let completedBytes = 0;

  let cancelled = false;
  let currentAbortController: AbortController | null = null;

  const toastId = addToast(`Uploading (1/${totalFiles})`, "info", {
    duration: false,
    progress: 0,
    actions: [
      {
        variant: "danger",
        label: "Cancel",
        callback: () => {
          cancelled = true;
          currentAbortController?.abort();
        },
      },
    ],
  });

  const uploadedFileIds: number[] = [];
  const failures: UploadFailure[] = [];
  const failureDetails: string[] = [];
  let failedCount = 0;
  let lastFailureOutcome: UploadOutcome = "failed";

  for (const [index, file] of files.entries()) {
    if (cancelled) {
      break;
    }

    updateToastMessage(toastId, `Uploading (${index + 1}/${totalFiles})`);
    currentAbortController =
      typeof AbortController !== "undefined" ? new AbortController() : null;

    const result = await uploadFile(
      file,
      currentAbortController,
      (progress) => {
        const overallProgress =
          totalBytes > 0
            ? ((completedBytes + (progress / 100) * file.size) / totalBytes) *
              100
            : ((index + progress / 100) / totalFiles) * 100;
        updateToastProgress(
          toastId,
          Math.min(100, Math.max(0, overallProgress)),
        );
      },
    );

    if (result.outcome === "cancelled") {
      cancelled = true;
      break;
    }

    if (result.outcome === "success" && result.fileId !== null) {
      uploadedFileIds.push(result.fileId);
    } else {
      failedCount += 1;
      lastFailureOutcome = result.outcome;
      if (result.failure) {
        failures.push(result.failure);
      }
      if (result.failureDetail) {
        failureDetails.push(result.failureDetail);
      }
    }

    completedBytes += file.size;
    updateToastProgress(
      toastId,
      totalBytes > 0
        ? Math.min(100, (completedBytes / totalBytes) * 100)
        : ((index + 1) / totalFiles) * 100,
    );
  }

  removeToast(toastId);

  const batchFailures = [...failures];

  let summaryToastId = "";
  const summaryFailureActions =
    failures.length > 0 && totalFiles > 1
      ? [
          {
            label: "Details",
            variant: "primary" as const,
            callback: () => {
              useUploadStore.getState().actions.openModal(batchFailures);
            },
          },
          {
            label: "Dismiss",
            variant: "muted" as const,
            callback: () => {
              if (summaryToastId) {
                removeToast(summaryToastId);
              }
            },
          },
        ]
      : undefined;

  const addSummaryToast = (
    message: string,
    type: "warning" | "error" | "success",
  ) => {
    if (summaryFailureActions) {
      summaryToastId = addToast(message, type, {
        duration: false,
        actions: summaryFailureActions,
      });
    } else {
      summaryToastId = addToast(message, type);
    }
  };

  if (cancelled) {
    addSummaryToast(
      `Upload cancelled (${uploadedFileIds.length}/${totalFiles} uploaded)`,
      "warning",
    );
  } else if (failedCount > 0) {
    if (uploadedFileIds.length > 0) {
      addSummaryToast(
        `Uploaded ${uploadedFileIds.length} of ${totalFiles} files (${failedCount} failed or skipped)`,
        "warning",
      );
    } else if (totalFiles === 1 && failureDetails[0]) {
      const prefix =
        lastFailureOutcome === "vetoed"
          ? "Upload vetoed for"
          : lastFailureOutcome === "error"
            ? "Error uploading"
            : "Failed to upload";
      addToast(
        `${prefix} ${failureDetails[0]}`,
        lastFailureOutcome === "vetoed" ? "warning" : "error",
      );
    } else {
      addSummaryToast(
        `No files uploaded (${failedCount} failed or skipped)`,
        "error",
      );
    }
  } else {
    addSummaryToast(
      `Uploaded ${totalFiles} file${totalFiles === 1 ? "" : "s"}`,
      "success",
    );
  }

  if (uploadedFileIds.length > 0) {
    await revealUploadsPage(uploadedFileIds);
  }
}
