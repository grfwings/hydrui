import { fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useShortcut } from "@/hooks/useShortcut";
import { useUploadStore } from "@/store/uploadStore";

import UploadFailuresModal from "./UploadFailuresModal";

vi.mock("focus-trap-react", () => ({
  FocusTrap: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const sampleFailures = [
  {
    filename: "broken.jpg",
    reason: "unsupported file",
    outcome: "failed" as const,
  },
  {
    filename: "tiny.png",
    reason: "too small",
    outcome: "vetoed" as const,
  },
];

const EscapeProbe: React.FC<{
  onEscape: () => void;
}> = ({ onEscape }) => {
  useShortcut({ Escape: onEscape });
  return null;
};

describe("UploadFailuresModal", () => {
  beforeEach(() => {
    useUploadStore.setState({ failures: [], isModalOpen: false });
  });

  it("renders nothing when closed", () => {
    useUploadStore.setState({ failures: sampleFailures });

    render(<UploadFailuresModal />);

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("lists failed filenames and reasons with dialog semantics", () => {
    useUploadStore.setState({ failures: sampleFailures, isModalOpen: true });

    render(<UploadFailuresModal />);

    const dialog = screen.getByRole("dialog", { name: "Upload failures" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(screen.getByText("2 files failed or skipped")).toBeInTheDocument();
    expect(screen.getByText("broken.jpg")).toBeInTheDocument();
    expect(screen.getByText("unsupported file")).toBeInTheDocument();
    expect(screen.getByText("tiny.png")).toBeInTheDocument();
    expect(screen.getByText("too small")).toBeInTheDocument();
  });

  it("closes from the footer Close button", () => {
    useUploadStore.setState({ failures: sampleFailures, isModalOpen: true });

    render(<UploadFailuresModal />);

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(useUploadStore.getState().isModalOpen).toBe(false);
  });

  it("closes from the header close button", () => {
    useUploadStore.setState({ failures: sampleFailures, isModalOpen: true });

    render(<UploadFailuresModal />);

    fireEvent.click(
      screen.getByRole("button", { name: "Close upload failures" }),
    );
    expect(useUploadStore.getState().isModalOpen).toBe(false);
  });

  it("closes with Escape", () => {
    useUploadStore.setState({ failures: sampleFailures, isModalOpen: true });

    render(<UploadFailuresModal />);

    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(useUploadStore.getState().isModalOpen).toBe(false);
  });

  it("does not intercept Escape while closed", () => {
    const onEscape = vi.fn();

    render(
      <>
        <EscapeProbe onEscape={onEscape} />
        <UploadFailuresModal />
      </>,
    );

    fireEvent.keyDown(document.body, { key: "Escape" });

    expect(onEscape).toHaveBeenCalledTimes(1);
  });
});
