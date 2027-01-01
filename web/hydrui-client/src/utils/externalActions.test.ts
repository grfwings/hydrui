import { afterEach, describe, expect, it, vi } from "vitest";

import {
  fetchExternalActions,
  readExternalActionError,
  readExternalActionsFlag,
  runExternalAction,
} from "./externalActions";

function fakeResponse(options: {
  ok: boolean;
  status: number;
  json?: () => Promise<unknown>;
  text?: () => Promise<string>;
}): Response {
  return {
    ok: options.ok,
    status: options.status,
    json:
      options.json ??
      (async () => {
        throw new Error("no json");
      }),
    text: options.text ?? (async () => ""),
  } as unknown as Response;
}

describe("externalActions utilities", () => {
  afterEach(() => {
    delete document.body.dataset["serverMode"];
    delete document.body.dataset["externalActions"];
  });

  it("reads the feature flag from body dataset only in server mode", () => {
    const body = document.createElement("body");
    expect(readExternalActionsFlag(body)).toBe(false);

    body.dataset["externalActions"] = "true";
    expect(readExternalActionsFlag(body)).toBe(false);

    body.dataset["serverMode"] = "true";
    expect(readExternalActionsFlag(body)).toBe(true);

    body.dataset["externalActions"] = "false";
    expect(readExternalActionsFlag(body)).toBe(false);
    expect(readExternalActionsFlag(null)).toBe(false);

    document.body.dataset["serverMode"] = "true";
    document.body.dataset["externalActions"] = "true";
    expect(readExternalActionsFlag()).toBe(true);
  });

  it("fetches and parses the external actions list", async () => {
    const fetchMock = vi.fn(async () =>
      fakeResponse({
        ok: true,
        status: 200,
        json: async () => [
          {
            id: "album-download",
            name: "Download album",
            description: "Download an album.",
            url_hint: "https://example.test/a/<id>",
          },
        ],
      }),
    );

    const actions = await fetchExternalActions(
      fetchMock as unknown as typeof fetch,
    );

    expect(fetchMock).toHaveBeenCalledWith(
      "/external-actions",
      expect.objectContaining({ method: "GET" }),
    );
    expect(actions).toEqual([
      {
        id: "album-download",
        name: "Download album",
        description: "Download an album.",
        url_hint: "https://example.test/a/<id>",
      },
    ]);
  });

  it("rejects malformed list responses and parses server errors", async () => {
    const malformedFetch = vi.fn(async () =>
      fakeResponse({
        ok: true,
        status: 200,
        json: async () => ({ actions: [] }),
      }),
    );
    await expect(
      fetchExternalActions(malformedFetch as unknown as typeof fetch),
    ).rejects.toThrow("Invalid external actions response");

    const invalidItemFetch = vi.fn(async () =>
      fakeResponse({
        ok: true,
        status: 200,
        json: async () => [{ id: "", name: "Missing id" }],
      }),
    );
    await expect(
      fetchExternalActions(invalidItemFetch as unknown as typeof fetch),
    ).rejects.toThrow("Invalid external actions response");

    const jsonErrorFetch = vi.fn(async () =>
      fakeResponse({
        ok: false,
        status: 400,
        text: async () => JSON.stringify({ error: "url is not allowed" }),
      }),
    );
    await expect(
      fetchExternalActions(jsonErrorFetch as unknown as typeof fetch),
    ).rejects.toThrow("url is not allowed");
  });

  it("parses plain text, invalid JSON, and empty error responses", async () => {
    await expect(
      readExternalActionError(
        fakeResponse({
          ok: false,
          status: 502,
          text: async () => "Bad gateway",
        }),
      ),
    ).resolves.toBe("Bad gateway");

    await expect(
      readExternalActionError(
        fakeResponse({
          ok: false,
          status: 400,
          text: async () => "{not-json",
        }),
      ),
    ).resolves.toBe("{not-json");

    await expect(
      readExternalActionError(
        fakeResponse({
          ok: false,
          status: 500,
          text: async () => "   ",
        }),
      ),
    ).resolves.toBe("Request failed (500)");
  });

  it("runs an action with strict JSON request and parses errors", async () => {
    const fetchMock = vi.fn(async () =>
      fakeResponse({
        ok: true,
        status: 202,
        json: async () => ({ status: "started" }),
      }),
    );

    await runExternalAction(
      "album-download",
      "https://example.test/a/id",
      fetchMock as unknown as typeof fetch,
    );

    expect(fetchMock).toHaveBeenCalledWith(
      "/external-actions/run",
      expect.objectContaining({
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          action_id: "album-download",
          url: "https://example.test/a/id",
        }),
      }),
    );

    const errorFetch = vi.fn(async () =>
      fakeResponse({
        ok: false,
        status: 429,
        text: async () =>
          JSON.stringify({
            error: "external action concurrency limit reached",
          }),
      }),
    );
    await expect(
      runExternalAction(
        "album-download",
        "https://example.test/a/id",
        errorFetch as unknown as typeof fetch,
      ),
    ).rejects.toThrow("external action concurrency limit reached");
  });
});
