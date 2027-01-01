import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { FileRelationship } from "@/constants/relationships";
import { ServiceType } from "@/constants/services";
import { useServicesStore } from "@/store/servicesStore";
import { useToastStore } from "@/store/toastStore";

import DuplicateFilterModal from "./DuplicateFilterModal";

const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);
const HASH_C = "c".repeat(64);
const HASH_D = "d".repeat(64);

const mocks = vi.hoisted(() => ({
  getPotentialsCount: vi.fn(),
  getPotentialPairs: vi.fn(),
  getFileMetadataByHashes: vi.fn(),
  setFileRelationships: vi.fn(),
  searchTags: vi.fn(),
}));

vi.mock("focus-trap-react", () => ({
  FocusTrap: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock("@/components/widgets/FileViewer/FileViewer", () => ({
  default: ({ fileId }: { fileId: number }) => (
    <div data-testid={`viewer-${fileId}`}>Viewer {fileId}</div>
  ),
}));

vi.mock("@/store/apiStore", () => ({
  client: {
    getPotentialsCount: mocks.getPotentialsCount,
    getPotentialPairs: mocks.getPotentialPairs,
    getFileMetadataByHashes: mocks.getFileMetadataByHashes,
    setFileRelationships: mocks.setFileRelationships,
    searchTags: mocks.searchTags,
  },
  useApiStore: {
    subscribe: () => () => {},
  },
}));

function touchPoint(x: number, y: number, identifier = 1) {
  return { identifier, clientX: x, clientY: y };
}

function fireTouchTap(element: Element, x = 24, y = 24) {
  const point = touchPoint(x, y);
  fireEvent.touchStart(element, { touches: [point], changedTouches: [point] });
  fireEvent.touchEnd(element, {
    touches: [],
    changedTouches: [point],
  });
}

function metadata(fileId: number, hash: string) {
  return {
    file_id: fileId,
    hash,
    size: fileId * 1000,
    mime: "image/jpeg",
    width: 800,
    height: 600,
    file_services: { current: {} },
  };
}

async function renderReadyToStart(count = 1) {
  mocks.getPotentialsCount.mockResolvedValue({
    version: 1,
    hydrus_version: 1,
    potential_duplicates_count: count,
  });
  const onClose = vi.fn();
  render(<DuplicateFilterModal onClose={onClose} />);
  await screen.findByText(
    `${count} potential duplicate pair${count === 1 ? "" : "s"} found.`,
  );
  return onClose;
}

describe("DuplicateFilterModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useServicesStore.setState({
      services: {
        "irl-files": {
          name: "irl files",
          type: ServiceType.LOCAL_FILE_DOMAIN,
          type_pretty: "local file domain",
        },
      },
    });
    mocks.getPotentialsCount.mockResolvedValue({
      version: 1,
      hydrus_version: 1,
      potential_duplicates_count: 1,
    });
    mocks.getPotentialPairs.mockResolvedValue({
      version: 1,
      hydrus_version: 1,
      potential_duplicate_pairs: [[HASH_A, HASH_B]],
    });
    mocks.getFileMetadataByHashes.mockImplementation(
      async ([hashA, hashB]: string[]) => ({
        version: 1,
        hydrus_version: 1,
        metadata: [
          metadata(hashA === HASH_A ? 1 : 3, hashA ?? HASH_A),
          metadata(hashB === HASH_B ? 2 : 4, hashB ?? HASH_B),
        ],
      }),
    );
    mocks.setFileRelationships.mockResolvedValue(undefined);
    mocks.searchTags.mockResolvedValue({ tags: [] });
    vi.spyOn(useToastStore.getState().actions, "addToast").mockReturnValue(
      "toast",
    );
    useToastStore.setState({ toasts: [] });
  });

  it("starts filtering and applies left-better delete-right", async () => {
    const onClose = await renderReadyToStart();
    fireEvent.click(screen.getByRole("button", { name: "Start Filtering" }));

    await screen.findByText("File One");
    await screen.findByTestId("viewer-1");
    expect(mocks.getPotentialPairs).toHaveBeenCalledWith(
      expect.objectContaining({
        max_num_pairs: 50,
        potentials_search_type: 0,
        pixel_duplicates: 1,
        max_hamming_distance: 4,
      }),
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: "File One is better & delete other",
      }),
    );
    expect(screen.getByText("Batch complete")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Apply & finish" }));

    await waitFor(() =>
      expect(mocks.setFileRelationships).toHaveBeenCalledWith({
        relationships: [
          {
            hash_a: HASH_A,
            hash_b: HASH_B,
            relationship: FileRelationship.A_BETTER,
            do_default_content_merge: true,
            delete_b: true,
          },
        ],
      }),
    );
    expect(onClose).toHaveBeenCalledWith(true);
  });

  it("supports going back before applying and changing the decision", async () => {
    const onClose = await renderReadyToStart();
    fireEvent.click(screen.getByRole("button", { name: "Start Filtering" }));
    await screen.findByTestId("viewer-1");

    fireEvent.click(screen.getByRole("button", { name: "Skip" }));
    expect(screen.getByText("Batch complete")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await screen.findByTestId("viewer-1");
    fireEvent.click(screen.getByRole("button", { name: "Same quality" }));
    fireEvent.click(screen.getByRole("button", { name: "Apply & finish" }));

    await waitFor(() =>
      expect(mocks.setFileRelationships).toHaveBeenCalledWith({
        relationships: [
          {
            hash_a: HASH_A,
            hash_b: HASH_B,
            relationship: FileRelationship.SAME_QUALITY,
            do_default_content_merge: true,
          },
        ],
      }),
    );
    expect(onClose).toHaveBeenCalledWith(true);
  });

  it("can keep both files when marking a better file", async () => {
    const onClose = await renderReadyToStart();
    fireEvent.click(screen.getByRole("button", { name: "Start Filtering" }));
    await screen.findByTestId("viewer-1");

    fireEvent.click(
      screen.getByLabelText(
        "Delete the worse file when choosing which is better",
      ),
    );
    fireEvent.click(screen.getByTestId("viewer-1"));
    expect(
      screen.getByRole("button", { name: "File Two is better (keep both)" }),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "File Two is better (keep both)" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Apply & finish" }));

    await waitFor(() =>
      expect(mocks.setFileRelationships).toHaveBeenCalledWith({
        relationships: [
          {
            hash_a: HASH_B,
            hash_b: HASH_A,
            relationship: FileRelationship.A_BETTER,
            do_default_content_merge: true,
          },
        ],
      }),
    );
    expect(onClose).toHaveBeenCalledWith(true);
  });

  it("shows one comparison file at a time and switches on tap", async () => {
    await renderReadyToStart();
    fireEvent.click(screen.getByRole("button", { name: "Start Filtering" }));
    await screen.findByTestId("viewer-1");

    const single = document.querySelector(".duplicate-filter-single");
    expect(single).toHaveAttribute("data-active-side", "a");
    expect(
      screen.getByRole("button", {
        name: "File One is better & delete other",
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: "File Two is better & delete other",
      }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("viewer-1"));

    expect(single).toHaveAttribute("data-active-side", "b");
    expect(
      screen.getByRole("button", {
        name: "File Two is better & delete other",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Tap / click to switch to File One"),
    ).toBeInTheDocument();
  });

  it("switches comparison files on touch taps without click events", async () => {
    await renderReadyToStart();
    fireEvent.click(screen.getByRole("button", { name: "Start Filtering" }));
    await screen.findByTestId("viewer-1");

    const single = document.querySelector(".duplicate-filter-single");
    expect(single).toHaveAttribute("data-active-side", "a");

    fireTouchTap(screen.getByTestId("viewer-1"));
    expect(single).toHaveAttribute("data-active-side", "b");

    fireTouchTap(screen.getByTestId("viewer-2"));
    expect(single).toHaveAttribute("data-active-side", "a");
  });

  it("ignores a trailing synthetic click after a touch tap", async () => {
    await renderReadyToStart();
    fireEvent.click(screen.getByRole("button", { name: "Start Filtering" }));
    await screen.findByTestId("viewer-1");

    const single = document.querySelector(".duplicate-filter-single");
    const viewer = screen.getByTestId("viewer-1");

    fireTouchTap(viewer);
    expect(single).toHaveAttribute("data-active-side", "b");

    fireEvent.click(viewer);
    expect(single).toHaveAttribute("data-active-side", "b");
  });

  it("does not switch when a touch moves beyond the tap threshold", async () => {
    await renderReadyToStart();
    fireEvent.click(screen.getByRole("button", { name: "Start Filtering" }));
    await screen.findByTestId("viewer-1");

    const single = document.querySelector(".duplicate-filter-single");
    const viewer = screen.getByTestId("viewer-1");
    const start = touchPoint(20, 20);
    const end = touchPoint(20, 40);

    fireEvent.touchStart(viewer, { touches: [start], changedTouches: [start] });
    fireEvent.touchMove(viewer, { touches: [end], changedTouches: [end] });
    fireEvent.touchEnd(viewer, { touches: [], changedTouches: [end] });

    expect(single).toHaveAttribute("data-active-side", "a");
  });

  it("does not switch on multi-touch or pinch gestures", async () => {
    await renderReadyToStart();
    fireEvent.click(screen.getByRole("button", { name: "Start Filtering" }));
    await screen.findByTestId("viewer-1");

    const single = document.querySelector(".duplicate-filter-single");
    const viewer = screen.getByTestId("viewer-1");
    const first = touchPoint(20, 20, 1);
    const second = touchPoint(80, 20, 2);

    fireEvent.touchStart(viewer, {
      touches: [first],
      changedTouches: [first],
    });
    fireEvent.touchStart(viewer, {
      touches: [first, second],
      changedTouches: [second],
    });
    fireEvent.touchEnd(viewer, {
      touches: [],
      changedTouches: [first, second],
    });

    expect(single).toHaveAttribute("data-active-side", "a");
  });

  it("does not switch when touching interactive or media elements", async () => {
    await renderReadyToStart();
    fireEvent.click(screen.getByRole("button", { name: "Start Filtering" }));
    await screen.findByTestId("viewer-1");

    const single = document.querySelector(".duplicate-filter-single");
    const viewer = screen.getByTestId("viewer-1");

    const control = document.createElement("button");
    control.type = "button";
    viewer.appendChild(control);
    fireTouchTap(control);
    expect(single).toHaveAttribute("data-active-side", "a");
    control.remove();

    const video = document.createElement("video");
    viewer.appendChild(video);
    fireTouchTap(video);
    expect(single).toHaveAttribute("data-active-side", "a");
    video.remove();
  });

  it("updates preparation options without losing event values", async () => {
    await renderReadyToStart(3);

    fireEvent.change(screen.getByLabelText("File domain"), {
      target: { value: "irl-files" },
    });
    fireEvent.change(screen.getByLabelText("Pair match"), {
      target: { value: "1" },
    });
    fireEvent.change(screen.getByLabelText("Pixel duplicates"), {
      target: { value: "2" },
    });
    fireEvent.change(screen.getByLabelText("Max search distance"), {
      target: { value: "8" },
    });
    fireEvent.change(screen.getByLabelText("Pair order"), {
      target: { value: "4" },
    });
    fireEvent.click(screen.getByLabelText("Ascending sort"));
    fireEvent.click(screen.getByLabelText("Group mode"));

    expect(screen.getByLabelText("File domain")).toHaveValue("irl-files");
    expect(screen.getByLabelText("Pair match")).toHaveValue("1");
    expect(screen.getByLabelText("Pixel duplicates")).toHaveValue("2");
    expect(screen.getByLabelText("Max search distance")).toHaveValue(8);
    expect(screen.getByLabelText("Pair order")).toHaveValue("4");
    expect(screen.getByLabelText("Ascending sort")).toBeChecked();
    expect(screen.getByLabelText("Group mode")).toBeChecked();

    await waitFor(() =>
      expect(
        mocks.getPotentialsCount.mock.calls.some(
          ([params]) =>
            params &&
            params.file_service_key === "irl-files" &&
            params.potentials_search_type === 1 &&
            params.pixel_duplicates === 2 &&
            params.max_hamming_distance === 8,
        ),
      ).toBe(true),
    );
  });

  it("disables starting when there are no potential pairs", async () => {
    await renderReadyToStart(0);
    expect(
      screen.getByRole("button", { name: "Start Filtering" }),
    ).toBeDisabled();
  });

  it("fetches the next batch after applying and continues", async () => {
    mocks.getPotentialPairs
      .mockResolvedValueOnce({
        version: 1,
        hydrus_version: 1,
        potential_duplicate_pairs: [[HASH_A, HASH_B]],
      })
      .mockResolvedValueOnce({
        version: 1,
        hydrus_version: 1,
        potential_duplicate_pairs: [[HASH_C, HASH_D]],
      });
    await renderReadyToStart(2);
    fireEvent.click(screen.getByRole("button", { name: "Start Filtering" }));
    await screen.findByTestId("viewer-1");
    fireEvent.click(screen.getByRole("button", { name: "Not related" }));

    fireEvent.click(screen.getByRole("button", { name: "Apply & continue" }));

    await waitFor(() => expect(mocks.setFileRelationships).toHaveBeenCalled());
    await screen.findByTestId("viewer-3");
    expect(mocks.getPotentialPairs).toHaveBeenCalledTimes(2);
  });
});
