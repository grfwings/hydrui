import { describe, expect, it } from "vitest";

import {
  DuplicatePairSortType,
  PixelDuplicatesMode,
  PotentialsSearchType,
} from "@/constants/duplicates";
import { FileRelationship } from "@/constants/relationships";

import {
  DEFAULT_DUPLICATE_SEARCH_OPTIONS,
  DuplicateDecision,
  DuplicatePair,
  buildPotentialPairsParams,
  buildPotentialsSearchParams,
  buildRelationshipPayload,
  decisionToRelationship,
  findNextActionablePairIndex,
  getBetterAction,
  getDecisionCounts,
  getResolvedHashes,
  pairsFromApi,
} from "./duplicateFilter";

const pair = (hashA: string, hashB: string): DuplicatePair => ({
  hashA,
  hashB,
});

describe("duplicate search params", () => {
  it("builds the default search params", () => {
    expect(
      buildPotentialsSearchParams(DEFAULT_DUPLICATE_SEARCH_OPTIONS),
    ).toEqual({
      potentials_search_type: PotentialsSearchType.ONE_FILE_MATCHES,
      pixel_duplicates: PixelDuplicatesMode.CAN_BE,
      max_hamming_distance: 4,
    });
  });

  it("includes tags, second search, and file domain when configured", () => {
    const params = buildPotentialsSearchParams({
      ...DEFAULT_DUPLICATE_SEARCH_OPTIONS,
      fileServiceKey: "irl-files",
      searchTags1: ["artist:someone"],
      searchTags2: ["system:inbox"],
      potentialsSearchType: PotentialsSearchType.DIFFERENT_SEARCHES,
      pixelDuplicates: PixelDuplicatesMode.MUST_NOT_BE,
      maxHammingDistance: 8,
    });

    expect(params).toEqual({
      file_service_key: "irl-files",
      tags_1: ["artist:someone"],
      tags_2: ["system:inbox"],
      potentials_search_type: PotentialsSearchType.DIFFERENT_SEARCHES,
      pixel_duplicates: PixelDuplicatesMode.MUST_NOT_BE,
      max_hamming_distance: 8,
    });
  });

  it("does not send tags_2 unless in different-search mode", () => {
    const params = buildPotentialsSearchParams({
      ...DEFAULT_DUPLICATE_SEARCH_OPTIONS,
      searchTags2: ["system:inbox"],
    });
    expect(params).not.toHaveProperty("tags_2");
  });

  it("adds pair batch and sort parameters", () => {
    expect(
      buildPotentialPairsParams(
        {
          ...DEFAULT_DUPLICATE_SEARCH_OPTIONS,
          groupMode: true,
          sortType: DuplicatePairSortType.SIMILARITY,
          sortAscending: true,
        },
        25,
      ),
    ).toMatchObject({
      max_num_pairs: 25,
      group_mode: true,
      duplicate_pair_sort_type: DuplicatePairSortType.SIMILARITY,
      duplicate_pair_sort_asc: true,
    });
  });

  it("maps API tuple pairs", () => {
    expect(
      pairsFromApi({
        version: 1,
        hydrus_version: 1,
        potential_duplicate_pairs: [
          ["a", "b"],
          ["c", "d"],
        ],
      }),
    ).toEqual([pair("a", "b"), pair("c", "d")]);
  });
});

