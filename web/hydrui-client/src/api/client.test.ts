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
