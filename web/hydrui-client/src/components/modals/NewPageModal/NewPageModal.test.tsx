import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import NewPageModal from "./NewPageModal";

vi.mock("focus-trap-react", () => ({
  FocusTrap: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock("@/store/apiStore", () => ({
  client: {
    searchTags: vi.fn(async () => ({
      version: 97,
      hydrus_version: 697,
      tags: [],
    })),
  },
  useApiStore: {
    subscribe: () => () => {},
  },
}));

interface RenderOptions {
  requireSearch: boolean;
  onCreate?: (values: { pageName: string; tags: string[] }) => void;
  onCancel?: () => void;
}

function renderModal({
  requireSearch,
  onCreate = vi.fn(),
  onCancel = vi.fn(),
}: RenderOptions) {
  render(
    <NewPageModal
      title="New File Search Page"
      requireSearch={requireSearch}
      onCancel={onCancel}
      onCreate={onCreate}
    />,
  );
  return { onCreate, onCancel };
}

function addSearchTerm(term: string) {
  const input = screen.getByPlaceholderText(/Add tag|Search tags/);
  fireEvent.change(input, { target: { value: term } });
  fireEvent.keyDown(input, { key: "Enter" });
}

describe("NewPageModal", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("keeps Create Page disabled until a search term is added", () => {
    const { onCreate } = renderModal({ requireSearch: true });

    const create = screen.getByRole("button", { name: "Create Page" });
    expect(create).toBeDisabled();
    expect(
      screen.getByText(
        "Add at least one search term. Use system:everything to show all files.",
      ),
    ).toBeInTheDocument();

    fireEvent.click(create);
    expect(onCreate).not.toHaveBeenCalled();

    addSearchTerm("system:everything");

    expect(
      screen.queryByText(
        "Add at least one search term. Use system:everything to show all files.",
      ),
    ).not.toBeInTheDocument();
    expect(create).toBeEnabled();
  });

  it("passes the raw name and the entered tags to onCreate", () => {
    const { onCreate } = renderModal({ requireSearch: true });

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "  My Search  " },
    });
    addSearchTerm("system:inbox");
    addSearchTerm("solo");

    fireEvent.click(screen.getByRole("button", { name: "Create Page" }));

    expect(onCreate).toHaveBeenCalledWith({
      pageName: "  My Search  ",
      tags: ["system:inbox", "solo"],
    });
  });

  it("ignores a duplicate search term", () => {
    const { onCreate } = renderModal({ requireSearch: true });

    addSearchTerm("solo");
    addSearchTerm("solo");

    fireEvent.click(screen.getByRole("button", { name: "Create Page" }));

    expect(onCreate).toHaveBeenCalledWith({ pageName: "", tags: ["solo"] });
  });

  it("submits with Enter from the name field", () => {
    const { onCreate } = renderModal({ requireSearch: false });

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Downloads" },
    });
    fireEvent.keyDown(screen.getByLabelText("Name"), { key: "Enter" });

    expect(onCreate).toHaveBeenCalledWith({
      pageName: "Downloads",
      tags: [],
    });
  });

  it("cancels with Escape or the Cancel button", () => {
    const { onCancel } = renderModal({ requireSearch: false });

    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(2);
  });

  it("creates immediately without a search field when no search is required", () => {
    const { onCreate } = renderModal({ requireSearch: false });

    expect(screen.queryByPlaceholderText("Search tags...")).toBeNull();
    const create = screen.getByRole("button", { name: "Create Page" });
    expect(create).toBeEnabled();

    fireEvent.click(create);

    expect(onCreate).toHaveBeenCalledWith({ pageName: "", tags: [] });
  });
});
