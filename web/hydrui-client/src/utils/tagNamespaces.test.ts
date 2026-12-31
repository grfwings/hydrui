import { describe, expect, it } from "vitest";

import {
  ALL_NAMESPACES,
  UNNAMESPACED_NAMESPACE,
  filterTagsByNamespace,
  formatNamespaceLabel,
  getNamespaceOptions,
  getTagNamespace,
  namespaceFilterToSelectValue,
  selectValueToNamespaceFilter,
} from "./tagNamespaces";

describe("getTagNamespace", () => {
  it("returns the prefix before the first colon", () => {
    expect(getTagNamespace("character:alice")).toBe("character");
    expect(getTagNamespace("a:b:c")).toBe("a");
  });

  it("returns the unnamespaced pseudo-namespace for unnamespaced tags", () => {
    expect(getTagNamespace("cat")).toBe(UNNAMESPACED_NAMESPACE);
    expect(getTagNamespace("")).toBe(UNNAMESPACED_NAMESPACE);
    expect(getTagNamespace(":leading")).toBe(UNNAMESPACED_NAMESPACE);
  });
});

describe("getNamespaceOptions", () => {
  it("returns unique namespaces sorted alphabetically with unnamespaced first", () => {
    expect(
      getNamespaceOptions([
        "series:foo",
        "cat",
        "character:alice",
        "creator:bob",
        "character:bob",
      ]),
    ).toEqual(["", "character", "creator", "series"]);
  });

  it("omits the unnamespaced option when no tags are unnamespaced", () => {
    expect(getNamespaceOptions(["series:foo", "character:alice"])).toEqual([
      "character",
      "series",
    ]);
  });

  it("returns an empty list for no tags", () => {
    expect(getNamespaceOptions([])).toEqual([]);
  });
});

describe("filterTagsByNamespace", () => {
  const tags = [
    { value: "cat", count: 3 },
    { value: "character:alice", count: 2 },
    { value: "creator:bob", count: 1 },
  ];

  it("returns all tags for null", () => {
    const result = filterTagsByNamespace(tags, ALL_NAMESPACES);
    expect(result).toEqual(tags);
    expect(result).not.toBe(tags);
  });

  it("returns only unnamespaced tags for the empty namespace", () => {
    expect(filterTagsByNamespace(tags, UNNAMESPACED_NAMESPACE)).toEqual([
      { value: "cat", count: 3 },
    ]);
  });

  it("returns only tags in the selected namespace", () => {
    expect(filterTagsByNamespace(tags, "character")).toEqual([
      { value: "character:alice", count: 2 },
    ]);
    expect(filterTagsByNamespace(tags, "missing")).toEqual([]);
  });

  it("preserves object identity of filtered entries", () => {
    const result = filterTagsByNamespace(tags, "character");
    expect(result[0]).toBe(tags[1]);
  });
});

describe("formatNamespaceLabel", () => {
  it("labels unnamespaced tags separately and namespaces with a trailing colon", () => {
    expect(formatNamespaceLabel(UNNAMESPACED_NAMESPACE)).toBe("No namespace");
    expect(formatNamespaceLabel("character")).toBe("character:");
  });
});

describe("select value encoding", () => {
  it("round-trips all filter states", () => {
    for (const filter of [null, "", "character", "__all__", "ns:foo"]) {
      expect(
        selectValueToNamespaceFilter(namespaceFilterToSelectValue(filter)),
      ).toBe(filter);
    }
  });

  it("maps unknown select values to all namespaces", () => {
    expect(selectValueToNamespaceFilter("something-else")).toBeNull();
  });
});
