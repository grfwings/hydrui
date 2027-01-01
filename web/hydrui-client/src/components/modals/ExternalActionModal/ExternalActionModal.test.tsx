import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useToastStore } from "@/store/toastStore";
import {
  ExternalAction,
  fetchExternalActions,
  runExternalAction,
} from "@/utils/externalActions";

import ExternalActionModal from "./ExternalActionModal";

vi.mock("focus-trap-react", () => ({
  FocusTrap: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock("@/utils/externalActions", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/utils/externalActions")>();
  return {
    ...actual,
    fetchExternalActions: vi.fn(),
    runExternalAction: vi.fn(),
  };
});

const actions: ExternalAction[] = [
  {
    id: "album-download",
    name: "Download album",
    description: "Download an album into Hydrus.",
    url_hint: "https://example.test/a/<id>",
  },
  {
    id: "mirror-download",
    name: "Download mirror",
    description: "Download a mirror into Hydrus.",
    url_hint: "https://mirror.example.test/m/<id>",
  },
];

describe("ExternalActionModal", () => {
  beforeEach(() => {
    vi.mocked(fetchExternalActions).mockReset();
    vi.mocked(runExternalAction).mockReset();
    useToastStore.setState({ toasts: [] });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("validates the URL, switches actions, and closes with a success toast", async () => {
    vi.mocked(runExternalAction).mockResolvedValue(undefined);
    const onClose = vi.fn();
    render(<ExternalActionModal actions={actions} onClose={onClose} />);

    expect(screen.getByText("Download an album into Hydrus.")).toBeVisible();
    expect(screen.getByText("https://example.test/a/<id>")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Run Action" }));
    expect(await screen.findByText("Enter a URL.")).toBeVisible();
    expect(runExternalAction).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Action"), {
      target: { value: "mirror-download" },
    });
    expect(screen.getByText("Download a mirror into Hydrus.")).toBeVisible();
    expect(
      screen.getByText("https://mirror.example.test/m/<id>"),
    ).toBeVisible();

    fireEvent.change(screen.getByLabelText("URL"), {
      target: { value: "  https://mirror.example.test/m/abc  " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Run Action" }));

    await waitFor(() => {
      expect(runExternalAction).toHaveBeenCalledWith(
        "mirror-download",
        "https://mirror.example.test/m/abc",
      );
    });
    await waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
    expect(useToastStore.getState().toasts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ message: "action started", type: "success" }),
      ]),
    );
  });

  it("shows a loading state while starting", async () => {
    let resolveRun: (() => void) | undefined;
    vi.mocked(runExternalAction).mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveRun = resolve;
        }),
    );
    const onClose = vi.fn();
    render(<ExternalActionModal actions={actions} onClose={onClose} />);

    fireEvent.change(screen.getByLabelText("URL"), {
      target: { value: "https://example.test/a/id" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Run Action" }));

    const startingButton = await screen.findByRole("button", {
      name: "Starting...",
    });
    expect(startingButton).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();

    resolveRun?.();
    await waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
  });

  it("shows inline and toast errors from failed runs", async () => {
    vi.mocked(runExternalAction).mockRejectedValue(
      new Error("url is not allowed for this action"),
    );
    const onClose = vi.fn();
    render(<ExternalActionModal actions={actions} onClose={onClose} />);

    fireEvent.change(screen.getByLabelText("URL"), {
      target: { value: "https://example.test/b/id" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Run Action" }));

    expect(
      await screen.findByText("url is not allowed for this action"),
    ).toBeVisible();
    expect(onClose).not.toHaveBeenCalled();
    expect(useToastStore.getState().toasts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          message: "url is not allowed for this action",
          type: "error",
        }),
      ]),
    );
  });

  it("fetches actions on mount when none are provided and supports closing", async () => {
    vi.mocked(fetchExternalActions).mockResolvedValue(actions);
    const onClose = vi.fn();
    render(<ExternalActionModal onClose={onClose} />);

    expect(screen.getByText("Loading actions...")).toBeVisible();
    expect(
      await screen.findByText("Download an album into Hydrus."),
    ).toBeVisible();
    expect(fetchExternalActions).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(2);

    fireEvent.click(
      document.querySelector(".external-action-modal-backdrop") as Element,
    );
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it("shows a load error when actions cannot be fetched", async () => {
    vi.mocked(fetchExternalActions).mockRejectedValue(
      new Error("Request failed (401)"),
    );
    render(<ExternalActionModal onClose={() => {}} />);

    expect(await screen.findByText("Request failed (401)")).toBeVisible();
    expect(screen.getByRole("button", { name: "Run Action" })).toBeDisabled();
  });
});