describe("duplicate relationships", () => {
  const p = pair("a", "b");

  it("maps better/worse actions with the proper A/B orientation", () => {
    expect(
      decisionToRelationship({
        pairIndex: 0,
        pair: p,
        action: "a-better-delete-b",
      }),
    ).toEqual({
      hash_a: "a",
      hash_b: "b",
      relationship: FileRelationship.A_BETTER,
      do_default_content_merge: true,
      delete_b: true,
    });
    expect(
      decisionToRelationship({
        pairIndex: 0,
        pair: p,
        action: "b-better-delete-a",
      }),
    ).toEqual({
      hash_a: "b",
      hash_b: "a",
      relationship: FileRelationship.A_BETTER,
      do_default_content_merge: true,
      delete_b: true,
    });
    expect(
      decisionToRelationship({
        pairIndex: 0,
        pair: p,
        action: "b-better-keep-a",
      }),
    ).toEqual({
      hash_a: "b",
      hash_b: "a",
      relationship: FileRelationship.A_BETTER,
      do_default_content_merge: true,
    });
  });

  it("maps same quality, alternates, false positives, and skips", () => {
    expect(
      decisionToRelationship({ pairIndex: 0, pair: p, action: "same-quality" }),
    ).toMatchObject({
      relationship: FileRelationship.SAME_QUALITY,
      do_default_content_merge: true,
    });
    expect(
      decisionToRelationship({ pairIndex: 0, pair: p, action: "alternates" }),
    ).toMatchObject({
      relationship: FileRelationship.ALTERNATES,
      do_default_content_merge: false,
    });
    expect(
      decisionToRelationship({ pairIndex: 0, pair: p, action: "not-related" }),
    ).toMatchObject({
      relationship: FileRelationship.FALSE_POSITIVES,
      do_default_content_merge: false,
    });
    expect(
      decisionToRelationship({ pairIndex: 0, pair: p, action: "skip" }),
    ).toBeNull();
  });

  it("builds payloads without skipped pairs", () => {
    const decisions: DuplicateDecision[] = [
      { pairIndex: 0, pair: p, action: "a-better-delete-b" },
      { pairIndex: 1, pair: pair("c", "d"), action: "skip" },
      { pairIndex: 2, pair: pair("e", "f"), action: "alternates" },
    ];
    expect(buildRelationshipPayload(decisions)).toHaveLength(2);
  });

  it("selects the better action based on the delete toggle", () => {
    expect(getBetterAction("a", true)).toBe("a-better-delete-b");
    expect(getBetterAction("a", false)).toBe("a-better-keep-b");
    expect(getBetterAction("b", true)).toBe("b-better-delete-a");
    expect(getBetterAction("b", false)).toBe("b-better-keep-a");
  });
});

describe("duplicate pair skipping and counts", () => {
  it("resolves the merged/deleted side for better and same-quality decisions", () => {
    expect(
      getResolvedHashes([
        { pairIndex: 0, pair: pair("a", "b"), action: "a-better-delete-b" },
      ]),
    ).toEqual(new Set(["b"]));
    expect(
      getResolvedHashes([
        { pairIndex: 0, pair: pair("a", "b"), action: "b-better-keep-a" },
      ]),
    ).toEqual(new Set(["a"]));
    expect(
      getResolvedHashes([
        { pairIndex: 0, pair: pair("a", "b"), action: "same-quality" },
      ]),
    ).toEqual(new Set(["b"]));
    expect(
      getResolvedHashes([
        { pairIndex: 0, pair: pair("a", "b"), action: "not-related" },
      ]),
    ).toEqual(new Set());
  });

  it("skips pairs containing resolved hashes and already-decided pairs", () => {
    const pairs = [
      pair("a", "b"),
      pair("b", "c"),
      pair("c", "d"),
      pair("d", "e"),
    ];
    const decisions: DuplicateDecision[] = [
      { pairIndex: 0, pair: pairs[0]!, action: "a-better-delete-b" },
    ];

    expect(findNextActionablePairIndex(pairs, 1, decisions)).toBe(2);

    expect(
      findNextActionablePairIndex(pairs, 0, [
        { pairIndex: 0, pair: pairs[0]!, action: "skip" },
      ]),
    ).toBe(1);

    expect(findNextActionablePairIndex(pairs, 4, decisions)).toBeNull();
  });

  it("counts relationship and skip decisions", () => {
    const counts = getDecisionCounts([
      { pairIndex: 0, pair: pair("a", "b"), action: "a-better-delete-b" },
      { pairIndex: 1, pair: pair("c", "d"), action: "same-quality" },
      { pairIndex: 2, pair: pair("e", "f"), action: "not-related" },
      { pairIndex: 3, pair: pair("g", "h"), action: "skip" },
    ]);
    expect(counts).toEqual({
      better: 1,
      sameQuality: 1,
      alternates: 0,
      notRelated: 1,
      skipped: 1,
      relationships: 3,
      total: 4,
    });
  });
});
