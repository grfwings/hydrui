import { FileMetadata, Service } from "@/api/types";
import { client } from "@/store/apiStore";
import {
  fetchFileMetadataInChunks,
  isInFileDomain,
  moveFilesToDomain,
  planAddToDomain,
  planRemoveFromDomain,
  waitForDestinationMembership,
} from "@/utils/fileDomains";

import { FileLocationAction } from "./fileLocationMenu";

export function getFileLocationMetadata(fileIds: number[]) {
  return fetchFileMetadataInChunks(
    fileIds,
    async (chunk) => (await client.getFileMetadata(chunk)).metadata,
  );
}

const operations = {
  migrateFiles: (fileIds: number[], key: string) =>
    client.migrateFiles({ file_ids: fileIds, file_service_key: key }),
  deleteFiles: (fileIds: number[], key: string) =>
    client.deleteFiles({ file_ids: fileIds, file_service_key: key }),
  getFileMetadata: getFileLocationMetadata,
};

export async function prepareFileLocationAction(
  action: FileLocationAction,
  services: Record<string, Service>,
  applyFileMetadata: (metadata: FileMetadata[]) => void,
) {
  const ids = new Set(action.fileIds);
  const files = (await getFileLocationMetadata(action.fileIds)).filter((file) =>
    ids.has(file.file_id),
  );
  const fileCount = (count: number) =>
    `${count} ${count === 1 ? "file" : "files"}`;
  const refresh = async (fileIds: number[]) => {
    try {
      applyFileMetadata(await getFileLocationMetadata(fileIds));
    } catch (error) {
      console.error("Could not refresh file locations:", error);
    }
  };

  if (action.kind === "add") {
    const { destination } = action;
    const { fileIdsToAdd } = planAddToDomain(
      files,
      services,
      destination.serviceKey,
    );
    if (fileIdsToAdd.length === 0) return null;
    const count = fileCount(fileIdsToAdd.length);
    return {
      title: "Add to domain",
      message: `Add ${count} to ${destination.name}?`,
      confirmLabel: "Add",
      successMessage: `Added ${count} to ${destination.name}.`,
      async run() {
        await operations.migrateFiles(fileIdsToAdd, destination.serviceKey);
        const result = await waitForDestinationMembership(
          fileIdsToAdd,
          destination.serviceKey,
          getFileLocationMetadata,
        );
        applyFileMetadata(result.metadata);
        if (result.error !== null) throw result.error;
        if (result.unconfirmedFileIds.length > 0) {
          throw new Error(
            "Hydrus may still be adding these files. Check their locations before retrying.",
          );
        }
      },
    };
  }

  const { source } = action;
  if (action.kind === "delete") {
    const { fileIdsToRemove, trashRiskFileIds } = planRemoveFromDomain(
      files,
      services,
      source.serviceKey,
    );
    if (fileIdsToRemove.length === 0) return null;
    const count = fileCount(fileIdsToRemove.length);
    const trashWarning = trashRiskFileIds.length
      ? ` ${fileCount(trashRiskFileIds.length)} will go to trash.`
      : "";
    return {
      title: "Delete from domain",
      message: `Delete ${count} from ${source.name}?${trashWarning}`,
      confirmLabel: "Delete",
      successMessage: `Deleted ${count} from ${source.name}.`,
      async run() {
        try {
          await operations.deleteFiles(fileIdsToRemove, source.serviceKey);
        } finally {
          await refresh(fileIdsToRemove);
        }
      },
    };
  }

  const { destination, strict } = action;
  const moveFiles = files.filter(
    (file) =>
      isInFileDomain(file, services, source.serviceKey) &&
      (!strict || !isInFileDomain(file, services, destination.serviceKey)),
  );
  if (moveFiles.length === 0) return null;
  const count = fileCount(moveFiles.length);
  return {
    title: "Move between domains",
    message: `Move ${count} from ${source.name} to ${destination.name}?`,
    confirmLabel: "Move",
    successMessage: `Moved ${count} from ${source.name} to ${destination.name}.`,
    async run() {
      const result = await moveFilesToDomain(operations, {
        files: moveFiles,
        services,
        sourceKey: source.serviceKey,
        destinationKey: destination.serviceKey,
      });
      await refresh(result.affectedFileIds);
      if (result.status === "completed") return;
      if (result.status === "remove-failed") {
        throw new Error(
          `Files are in ${destination.name}, but could not be deleted from ${source.name}: ${result.error}`,
        );
      }
      if (result.error !== null) throw result.error;
      throw new Error(
        `Move did not finish. No files were deleted from ${source.name}.`,
      );
    },
  };
}
