import { describe, expect, it } from "vitest";

import { HydrusPageType } from "@/constants/imports";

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

interface DemoPage {
  page_key: string;
  page_type?: number;
  pages?: DemoPage[];
}

function findPage(pages: DemoPage[], pageKey: string): DemoPage | undefined {
  for (const page of pages) {
    if (page.page_key === pageKey) {
      return page;
    }
    const found = findPage(page.pages ?? [], pageKey);
    if (found) {
      return found;
    }
  }
  return undefined;
}

async function getPages(server: DemoServer) {
  const response = await server.handle(
    new Request("http://localhost/manage_pages/get_pages"),
    new Blob(),
  );
  return (await response.json()) as {
    version: number;
    pages: DemoPage;
  };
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

describe("demo page management", () => {
  it("reports an API version that supports new and close page", async () => {
    const server = new DemoServer();
    const { version } = await getPages(server);
    expect(version).toBe(97);
  });

  it("creates a page inside a page of pages", async () => {
    const server = new DemoServer();
    const parentResponse = await post(server, "/manage_pages/new_page", {
      page_type: HydrusPageType.PAGE_OF_PAGES,
      page_name: "Group",
    });
    const parent = (await parentResponse.json()) as DemoPage;

    const childResponse = await post(server, "/manage_pages/new_page", {
      page_type: HydrusPageType.FILE_SEARCH,
      page_name: "Search",
      page_of_pages_key: parent.page_key,
      focus_page: false,
    });
    const child = (await childResponse.json()) as DemoPage;

    const { pages } = await getPages(server);
    const storedParent = findPage([pages], parent.page_key);
    expect(storedParent?.pages?.map((page) => page.page_key)).toContain(
      child.page_key,
    );
    expect(findPage([pages], child.page_key)).toBeDefined();
  });

  it("rejects a parent page that is not a page of pages", async () => {
    const server = new DemoServer();
    const parentResponse = await post(server, "/manage_pages/new_page", {
      page_type: HydrusPageType.FILE_SEARCH,
      page_name: "Search",
    });
    const parent = (await parentResponse.json()) as DemoPage;

    const response = await post(server, "/manage_pages/new_page", {
      page_type: HydrusPageType.FILE_SEARCH,
      page_of_pages_key: parent.page_key,
    });

    expect(response.status).toBe(404);
  });

  it("closes a page of pages from its parent and removes its children", async () => {
    const server = new DemoServer();
    const parentResponse = await post(server, "/manage_pages/new_page", {
      page_type: HydrusPageType.PAGE_OF_PAGES,
      page_name: "Group",
    });
    const parent = (await parentResponse.json()) as DemoPage;
    const childResponse = await post(server, "/manage_pages/new_page", {
      page_type: HydrusPageType.FILE_SEARCH,
      page_name: "Search",
      page_of_pages_key: parent.page_key,
    });
    const child = (await childResponse.json()) as DemoPage;

    const closeResponse = await post(server, "/manage_pages/close_page", {
      page_key: parent.page_key,
    });
    expect(closeResponse.status).toBe(204);

    const { pages } = await getPages(server);
    expect(findPage([pages], parent.page_key)).toBeUndefined();
    expect(findPage([pages], child.page_key)).toBeUndefined();

    const childInfo = await server.handle(
      new Request(
        `http://localhost/manage_pages/get_page_info?page_key=${child.page_key}`,
      ),
      new Blob(),
    );
    expect(childInfo.status).toBe(404);
  });

  it("closes a nested page from its parent", async () => {
    const server = new DemoServer();
    const parentResponse = await post(server, "/manage_pages/new_page", {
      page_type: HydrusPageType.PAGE_OF_PAGES,
      page_name: "Group",
    });
    const parent = (await parentResponse.json()) as DemoPage;
    const childResponse = await post(server, "/manage_pages/new_page", {
      page_type: HydrusPageType.FILE_SEARCH,
      page_name: "Search",
      page_of_pages_key: parent.page_key,
    });
    const child = (await childResponse.json()) as DemoPage;

    const closeResponse = await post(server, "/manage_pages/close_page", {
      page_key: child.page_key,
    });
    expect(closeResponse.status).toBe(204);

    const { pages } = await getPages(server);
    const storedParent = findPage([pages], parent.page_key);
    expect(storedParent?.pages).toBeDefined();
    expect(storedParent?.pages?.map((page) => page.page_key)).not.toContain(
      child.page_key,
    );
  });

  it("fills a new file search page with the demo's search results", async () => {
    const server = new DemoServer();
    const response = await post(server, "/manage_pages/new_page", {
      page_type: HydrusPageType.FILE_SEARCH,
      page_name: "Search",
      tags: ["system:has audio"],
      focus_page: false,
    });
    const created = (await response.json()) as DemoPage;

    const infoResponse = await server.handle(
      new Request(
        `http://localhost/manage_pages/get_page_info?page_key=${created.page_key}`,
      ),
      new Blob(),
    );
    const info = (await infoResponse.json()) as {
      page_info: { media: { num_files: number; hash_ids: number[] } };
    };

    expect(info.page_info.media).toEqual({ num_files: 1, hash_ids: [2] });
  });

  it("acknowledges refresh_page and leaves the page ready", async () => {
    const server = new DemoServer();
    const response = await post(server, "/manage_pages/refresh_page", {
      page_key: "any-page",
    });

    expect(response.status).toBe(204);
  });
});
