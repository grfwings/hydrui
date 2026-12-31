import { describe, expect, it, vi } from "vitest";

import { FileMetadata, Service } from "@/api/types";
import { ServiceType } from "@/constants/services";

import {
  fetchFileMetadataInChunks,
  getEditableFileDomains,
  getSearchFileDomains,
  moveFilesToDomain,
  planAddToDomain,
  planRemoveFromDomain,
  waitForDestinationMembership,
} from "./fileDomains";

function service(name: string, type: ServiceType): Service {
  return { name, type, type_pretty: "" };
}

const services: Record<string, Service> = {
  alpha: service("Alpha", ServiceType.LOCAL_FILE_DOMAIN),
  beta: service("Beta", ServiceType.LOCAL_FILE_DOMAIN),
  trash: service("Trash", ServiceType.LOCAL_FILE_TRASH_DOMAIN),
  updates: service("Updates", ServiceType.LOCAL_FILE_UPDATE_DOMAIN),
  combined: service("Combined", ServiceType.COMBINED_LOCAL_FILE),
  repository: service("Repository", ServiceType.FILE_REPOSITORY),
};

function makeFile(fileId: number, domainKeys: string[]): FileMetadata {
  return {
    file_id: fileId,
    hash: `hash-${fileId}`,
    file_services: {
      current: Object.fromEntries(
        domainKeys.map((key) => [key, { time_imported: 1 }]),
      ),
    },
  };
}

describe("file domain planning", () => {
  it("offers only real local file domains", () => {
    expect(getEditableFileDomains(services)).toEqual([
      { serviceKey: "alpha", name: "Alpha" },
      { serviceKey: "beta", name: "Beta" },
    ]);
  });

  it("offers search domains in Hydrus order", () => {
    expect(getSearchFileDomains(services)).toEqual([
      { serviceKey: "alpha", name: "Alpha" },
      { serviceKey: "beta", name: "Beta" },
      { serviceKey: "trash", name: "Trash" },
      { serviceKey: "combined", name: "Combined" },
      { serviceKey: "repository", name: "Repository" },
    ]);
  });

  it("adds only real local files, excluding trash- and update-only files", () => {
    const files = [
      makeFile(1, ["alpha"]),
      makeFile(2, ["alpha", "beta"]),
      makeFile(3, ["beta"]),
      makeFile(4, ["trash"]),
      makeFile(5, ["updates"]),
    ];

    expect(planAddToDomain(files, services, "beta")).toEqual({
      destinationKey: "beta",
      fileIdsToAdd: [1],
      alreadyInDestination: [2, 3],
      ineligibleFileIds: [4, 5],
    });
  });

  it("removes only files in the selected source and flags files with no other local domain", () => {
    const files = [
      makeFile(1, ["alpha"]),
      makeFile(2, ["alpha", "beta"]),
      makeFile(3, ["beta"]),
      makeFile(4, ["alpha", "trash"]),
    ];

    expect(planRemoveFromDomain(files, services, "alpha")).toEqual({
      sourceKey: "alpha",
      fileIdsToRemove: [1, 2, 4],
      unchangedFileIds: [3],
      trashRiskFileIds: [1, 4],
    });
  });

  it("rejects non-local source and destination keys", () => {
    const files = [makeFile(1, ["alpha"])];
    expect(() => planAddToDomain(files, services, "trash")).toThrow(
      "local file domain",
    );
    expect(() => planRemoveFromDomain(files, services, "combined")).toThrow(
      "local file domain",
    );
  });
});

describe("destination membership confirmation", () => {
  it("polls until every file shows the destination", async () => {
    let attempt = 0;
    const getMetadata = vi.fn(async (fileIds: number[]) => {
      attempt += 1;
      return fileIds.map((fileId) =>
        makeFile(
          fileId,
          attempt === 1 && fileId === 1 ? ["alpha"] : ["alpha", "beta"],
        ),
      );
    });
    const sleep = vi.fn(async () => {});
    let now = 0;

    const result = await waitForDestinationMembership(
      [1, 2],
      "beta",
      getMetadata,
      {
        timeoutMs: 100,
        pollIntervalMs: 10,
        now: () => now,
        sleep: async (milliseconds) => {
          now += milliseconds;
          await sleep();
        },
      },
    );

    expect(getMetadata).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({
      confirmedFileIds: [1, 2],
      unconfirmedFileIds: [],
      error: null,
    });
  });

  it("stops without confirming when metadata cannot be fetched", async () => {
    const error = new Error("metadata unavailable");
    const result = await waitForDestinationMembership(
      [1],
      "beta",
      async () => {
        throw error;
      },
      { timeoutMs: 100, pollIntervalMs: 10 },
    );

    expect(result).toMatchObject({
      confirmedFileIds: [],
      unconfirmedFileIds: [1],
      error,
    });
  });

  it("only trusts exact affected IDs in the latest metadata read", async () => {
    let attempt = 0;
    const getMetadata = vi.fn(async () => {
      attempt += 1;
      return attempt === 1
        ? [makeFile(1, ["alpha", "beta"]), makeFile(2, ["alpha"])]
        : [
            makeFile(1, ["alpha"]),
            makeFile(2, ["alpha", "beta"]),
            makeFile(3, ["alpha", "beta"]),
          ];
    });
    let now = 0;

    const result = await waitForDestinationMembership(
      [1, 2],
      "beta",
      getMetadata,
      {
        timeoutMs: 20,
        pollIntervalMs: 10,
        now: () => now,
        sleep: async (milliseconds) => {
          now += milliseconds;
        },
      },
    );

    expect(result).toMatchObject({
      confirmedFileIds: [2],
      unconfirmedFileIds: [1],
      error: null,
    });
  });
});

