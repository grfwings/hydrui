export interface ExternalAction {
  id: string;
  name: string;
  description: string;
  url_hint: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseExternalAction(value: unknown): ExternalAction {
  if (!isRecord(value)) {
    throw new Error("Invalid external actions response");
  }
  const id = value["id"];
  const name = value["name"];
  if (typeof id !== "string" || id.length === 0) {
    throw new Error("Invalid external actions response");
  }
  if (typeof name !== "string" || name.length === 0) {
    throw new Error("Invalid external actions response");
  }
  const description = value["description"];
  const urlHint = value["url_hint"];
  return {
    id,
    name,
    description: typeof description === "string" ? description : "",
    url_hint: typeof urlHint === "string" ? urlHint : "",
  };
}

export function readExternalActionsFlag(
  body: HTMLElement | null = typeof document === "undefined"
    ? null
    : document.body,
): boolean {
  if (!body) {
    return false;
  }
  return (
    body.dataset["serverMode"] === "true" &&
    body.dataset["externalActions"] === "true"
  );
}

export async function readExternalActionError(
  response: Response,
): Promise<string> {
  const fallback = `Request failed (${response.status})`;
  try {
    const text = await response.text();
    const trimmed = text.trim();
    if (!trimmed) {
      return fallback;
    }
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (
        isRecord(parsed) &&
        typeof parsed["error"] === "string" &&
        parsed["error"].trim().length > 0
      ) {
        return parsed["error"];
      }
    } catch {
      // Fall back to the plain text response below.
    }
    return trimmed.slice(0, 300);
  } catch {
    return fallback;
  }
}

export async function fetchExternalActions(
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<ExternalAction[]> {
  const response = await fetchImpl("/external-actions", {
    method: "GET",
    headers: {
      Accept: "application/json",
    },
  });
  if (!response.ok) {
    throw new Error(await readExternalActionError(response));
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error("Invalid external actions response");
  }
  if (!Array.isArray(payload)) {
    throw new Error("Invalid external actions response");
  }
  return payload.map(parseExternalAction);
}

export async function runExternalAction(
  actionId: string,
  url: string,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<void> {
  const response = await fetchImpl("/external-actions/run", {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ action_id: actionId, url }),
  });
  if (!response.ok) {
    throw new Error(await readExternalActionError(response));
  }
}
