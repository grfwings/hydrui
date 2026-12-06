import { describe, expect, it } from "vitest";

import { DemoServer } from "./demoServer";

const LOCAL_FILES = "6c6f63616c2066696c6573";
const OTHER_FILES = "6d79206f746865722066696c6573";
const TRASH = "7472617368";
const ALL_LOCAL_FILES = "616c6c206c6f63616c2066696c6573";

async function getMetadata(server: DemoServer, fileId: number) {
  const params = encodeURIComponent(JSON.stringify([fileId]));
  const url = `http://localhost/get_files/file_metadata?file_ids=${params}`;
  const response = await server.handle(new Request(url), new Blob());
  const json = (await response.json()) as {
    metadata: {
      is_trashed: boolean;
      file_services: { current: Record<string, unknown> };
    }[];
  };
  return json.metadata[0]!;
}

async function post(server: DemoServer, path: string, body: object) {
  const json = JSON.stringify(body);
  return server.handle(
    new Request(`http://localhost${path}`, { method: "POST" }),
    {
      text: async () => json,
    } as unknown as Blob,
  );
}

describe("demo file domain actions", () => {
  it("adds a destination membership without removing the source", async () => {
    const server = new DemoServer();
    const response = await post(server, "/add_files/migrate_files", {
      file_ids: [1],
      file_service_key: OTHER_FILES,
    });
    expect(response.status).toBe(204);

    const file = await getMetadata(server, 1);
    expect(file.file_services.current[LOCAL_FILES]).toBeDefined();
    expect(file.file_services.current[OTHER_FILES]).toBeDefined();
    expect(file.is_trashed).toBe(false);
  });

  it("only trashes a file after its last real local domain is removed", async () => {
    const server = new DemoServer();
    await post(server, "/add_files/migrate_files", {
      file_ids: [1],
      file_service_key: OTHER_FILES,
    });

    await post(server, "/add_files/delete_files", {
      file_ids: [1],
      file_service_key: LOCAL_FILES,
    });
    let file = await getMetadata(server, 1);
    expect(file.file_services.current[LOCAL_FILES]).toBeUndefined();
    expect(file.file_services.current[OTHER_FILES]).toBeDefined();
    expect(file.file_services.current[TRASH]).toBeUndefined();
    expect(file.is_trashed).toBe(false);

    await post(server, "/add_files/delete_files", {
      file_ids: [1],
      file_service_key: OTHER_FILES,
    });
    file = await getMetadata(server, 1);
    expect(file.file_services.current[OTHER_FILES]).toBeUndefined();
    expect(file.file_services.current[TRASH]).toBeDefined();
    expect(file.file_services.current[ALL_LOCAL_FILES]).toBeDefined();
    expect(file.is_trashed).toBe(true);
  });

  it("restores the last local domain on undelete even after another delete", async () => {
    const server = new DemoServer();
    await post(server, "/add_files/delete_files", {
      file_ids: [1],
      file_service_key: LOCAL_FILES,
    });

    let file = await getMetadata(server, 1);
    expect(file.file_services.current[LOCAL_FILES]).toBeUndefined();
    expect(file.file_services.current[TRASH]).toBeDefined();
    expect(file.is_trashed).toBe(true);

    await post(server, "/add_files/delete_files", { file_ids: [1] });
    const undeleteResponse = await post(server, "/add_files/undelete_files", {
      file_ids: [1],
    });
    expect(undeleteResponse.status).toBe(204);

    file = await getMetadata(server, 1);
    expect(file.file_services.current[LOCAL_FILES]).toBeDefined();
    expect(file.file_services.current[TRASH]).toBeUndefined();
    expect(file.is_trashed).toBe(false);

    const addResponse = await post(server, "/add_files/migrate_files", {
      file_ids: [1],
      file_service_key: OTHER_FILES,
    });
    expect(addResponse.status).toBe(204);
    file = await getMetadata(server, 1);
    expect(file.file_services.current[OTHER_FILES]).toBeDefined();
  });

  it("validates the whole migration batch before mutating any file", async () => {
    const server = new DemoServer();
    await post(server, "/add_files/delete_files", {
      file_ids: [1],
      file_service_key: LOCAL_FILES,
    });

    const response = await post(server, "/add_files/migrate_files", {
      file_ids: [2, 1],
      file_service_key: OTHER_FILES,
    });

    expect(response.status).toBe(400);
    const file = await getMetadata(server, 2);
    expect(file.file_services.current[OTHER_FILES]).toBeUndefined();
  });

  it("rejects a non-local migration destination", async () => {
    const server = new DemoServer();
    const response = await post(server, "/add_files/migrate_files", {
      file_ids: [1],
      file_service_key: TRASH,
    });
    expect(response.status).toBe(400);
  });
});
