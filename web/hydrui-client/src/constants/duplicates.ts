export enum PotentialsSearchType {
  ONE_FILE_MATCHES = 0,
  BOTH_FILES_MATCH = 1,
  DIFFERENT_SEARCHES = 2,
}

export const POTENTIALS_SEARCH_TYPE_LABELS: Record<
  PotentialsSearchType,
  string
> = {
  [PotentialsSearchType.ONE_FILE_MATCHES]: "At least one file matches",
  [PotentialsSearchType.BOTH_FILES_MATCH]: "Both files match",
  [PotentialsSearchType.DIFFERENT_SEARCHES]:
    "The two files match different searches",
};

export enum PixelDuplicatesMode {
  MUST_BE = 0,
  CAN_BE = 1,
  MUST_NOT_BE = 2,
}

export const PIXEL_DUPLICATES_MODE_LABELS: Record<PixelDuplicatesMode, string> =
  {
    [PixelDuplicatesMode.MUST_BE]: "Must be pixel duplicates",
    [PixelDuplicatesMode.CAN_BE]: "Can be pixel duplicates",
    [PixelDuplicatesMode.MUST_NOT_BE]: "Must not be pixel duplicates",
  };

export enum DuplicatePairSortType {
  LARGER_FILE_SIZE = 0,
  SIMILARITY = 1,
  SMALLER_FILE_SIZE = 2,
  RANDOM = 4,
}

export const DUPLICATE_PAIR_SORT_TYPE_LABELS: Record<
  DuplicatePairSortType,
  string
> = {
  [DuplicatePairSortType.LARGER_FILE_SIZE]: "Larger file size",
  [DuplicatePairSortType.SIMILARITY]: "Similarity",
  [DuplicatePairSortType.SMALLER_FILE_SIZE]: "Smaller file size",
  [DuplicatePairSortType.RANDOM]: "Random",
};
