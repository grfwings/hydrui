import { client } from "@/store/apiStore";
import { type PageType, usePageStore } from "@/store/pageStore";
import { useToastStore } from "@/store/toastStore";

const UPLOAD_FAILED_STATUS = 4;
const UPLOAD_VETOED_STATUS = 7;

/**
 * Upload one file to Hydrus and add the resulting file to the given page.
 * Shared by drag-and-drop in PageView and the top bar upload button.
 */
export async function uploadFileToPage(
  file: File,
  pageKey: string,
  pageType: PageType,
): Promise<boolean> {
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
      return false;
    }
    if (response.status === UPLOAD_VETOED_STATUS) {
      addToast(`Upload vetoed for ${file.name}${note}`, "warning");
      return false;
    }

    addToast(`Uploaded ${file.name}${note}`, "success");

    const state = usePageStore.getState();
    if (pageType === "hydrus") {
      await client.addFiles({
        hashes: [response.hash],
        page_key: pageKey,
      });
      await state.actions.updatePageContents(pageKey, pageType);
    } else {
      const identifiers = await client.getFileIdsByHashes([response.hash]);
      const fileId = identifiers.metadata[0]?.file_id;
      if (fileId) {
        await state.actions.addFilesToPage(pageKey, pageType, [fileId]);
      } else {
        console.warn(
          `Hydrus API did not return file id for hash ${response.hash}`,
        );
      }
    }

    return true;
  } catch (error) {
    if (!(error instanceof Error && error.message === "Upload aborted")) {
      addToast(`Error uploading ${file.name}: ${error}`, "error");
    }
    return false;
  } finally {
    removeToast(toastId);
  }
}

/** Upload files one at a time so progress and cancel work per file. */
export async function uploadFilesToPage(
  files: File[],
  pageKey: string,
  pageType: PageType,
): Promise<void> {
  for (const file of files) {
    await uploadFileToPage(file, pageKey, pageType);
  }
}
