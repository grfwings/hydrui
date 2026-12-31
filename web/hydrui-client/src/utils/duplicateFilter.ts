import {
  FileRelationshipPair,
  PotentialPairsParams,
  PotentialPairsResponse,
  PotentialsSearchParams,
} from "@/api/types";
import {
  DuplicatePairSortType,
  PixelDuplicatesMode,
  PotentialsSearchType,
} from "@/constants/duplicates";
import { FileRelationship } from "@/constants/relationships";

export const DEFAULT_DUPLICATE_BATCH_SIZE = 50;
export const DEFAULT_MAX_HAMMING_DISTANCE = 4;

export interface DuplicateSearchOptions {
  fileServiceKey: string | null;
  searchTags1: string[];
  searchTags2: string[];
  potentialsSearchType: PotentialsSearchType;
  pixelDuplicates: PixelDuplicatesMode;
  maxHammingDistance: number;
  groupMode: boolean;
  sortType: DuplicatePairSortType;
  sortAscending: boolean;
}

export const DEFAULT_DUPLICATE_SEARCH_OPTIONS: DuplicateSearchOptions = {
  fileServiceKey: null,
  searchTags1: [],
  searchTags2: [],
  potentialsSearchType: PotentialsSearchType.ONE_FILE_MATCHES,
  pixelDuplicates: PixelDuplicatesMode.CAN_BE,
  maxHammingDistance: DEFAULT_MAX_HAMMING_DISTANCE,
  groupMode: false,
  sortType: DuplicatePairSortType.LARGER_FILE_SIZE,
  sortAscending: false,
};

export interface DuplicatePair {
  hashA: string;
  hashB: string;
}

export type DuplicateFilterAction =
  | "a-better-delete-b"
  | "a-better-keep-b"
  | "b-better-delete-a"
  | "b-better-keep-a"
  | "same-quality"
  | "alternates"
  | "not-related"
  | "skip";

export interface DuplicateDecision {
  pairIndex: number;
  pair: DuplicatePair;
  action: DuplicateFilterAction;
}

export function buildPotentialsSearchParams(
  options: DuplicateSearchOptions,
): PotentialsSearchParams {
  const params: PotentialsSearchParams = {
    potentials_search_type: options.potentialsSearchType,
    pixel_duplicates: options.pixelDuplicates,
    max_hamming_distance: options.maxHammingDistance,
  };
  if (options.fileServiceKey) {
    params.file_service_key = options.fileServiceKey;
  }
  if (options.searchTags1.length > 0) {
    params.tags_1 = [...options.searchTags1];
  }
  if (
    options.potentialsSearchType === PotentialsSearchType.DIFFERENT_SEARCHES &&
    options.searchTags2.length > 0
  ) {
    params.tags_2 = [...options.searchTags2];
  }
  return params;
}

export function buildPotentialPairsParams(
  options: DuplicateSearchOptions,
  maxNumPairs = DEFAULT_DUPLICATE_BATCH_SIZE,
): PotentialPairsParams {
  return {
    ...buildPotentialsSearchParams(options),
    max_num_pairs: maxNumPairs,
    group_mode: options.groupMode,
    duplicate_pair_sort_type: options.sortType,
    duplicate_pair_sort_asc: options.sortAscending,
  };
}

export function pairsFromApi(
  response: PotentialPairsResponse,
): DuplicatePair[] {
  return response.potential_duplicate_pairs.map(([hashA, hashB]) => ({
    hashA,
    hashB,
  }));
}

export function pairKey(pair: DuplicatePair): string {
  return pair.hashA < pair.hashB
    ? `${pair.hashA}:${pair.hashB}`
    : `${pair.hashB}:${pair.hashA}`;
}

export function getBetterAction(
  side: "a" | "b",
  deleteOther: boolean,
): DuplicateFilterAction {
  if (side === "a") {
    return deleteOther ? "a-better-delete-b" : "a-better-keep-b";
  }
  return deleteOther ? "b-better-delete-a" : "b-better-keep-a";
}

