import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { HydrusPageType } from "@/constants/imports";
import { ServiceType } from "@/constants/services";
import { useServicesStore } from "@/store/servicesStore";
import { useToastStore } from "@/store/toastStore";

import NewPageChooserModal from "./NewPageChooserModal";

const mocks = vi.hoisted(() => ({
  createHydrusPage: vi.fn(),
  searchTags: vi.fn(),
}));

vi.mock("focus-trap-react", () => ({
  FocusTrap: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock("@/store/apiStore", () => ({
  client: {
    searchTags: mocks.searchTags,
  },
  useApiStore: {
    subscribe: () => () => {},
  },
}));

vi.mock("@/store/pageStore", () => ({
  usePageActions: () => ({
    createHydrusPage: mocks.createHydrusPage,
  }),
}));

function addSearchTerm(term: string) {
  const input = screen.getByPlaceholderText(/Add tag|Search tags/);
  fireEvent.change(input, { target: { value: term } });
  fireEvent.keyDown(input, { key: "Enter" });
}

describe("NewPageChooserModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createHydrusPage.mockResolvedValue("new-page-key");
    mocks.searchTags.mockResolvedValue({ tags: [] });
    useServicesStore.setState({
      services: {
        "audio-files": {
          name: "audio files",
          type: ServiceType.LOCAL_FILE_DOMAIN,
          type_pretty: "local file domain",
        },
        "irl-files": {
          name: "irl files",
          type: ServiceType.LOCAL_FILE_DOMAIN,
          type_pretty: "local file domain",
        },
        "combined-media": {
          name: "combined local file domains",
          type: ServiceType.COMBINED_LOCAL_MEDIA,
          type_pretty: "virtual combined local media domain",
        },
        trash: {
          name: "trash",
          type: ServiceType.LOCAL_FILE_TRASH_DOMAIN,
          type_pretty: "local trash file domain",
        },
      },
    });
    vi.spyOn(useToastStore.getState().actions, "addToast").mockReturnValue(
      "toast",
    );
  });

  it("requires a search tag for a File Search page and passes the chosen domain", async () => {
    const onClose = vi.fn();
    render(<NewPageChooserModal onClose={onClose} />);

    expect(screen.getByRole("button", { name: "Create Page" })).toBeDisabled();
    expect(screen.getByLabelText("File domain")).toHaveValue("combined-media");

    fireEvent.change(screen.getByLabelText("File domain"), {
      target: { value: "irl-files" },
    });
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "IRL inbox" },
    });
    addSearchTerm("system:inbox");
    fireEvent.click(screen.getByRole("button", { name: "Create Page" }));

    await waitFor(() =>
      expect(mocks.createHydrusPage).toHaveBeenCalledWith({
        pageType: HydrusPageType.FILE_SEARCH,
        fileServiceKey: "irl-files",
        pageName: "IRL inbox",
        tags: ["system:inbox"],
      }),
    );
    expect(onClose).toHaveBeenCalled();
  });

  it("creates downloader pages without search or domain fields", async () => {
    const onClose = vi.fn();
    render(<NewPageChooserModal onClose={onClose} />);

    fireEvent.change(screen.getByLabelText("Page type"), {
      target: { value: String(HydrusPageType.URL_DOWNLOADER) },
    });
    expect(screen.queryByLabelText("File domain")).not.toBeInTheDocument();
    expect(
      screen.queryByPlaceholderText("Search tags..."),
    ).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "My URLs" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create Page" }));

    await waitFor(() =>
      expect(mocks.createHydrusPage).toHaveBeenCalledWith({
        pageType: HydrusPageType.URL_DOWNLOADER,
        pageName: "My URLs",
      }),
    );
    expect(onClose).toHaveBeenCalled();
  });

  it("does not send a name for Simple Downloader pages", async () => {
    render(<NewPageChooserModal onClose={() => {}} />);

    fireEvent.change(screen.getByLabelText("Page type"), {
      target: { value: String(HydrusPageType.SIMPLE_DOWNLOADER) },
    });
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Ignored" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create Page" }));

    await waitFor(() =>
      expect(mocks.createHydrusPage).toHaveBeenCalledWith({
        pageType: HydrusPageType.SIMPLE_DOWNLOADER,
      }),
    );
  });

  it("shows an error toast and stays open when creation fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.createHydrusPage.mockRejectedValue(new Error("nope"));
    const onClose = vi.fn();
    render(<NewPageChooserModal onClose={onClose} />);

    fireEvent.click(screen.getByRole("button", { name: "Create Page" }));
    fireEvent.change(screen.getByLabelText("Page type"), {
      target: { value: String(HydrusPageType.GALLERY_DOWNLOADER) },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create Page" }));

    await waitFor(() =>
      expect(useToastStore.getState().actions.addToast).toHaveBeenCalledWith(
        "Failed to create a Hydrus page.",
        "error",
      ),
    );
    expect(onClose).not.toHaveBeenCalled();
  });
});