describe("moving files between domains", () => {
  function operations(
    overrides: {
      migrateFiles?: ReturnType<typeof vi.fn>;
      deleteFiles?: ReturnType<typeof vi.fn>;
      getFileMetadata?: ReturnType<typeof vi.fn>;
    } = {},
  ) {
    const migrateFiles = overrides.migrateFiles ?? vi.fn(async () => undefined);
    const deleteFiles = overrides.deleteFiles ?? vi.fn(async () => undefined);
    const getFileMetadata =
      overrides.getFileMetadata ??
      vi.fn(async (fileIds: number[]) =>
        fileIds.map((fileId) => makeFile(fileId, ["alpha", "beta"])),
      );
    return { migrateFiles, deleteFiles, getFileMetadata };
  }

  it("adds the destination first, confirms it, then removes only the named source", async () => {
    const ops = operations();
    const files = [
      makeFile(1, ["alpha"]),
      makeFile(2, ["alpha", "beta"]),
      makeFile(3, ["beta"]),
    ];

    const result = await moveFilesToDomain(ops, {
      files,
      services,
      sourceKey: "alpha",
      destinationKey: "beta",
      timeoutMs: 0,
    });

    expect(ops.migrateFiles).toHaveBeenCalledWith([1], "beta");
    expect(ops.deleteFiles).toHaveBeenCalledWith([1, 2], "alpha");
    expect(result).toMatchObject({
      status: "completed",
      affectedFileIds: [1, 2],
      addedFileIds: [1],
      confirmedFileIds: [1, 2],
      removedFileIds: [1, 2],
      error: null,
    });
  });

  it("never removes the source when adding the destination fails", async () => {
    const error = new Error("migrate failed");
    const ops = operations({
      migrateFiles: vi.fn(async () => {
        throw error;
      }),
    });
    const files = [makeFile(1, ["alpha"]), makeFile(2, ["alpha"])];

    const result = await moveFilesToDomain(ops, {
      files,
      services,
      sourceKey: "alpha",
      destinationKey: "beta",
      timeoutMs: 0,
    });

    expect(result).toMatchObject({
      status: "add-failed",
      affectedFileIds: [1, 2],
      addedFileIds: [],
      confirmedFileIds: [],
      removedFileIds: [],
      error,
    });
    expect(ops.deleteFiles).not.toHaveBeenCalled();
  });

  it("never removes the source when destination membership cannot be confirmed", async () => {
    const ops = operations({
      getFileMetadata: vi.fn(async (fileIds: number[]) =>
        fileIds.map((fileId) => makeFile(fileId, ["alpha"])),
      ),
    });
    const files = [makeFile(1, ["alpha"])];
    let now = 0;

    const result = await moveFilesToDomain(ops, {
      files,
      services,
      sourceKey: "alpha",
      destinationKey: "beta",
      timeoutMs: 20,
      pollIntervalMs: 10,
      now: () => now,
      sleep: async (milliseconds) => {
        now += milliseconds;
      },
    });

    expect(result).toMatchObject({
      status: "confirmation-timeout",
      affectedFileIds: [1],
      addedFileIds: [1],
      confirmedFileIds: [],
      removedFileIds: [],
    });
    expect(ops.deleteFiles).not.toHaveBeenCalled();
  });

  it("never removes the source when confirmation metadata fetching fails", async () => {
    const ops = operations({
      getFileMetadata: vi.fn(async () => {
        throw new Error("metadata failed");
      }),
    });
    const files = [makeFile(1, ["alpha"])];

    const result = await moveFilesToDomain(ops, {
      files,
      services,
      sourceKey: "alpha",
      destinationKey: "beta",
      timeoutMs: 0,
    });

    expect(result.status).toBe("confirmation-failed");
    expect(result.removedFileIds).toEqual([]);
    expect(ops.deleteFiles).not.toHaveBeenCalled();
  });

  it("does not touch the source when no selected file belongs to it", async () => {
    const ops = operations();
    const files = [makeFile(1, ["beta"])];

    const result = await moveFilesToDomain(ops, {
      files,
      services,
      sourceKey: "alpha",
      destinationKey: "beta",
      timeoutMs: 0,
    });

    expect(result.status).toBe("nothing-to-move");
    expect(ops.migrateFiles).not.toHaveBeenCalled();
    expect(ops.deleteFiles).not.toHaveBeenCalled();
  });

  it("rejects moving a domain onto itself before calling the API", async () => {
    const ops = operations();
    await expect(
      moveFilesToDomain(ops, {
        files: [makeFile(1, ["alpha"])],
        services,
        sourceKey: "alpha",
        destinationKey: "alpha",
      }),
    ).rejects.toThrow("different file domains");
    expect(ops.migrateFiles).not.toHaveBeenCalled();
    expect(ops.deleteFiles).not.toHaveBeenCalled();
  });
});

describe("metadata chunk fetching", () => {
  it("keeps large selections within the Hydrus metadata chunk size", async () => {
    const getMetadata = vi.fn(async (fileIds: number[]) =>
      fileIds.map((fileId) => makeFile(fileId, ["alpha"])),
    );
    const fileIds = Array.from({ length: 600 }, (_, index) => index + 1);

    const files = await fetchFileMetadataInChunks(fileIds, getMetadata);

    expect(getMetadata.mock.calls.map(([chunk]) => chunk.length)).toEqual([
      256, 256, 88,
    ]);
    expect(files.map((file) => file.file_id)).toEqual(fileIds);
  });
});
