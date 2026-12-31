import { FileMetadata, Service } from "@/api/types";
import { ServiceType } from "@/constants/services";

export interface EditableFileDomain {
  serviceKey: string;
  name: string;
}

function currentDomains(file: FileMetadata) {
  return file.file_services?.current ?? {};
}

function isRealLocalDomain(
  services: Record<string, Service>,
  serviceKey: string,
): boolean {
  return services[serviceKey]?.type === ServiceType.LOCAL_FILE_DOMAIN;
}

export function getEditableFileDomains(
  services: Record<string, Service>,
): EditableFileDomain[] {
  return Object.entries(services)
    .filter(([, service]) => service.type === ServiceType.LOCAL_FILE_DOMAIN)
    .map(([serviceKey, service]) => ({ serviceKey, name: service.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function getServicesOfType(
  services: Record<string, Service>,
  type: ServiceType,
): EditableFileDomain[] {
  return Object.entries(services)
    .filter(([, service]) => service.type === type)
    .map(([serviceKey, service]) => ({ serviceKey, name: service.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * File domains offered in the search page switcher, in Hydrus's new-page
 * order: real local domains, then trash, local file storage, and file
 * repositories. The default combined-local-media domain is represented by
 * the selector's "All local files" option.
 */
export function getSearchFileDomains(
  services: Record<string, Service>,
): EditableFileDomain[] {
  return [
    ...getEditableFileDomains(services),
    ...getServicesOfType(services, ServiceType.LOCAL_FILE_TRASH_DOMAIN),
    ...getServicesOfType(services, ServiceType.COMBINED_LOCAL_FILE),
    ...getServicesOfType(services, ServiceType.FILE_REPOSITORY),
  ];
}

/**
 * File domains offered when creating a Hydrus File Search page, matching the
 * Hydrus New Page menu order.
 */
export function getNewPageFileDomains(
  services: Record<string, Service>,
): EditableFileDomain[] {
  const localDomains = getEditableFileDomains(services);
  return [
    ...localDomains,
    ...(localDomains.length > 1
      ? getServicesOfType(services, ServiceType.COMBINED_LOCAL_MEDIA)
      : []),
    ...getServicesOfType(services, ServiceType.LOCAL_FILE_TRASH_DOMAIN),
    ...getServicesOfType(services, ServiceType.COMBINED_LOCAL_FILE),
    ...getServicesOfType(services, ServiceType.FILE_REPOSITORY),
  ];
}

export function isInFileDomain(
  file: FileMetadata,
  services: Record<string, Service>,
  serviceKey: string,
): boolean {
  return (
    isRealLocalDomain(services, serviceKey) &&
    currentDomains(file)[serviceKey] !== undefined
  );
}

function getRealDomainKeys(
  file: FileMetadata,
  services: Record<string, Service>,
): string[] {
  return Object.keys(currentDomains(file)).filter((serviceKey) =>
    isRealLocalDomain(services, serviceKey),
  );
}

/**
 * Fetch metadata in 256-file chunks, matching the page loader's limit.
 */
export async function fetchFileMetadataInChunks(
  fileIds: number[],
  getFileMetadata: (fileIds: number[]) => Promise<FileMetadata[]>,
  chunkSize = 256,
): Promise<FileMetadata[]> {
  const chunks: number[][] = [];
  for (let index = 0; index < fileIds.length; index += chunkSize) {
    chunks.push(fileIds.slice(index, index + chunkSize));
  }
  const responses = await Promise.all(
    chunks.map((chunk) => getFileMetadata(chunk)),
  );
  return responses.flat();
}

export interface AddToDomainPlan {
  destinationKey: string;
  fileIdsToAdd: number[];
  alreadyInDestination: number[];
  ineligibleFileIds: number[];
}

export function planAddToDomain(
  files: FileMetadata[],
  services: Record<string, Service>,
  destinationKey: string,
): AddToDomainPlan {
  if (!isRealLocalDomain(services, destinationKey)) {
    throw new Error("Destination must be a local file domain.");
  }

  const plan: AddToDomainPlan = {
    destinationKey,
    fileIdsToAdd: [],
    alreadyInDestination: [],
    ineligibleFileIds: [],
  };

  for (const file of files) {
    if (isInFileDomain(file, services, destinationKey)) {
      plan.alreadyInDestination.push(file.file_id);
    } else if (getRealDomainKeys(file, services).length > 0) {
      plan.fileIdsToAdd.push(file.file_id);
    } else {
      plan.ineligibleFileIds.push(file.file_id);
    }
  }

  return plan;
}

export interface RemoveFromDomainPlan {
  sourceKey: string;
  fileIdsToRemove: number[];
  unchangedFileIds: number[];
  trashRiskFileIds: number[];
}

export function planRemoveFromDomain(
  files: FileMetadata[],
  services: Record<string, Service>,
  sourceKey: string,
): RemoveFromDomainPlan {
  if (!isRealLocalDomain(services, sourceKey)) {
    throw new Error("Source must be a local file domain.");
  }

  const plan: RemoveFromDomainPlan = {
    sourceKey,
    fileIdsToRemove: [],
    unchangedFileIds: [],
    trashRiskFileIds: [],
  };

  for (const file of files) {
    if (!isInFileDomain(file, services, sourceKey)) {
      plan.unchangedFileIds.push(file.file_id);
      continue;
    }

    plan.fileIdsToRemove.push(file.file_id);
    if (
      getRealDomainKeys(file, services).filter((key) => key !== sourceKey)
        .length === 0
    ) {
      plan.trashRiskFileIds.push(file.file_id);
    }
  }

  return plan;
}

export interface FileDomainOperations {
  migrateFiles: (fileIds: number[], destinationKey: string) => Promise<void>;
  deleteFiles: (fileIds: number[], sourceKey: string) => Promise<void>;
  getFileMetadata: (fileIds: number[]) => Promise<FileMetadata[]>;
}

export interface DestinationMembershipResult {
  confirmedFileIds: number[];
  unconfirmedFileIds: number[];
  error: unknown | null;
  metadata: FileMetadata[];
}

export interface MembershipWaitOptions {
  timeoutMs?: number;
  pollIntervalMs?: number;
  sleep?: (milliseconds: number) => Promise<void>;
  now?: () => number;
}

const DEFAULT_MEMBERSHIP_TIMEOUT_MS = 30_000;
const DEFAULT_MEMBERSHIP_POLL_INTERVAL_MS = 500;

/**
 * The add is queued asynchronously. Only the latest metadata read determines
 * whether every exact affected file is currently in the destination.
 */
export async function waitForDestinationMembership(
  fileIds: number[],
  destinationKey: string,
  getFileMetadata: (fileIds: number[]) => Promise<FileMetadata[]>,
  options: MembershipWaitOptions = {},
): Promise<DestinationMembershipResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_MEMBERSHIP_TIMEOUT_MS;
  const pollIntervalMs =
    options.pollIntervalMs ?? DEFAULT_MEMBERSHIP_POLL_INTERVAL_MS;
  const sleep =
    options.sleep ??
    ((milliseconds) =>
      new Promise((resolve) => setTimeout(resolve, milliseconds)));
  const now = options.now ?? Date.now;
  const deadline = now() + timeoutMs;

  const confirmedFrom = (metadata: FileMetadata[]) => {
    const byId = new Map(metadata.map((file) => [file.file_id, file]));
    return fileIds.filter(
      (fileId) =>
        byId.get(fileId)?.file_services?.current?.[destinationKey] !==
        undefined,
    );
  };

  let latestMetadata: FileMetadata[] = [];
  let error: unknown | null = null;

  while (true) {
    try {
      latestMetadata = await getFileMetadata(fileIds);
      if (confirmedFrom(latestMetadata).length === fileIds.length) {
        break;
      }
    } catch (caught) {
      error = caught;
      break;
    }

    if (now() >= deadline) {
      break;
    }
    await sleep(pollIntervalMs);
  }

  const confirmedFileIds = confirmedFrom(latestMetadata);
  const confirmed = new Set(confirmedFileIds);
  return {
    confirmedFileIds,
    unconfirmedFileIds: fileIds.filter((fileId) => !confirmed.has(fileId)),
    error,
    metadata: latestMetadata,
  };
}

export type MoveFilesStatus =
  | "completed"
  | "nothing-to-move"
  | "add-failed"
  | "confirmation-failed"
  | "confirmation-timeout"
  | "remove-failed";

export interface MoveFilesResult {
  status: MoveFilesStatus;
  affectedFileIds: number[];
  addedFileIds: number[];
  confirmedFileIds: number[];
  removedFileIds: number[];
  error: unknown | null;
  metadata: FileMetadata[];
}

export interface MoveFilesOptions extends MembershipWaitOptions {
  files: FileMetadata[];
  services: Record<string, Service>;
  sourceKey: string;
  destinationKey: string;
}

export async function moveFilesToDomain(
  operations: FileDomainOperations,
  options: MoveFilesOptions,
): Promise<MoveFilesResult> {
  const { sourceKey, destinationKey, files, services } = options;
  if (sourceKey === destinationKey) {
    throw new Error("Source and destination must be different file domains.");
  }
  if (!isRealLocalDomain(services, sourceKey)) {
    throw new Error("Source must be a local file domain.");
  }
  if (!isRealLocalDomain(services, destinationKey)) {
    throw new Error("Destination must be a local file domain.");
  }

  const affectedFileIds = planRemoveFromDomain(
    files,
    services,
    sourceKey,
  ).fileIdsToRemove;
  const result: MoveFilesResult = {
    status: "nothing-to-move",
    affectedFileIds,
    addedFileIds: [],
    confirmedFileIds: [],
    removedFileIds: [],
    error: null,
    metadata: [],
  };

  if (affectedFileIds.length === 0) {
    return result;
  }

  const addedFileIds = files
    .filter(
      (file) =>
        isInFileDomain(file, services, sourceKey) &&
        !isInFileDomain(file, services, destinationKey),
    )
    .map((file) => file.file_id);

  if (addedFileIds.length > 0) {
    try {
      await operations.migrateFiles(addedFileIds, destinationKey);
      result.addedFileIds = addedFileIds;
    } catch (error) {
      return { ...result, status: "add-failed", error };
    }
  }

  const membership = await waitForDestinationMembership(
    affectedFileIds,
    destinationKey,
    operations.getFileMetadata,
    options,
  );
  result.confirmedFileIds = membership.confirmedFileIds;
  result.metadata = membership.metadata;

  if (membership.error !== null) {
    return {
      ...result,
      status: "confirmation-failed",
      error: membership.error,
    };
  }
  if (membership.unconfirmedFileIds.length > 0) {
    return { ...result, status: "confirmation-timeout", error: null };
  }

  try {
    await operations.deleteFiles(affectedFileIds, sourceKey);
    result.removedFileIds = affectedFileIds;
    result.status = "completed";
    return result;
  } catch (error) {
    return { ...result, status: "remove-failed", error };
  }
}