export function decisionToRelationship(
  decision: DuplicateDecision,
): FileRelationshipPair | null {
  const { hashA, hashB } = decision.pair;
  switch (decision.action) {
    case "a-better-delete-b":
      return {
        hash_a: hashA,
        hash_b: hashB,
        relationship: FileRelationship.A_BETTER,
        do_default_content_merge: true,
        delete_b: true,
      };
    case "a-better-keep-b":
      return {
        hash_a: hashA,
        hash_b: hashB,
        relationship: FileRelationship.A_BETTER,
        do_default_content_merge: true,
      };
    case "b-better-delete-a":
      return {
        hash_a: hashB,
        hash_b: hashA,
        relationship: FileRelationship.A_BETTER,
        do_default_content_merge: true,
        delete_b: true,
      };
    case "b-better-keep-a":
      return {
        hash_a: hashB,
        hash_b: hashA,
        relationship: FileRelationship.A_BETTER,
        do_default_content_merge: true,
      };
    case "same-quality":
      return {
        hash_a: hashA,
        hash_b: hashB,
        relationship: FileRelationship.SAME_QUALITY,
        do_default_content_merge: true,
      };
    case "alternates":
      return {
        hash_a: hashA,
        hash_b: hashB,
        relationship: FileRelationship.ALTERNATES,
        do_default_content_merge: false,
      };
    case "not-related":
      return {
        hash_a: hashA,
        hash_b: hashB,
        relationship: FileRelationship.FALSE_POSITIVES,
        do_default_content_merge: false,
      };
    case "skip":
      return null;
  }
}

/**
 * A better/merged decision removes the other file from future potential pairs
 * in this batch, matching Hydrus's transitive collapse rules. Alternates,
 * false positives, and skips only settle that exact pair.
 */
export function getResolvedHashes(
  decisions: readonly DuplicateDecision[],
): Set<string> {
  const resolved = new Set<string>();
  for (const decision of decisions) {
    switch (decision.action) {
      case "a-better-delete-b":
      case "a-better-keep-b":
      case "same-quality":
        resolved.add(decision.pair.hashB);
        break;
      case "b-better-delete-a":
      case "b-better-keep-a":
        resolved.add(decision.pair.hashA);
        break;
      case "alternates":
      case "not-related":
      case "skip":
        break;
    }
  }
  return resolved;
}

export function findNextActionablePairIndex(
  pairs: readonly DuplicatePair[],
  startIndex: number,
  decisions: readonly DuplicateDecision[],
): number | null {
  const resolvedHashes = getResolvedHashes(decisions);
  const decidedPairs = new Set(
    decisions.map((decision) => pairKey(decision.pair)),
  );
  for (let index = Math.max(0, startIndex); index < pairs.length; index += 1) {
    const pair = pairs[index];
    if (!pair) {
      continue;
    }
    if (
      resolvedHashes.has(pair.hashA) ||
      resolvedHashes.has(pair.hashB) ||
      decidedPairs.has(pairKey(pair))
    ) {
      continue;
    }
    return index;
  }
  return null;
}

export interface DuplicateDecisionCounts {
  better: number;
  sameQuality: number;
  alternates: number;
  notRelated: number;
  skipped: number;
  relationships: number;
  total: number;
}

export function getDecisionCounts(
  decisions: readonly DuplicateDecision[],
): DuplicateDecisionCounts {
  const counts: DuplicateDecisionCounts = {
    better: 0,
    sameQuality: 0,
    alternates: 0,
    notRelated: 0,
    skipped: 0,
    relationships: 0,
    total: decisions.length,
  };
  for (const decision of decisions) {
    switch (decision.action) {
      case "a-better-delete-b":
      case "a-better-keep-b":
      case "b-better-delete-a":
      case "b-better-keep-a":
        counts.better += 1;
        counts.relationships += 1;
        break;
      case "same-quality":
        counts.sameQuality += 1;
        counts.relationships += 1;
        break;
      case "alternates":
        counts.alternates += 1;
        counts.relationships += 1;
        break;
      case "not-related":
        counts.notRelated += 1;
        counts.relationships += 1;
        break;
      case "skip":
        counts.skipped += 1;
        break;
    }
  }
  return counts;
}

export function buildRelationshipPayload(
  decisions: readonly DuplicateDecision[],
): FileRelationshipPair[] {
  return decisions
    .map(decisionToRelationship)
    .filter((relationship): relationship is FileRelationshipPair =>
      Boolean(relationship),
    );
}
