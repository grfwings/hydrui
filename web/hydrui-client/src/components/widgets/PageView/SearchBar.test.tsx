import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { SortFilesBy } from "@/constants/sort";

import { SearchBar } from "./SearchBar";

describe("SearchBar file domain", () => {
  it("lists file domains and reports domain switches", () => {
    const setFileServiceKey = vi.fn();
    render(
      <SearchBar
        searchTags={["cat"]}
        addSearchTag={vi.fn()}
        removeSearchTag={vi.fn()}
        controls={{
          searchSort: SortFilesBy.IMPORT_TIME,
          searchAscending: false,
          fileServiceKey: "audio-key",
          fileDomains: [
            { serviceKey: "audio-key", name: "audio files" },
            { serviceKey: "files-key", name: "my files" },
            { serviceKey: "trash", name: "trash" },
          ],
          searchStatus: "loaded",
          searchError: null,
          autoSearch: true,
          setSearchSort: vi.fn(),
          setSearchAscending: vi.fn(),
          setFileServiceKey,
          performSearch: vi.fn(),
          setAutoSearch: vi.fn(),
        }}
      />,
    );

    const select = screen.getByLabelText("File domain");
    expect(select).toHaveValue("audio-key");
    expect(
      Array.from((select as HTMLSelectElement).options).map(
        (option) => option.textContent,
      ),
    ).toEqual(["All local files", "audio files", "my files", "trash"]);

    fireEvent.change(select, { target: { value: "files-key" } });
    expect(setFileServiceKey).toHaveBeenCalledWith("files-key");

    fireEvent.change(select, { target: { value: "" } });
    expect(setFileServiceKey).toHaveBeenCalledWith(null);
  });
});
