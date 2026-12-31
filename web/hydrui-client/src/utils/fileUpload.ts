import { client } from "@/store/apiStore";
import { usePageStore } from "@/store/pageStore";
import { useToastStore } from "@/store/toastStore";

const UPLOAD_FAILED_STATUS = 4;
const UPLOAD_VETOED_STATUS = 7;

export const UPLOADS_PAGE_KEY = "hydrui-uploads-tab";
const UPLOADS_PAGE_NAME = "Uploads";

function uploadsPageName(fileCount: number) {
  return `${UPLOADS_PAGE_NAME} (${fileCount})`;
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
 * Upload one file and return its Hydrus file id, or null if it was not
 * imported. Shared by drag-and-drop in PageView and the top bar upload button.
 */
async function uploadFile(file: File): Promise<number | null> {
  const { addToast, removeToast, updateToastProgress } =
    useToastStore.getState().actions;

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

    const note = response.note ? `: ${response.note}` : "";
    if (response.status === UPLOAD_FAILED_STATUS) {
      addToast(`Failed to upload ${file.name}${note}`, "error");
      return null;
    }
    if (response.status === UPLOAD_VETOED_STATUS) {
      addToast(`Upload vetoed for ${file.name}${note}`, "warning");
      return null;
    }

    addToast(`Uploaded ${file.name}${note}`, "success");

    try {
      const identifiers = await client.getFileIdsByHashes([response.hash]);
      const fileId = identifiers.metadata[0]?.file_id;
      if (fileId === undefined) {
        console.warn(
          `Hydrus API did not return file id for hash ${response.hash}`,
        );
        return null;
      }
      return fileId;
    } catch (error) {
      console.warn(
        `Failed to resolve file id for uploaded hash ${response.hash}:`,
        error,
      );
      return null;
    }
  } catch (error) {
    if (!(error instanceof Error && error.message === "Upload aborted")) {
      addToast(`Error uploading ${file.name}: ${error}`, "error");
    }
    return null;
  } finally {
    removeToast(toastId);
  }
}

/** Upload files one at a time, then show them together on the Uploads page. */
export async function uploadFiles(files: File[]): Promise<void> {
  const uploadedFileIds: number[] = [];
  for (const file of files) {
    const fileId = await uploadFile(file);
    if (fileId !== null) {
      uploadedFileIds.push(fileId);
    }
  }

  if (uploadedFileIds.length > 0) {
    await revealUploadsPage(uploadedFileIds);
  }
}
