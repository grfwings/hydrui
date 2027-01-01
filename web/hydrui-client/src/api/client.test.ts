import { describe, expect, it } from "vitest";

import { HydrusClient } from "./client";
import { HttpClient, HttpRequestOptions, HttpResponse } from "./types";

class RecordingHttpClient implements HttpClient {
  requests: { url: string; options: HttpRequestOptions }[] = [];

  constructor(private readonly body: object) {}

  async fetch(url: string, options: HttpRequestOptions): Promise<HttpResponse> {
    this.requests.push({ url, options });
    return new Response(JSON.stringify(this.body), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }
}

const pagesBody = {
  version: 97,
  hydrus_version: 697,
  pages: {
    name: "top pages notebook",
    page_key: "root",
    page_state: 0,
    page_type: 10,
    is_media_page: false,
    selected: true,
    pages: [],
  },
};

describe("HydrusClient caching", () => {
  // Hydrus marks API responses "max-age=4". A cached get_pages response would
  // still list a page that Hydrui just closed.
  it("bypasses the browser cache for API requests", async () => {
    const http = new RecordingHttpClient(pagesBody);
    const client = new HydrusClient("http://hydrus.test", "key", http);

    await client.getPages();
    await client.closePage("page");

    expect(http.requests.map((request) => request.options.cache)).toEqual([
      "no-store",
      "no-store",
    ]);
  });

  it("bypasses the browser cache when verifying an access key", async () => {
    const http = new RecordingHttpClient({});
    const client = new HydrusClient("http://hydrus.test", "key", http);

    await client.verifyAccessKey();

    expect(http.requests[0]?.options.cache).toBe("no-store");
  });
});

class StubHttpClient implements HttpClient {
  requests: { url: string; options: HttpRequestOptions }[] = [];

  constructor(
    private readonly respond: (
      url: string,
      options: HttpRequestOptions,
    ) => HttpResponse,
  ) {}

  async fetch(url: string, options: HttpRequestOptions): Promise<HttpResponse> {
    this.requests.push({ url, options });
    return this.respond(url, options);
  }
}

function jsonHttpResponse(body: object, status = 200): HttpResponse {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("HydrusClient import folders", () => {
  const foldersBody = {
    import_folders_paused: false,
    import_folders: [
      {
        name: "incoming",
        path: "/imports/incoming",
        paused: false,
        check_regularly: true,
        check_period: 3600,
        last_checked: 1700000000,
        check_now: false,
        counts: {
          total: 216,
          pending: 0,
          new: 20,
          already_in_db: 2,
          ignored: 0,
          failed: 0,
          deleted: 0,
          skipped: 0,
        },
        extra_field: "ignored",
      },
    ],
  };

  it("fetches import folders with the abort signal and cache bypass", async () => {
    const http = new StubHttpClient(() => jsonHttpResponse(foldersBody));
    const client = new HydrusClient("http://hydrus.test", "key", http);
    const controller = new AbortController();

    const response = await client.getImportFolders(controller.signal);

    expect(http.requests).toHaveLength(1);
    expect(http.requests[0]?.url).toBe(
      "http://hydrus.test/manage_import_folders/get_import_folders",
    );
    expect(http.requests[0]?.options.method).toBe("GET");
    expect(http.requests[0]?.options.cache).toBe("no-store");
    expect(http.requests[0]?.options.signal).toBe(controller.signal);
    expect(response).toEqual({
      import_folders_paused: false,
      import_folders: [
        {
          name: "incoming",
          path: "/imports/incoming",
          paused: false,
          check_regularly: true,
          check_period: 3600,
          last_checked: 1700000000,
          check_now: false,
          counts: {
            total: 216,
            pending: 0,
            new: 20,
            already_in_db: 2,
            ignored: 0,
            failed: 0,
            deleted: 0,
            skipped: 0,
          },
          extra_field: "ignored",
        },
      ],
    });
  });

  it("checks one import folder by name", async () => {
    const http = new StubHttpClient(() =>
      jsonHttpResponse({ checked: ["incoming"], requested_at: 1700000100 }),
    );
    const client = new HydrusClient("http://hydrus.test", "key", http);

    const response = await client.checkImportFolder("incoming");

    expect(http.requests).toHaveLength(1);
    expect(http.requests[0]?.url).toBe(
      "http://hydrus.test/manage_import_folders/check_import_folder",
    );
    expect(http.requests[0]?.options.method).toBe("POST");
    expect(http.requests[0]?.options.cache).toBe("no-store");
    expect(http.requests[0]?.options.body).toBe(
      JSON.stringify({ name: "incoming" }),
    );
    expect(response).toEqual({
      checked: ["incoming"],
      requested_at: 1700000100,
    });
  });

  it("checks all import folders with an empty body", async () => {
    const http = new StubHttpClient(() =>
      jsonHttpResponse({
        checked: ["incoming", "archive"],
        requested_at: 1700000100,
      }),
    );
    const client = new HydrusClient("http://hydrus.test", "key", http);

    const response = await client.checkImportFolder();

    expect(http.requests[0]?.options.body).toBe("{}");
    expect(response.checked).toEqual(["incoming", "archive"]);
    expect(response.requested_at).toBe(1700000100);
  });

  it("surfaces Hydrus JSON errors such as paused or missing folders", async () => {
    const http = new StubHttpClient(() =>
      jsonHttpResponse(
        {
          error: "Import folders are paused.",
          exception_type: "ConflictException",
          status_code: 409,
        },
        409,
      ),
    );
    const client = new HydrusClient("http://hydrus.test", "key", http);

    await expect(client.checkImportFolder("missing")).rejects.toThrow(
      "API error: 409 - Import folders are paused.",
    );
  });
});
