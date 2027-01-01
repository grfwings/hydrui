import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ImportFoldersResponse } from "@/api/types";
import { client } from "@/store/apiStore";
import { useToastStore } from "@/store/toastStore";

import ImportFoldersModal from "./ImportFoldersModal";

vi.mock("focus-trap-react", () => ({
  FocusTrap: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const foldersResponse: ImportFoldersResponse = {
  import_folders_paused: false,
  import_folders: [
    {
      name: "incoming",
      path: "/imports/incoming",
      paused: false,
      check_regularly: true,
      check_period: 3600,
    },
    {
      name: "archive",
      path: "/imports/archive",
      paused: true,
      check_regularly: false,
      check_period: 0,
    },
  ],
};

describe("ImportFoldersModal", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useToastStore.setState({ toasts: [] });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("shows a loading state, then lists folders without auto-checking", async () => {
    let resolveLoad: ((value: ImportFoldersResponse) => void) | undefined;
    const loadSpy = vi.spyOn(client, "getImportFolders").mockImplementation(
      () =>
        new Promise<ImportFoldersResponse>((resolve) => {
          resolveLoad = resolve;
        }),
    );
    const checkSpy = vi.spyOn(client, "checkImportFolder");

    const { unmount } = render(<ImportFoldersModal onClose={() => {}} />);

    expect(screen.getByText("Loading import folders...")).toBeVisible();
    const signal = loadSpy.mock.calls[0]?.[0];
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal?.aborted).toBe(false);

    await act(async () => {
      resolveLoad?.(foldersResponse);
    });

    expect(await screen.findByText("incoming")).toBeVisible();
    expect(screen.getByText("/imports/incoming")).toBeVisible();
    expect(screen.getByText("Every 1h")).toBeVisible();
    expect(screen.getByText("Not checked regularly")).toBeVisible();
    expect(screen.getByText("/imports/archive")).toBeVisible();
    expect(screen.getAllByText("Active")).toHaveLength(1);
    expect(screen.getAllByText("Paused")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Check All" })).toBeEnabled();
    expect(screen.getAllByRole("button", { name: "Check now" })).toHaveLength(
      2,
    );
    expect(checkSpy).not.toHaveBeenCalled();

    unmount();
    expect(signal?.aborted).toBe(true);
  });

  it("checks a single folder with a busy state and success toast", async () => {
    vi.spyOn(client, "getImportFolders").mockResolvedValue(foldersResponse);
    let resolveCheck: ((value: { checked: string[] }) => void) | undefined;
    const checkSpy = vi.spyOn(client, "checkImportFolder").mockImplementation(
      () =>
        new Promise<{ checked: string[] }>((resolve) => {
          resolveCheck = resolve;
        }),
    );

    render(<ImportFoldersModal onClose={() => {}} />);

    const buttons = await screen.findAllByRole("button", {
      name: "Check now",
    });
    fireEvent.click(buttons[0]!);

    expect(checkSpy).toHaveBeenCalledWith("incoming");
    const checkingButton = await screen.findByRole("button", {
      name: "Checking...",
    });
    expect(checkingButton).toBeDisabled();
    for (const button of screen.getAllByRole("button", { name: "Check now" })) {
      expect(button).toBeDisabled();
    }
    expect(screen.getByRole("button", { name: "Check All" })).toBeDisabled();

    await act(async () => {
      resolveCheck?.({ checked: ["incoming"] });
    });

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Check All" })).toBeEnabled();
    });
    expect(useToastStore.getState().toasts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          message: 'Checked "incoming".',
          type: "success",
        }),
      ]),
    );
  });

  it("checks all folders with an empty request body", async () => {
    vi.spyOn(client, "getImportFolders").mockResolvedValue(foldersResponse);
    const checkSpy = vi
      .spyOn(client, "checkImportFolder")
      .mockResolvedValue({ checked: ["incoming", "archive"] });

    render(<ImportFoldersModal onClose={() => {}} />);

    fireEvent.click(await screen.findByRole("button", { name: "Check All" }));

    await waitFor(() => {
      expect(checkSpy).toHaveBeenCalledTimes(1);
    });
    expect(checkSpy.mock.calls[0]).toEqual([]);
    expect(useToastStore.getState().toasts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          message: "Checked 2 import folders.",
          type: "success",
        }),
      ]),
    );
  });

  it("shows an inline error and toast when checking fails", async () => {
    vi.spyOn(client, "getImportFolders").mockResolvedValue(foldersResponse);
    vi.spyOn(client, "checkImportFolder").mockRejectedValue(
      new Error("API error: 409 - Import folders are paused."),
    );
    const onClose = vi.fn();

    render(<ImportFoldersModal onClose={onClose} />);

    fireEvent.click(
      (await screen.findAllByRole("button", { name: "Check now" }))[0]!,
    );

    expect(
      await screen.findByText("API error: 409 - Import folders are paused."),
    ).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "API error: 409 - Import folders are paused.",
    );
    expect(useToastStore.getState().toasts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          message: "API error: 409 - Import folders are paused.",
          type: "error",
        }),
      ]),
    );
    expect(onClose).not.toHaveBeenCalled();
    expect(
      screen.getAllByRole("button", { name: "Check now" })[0],
    ).toBeEnabled();
  });

  it("disables checks and explains when import folders are globally paused", async () => {
    vi.spyOn(client, "getImportFolders").mockResolvedValue({
      ...foldersResponse,
      import_folders_paused: true,
    });

    render(<ImportFoldersModal onClose={() => {}} />);

    expect(
      await screen.findByText("Import folders are paused globally in Hydrus."),
    ).toBeVisible();
    for (const button of screen.getAllByRole("button", {
      name: "Check now",
    })) {
      expect(button).toBeDisabled();
    }
    expect(screen.getByRole("button", { name: "Check All" })).toBeDisabled();
  });

  it("shows a load error and retries loading the list", async () => {
    const loadSpy = vi
      .spyOn(client, "getImportFolders")
      .mockRejectedValueOnce(new Error("Request failed (404)"))
      .mockResolvedValueOnce(foldersResponse);

    render(<ImportFoldersModal onClose={() => {}} />);

    expect(await screen.findByText("Request failed (404)")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Check All" }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByText("incoming")).toBeVisible();
    expect(loadSpy).toHaveBeenCalledTimes(2);
  });

  it("shows an empty state when there are no import folders", async () => {
    vi.spyOn(client, "getImportFolders").mockResolvedValue({
      import_folders_paused: false,
      import_folders: [],
    });

    render(<ImportFoldersModal onClose={() => {}} />);

    expect(
      await screen.findByText("No import folders are configured in Hydrus."),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Check All" }),
    ).not.toBeInTheDocument();
  });

  it("closes with Escape, the backdrop, Cancel, and the close button", async () => {
    vi.spyOn(client, "getImportFolders").mockResolvedValue(foldersResponse);
    const onClose = vi.fn();

    render(<ImportFoldersModal onClose={onClose} />);
    await screen.findByText("incoming");

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(2);

    fireEvent.click(
      document.querySelector(".import-folders-modal-backdrop") as Element,
    );
    expect(onClose).toHaveBeenCalledTimes(3);

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(4);
  });
});
