export enum FileRelationship {
  POTENTIAL_DUPLICATES = 0,
  FALSE_POSITIVES = 1,
  SAME_QUALITY = 2,
  ALTERNATES = 3,
  A_BETTER = 4,
  B_BETTER = 7,
}

// Keys of the related-hash lists in a get_file_relationships response.
export enum FileRelationshipStatus {
  POTENTIAL_DUPLICATES = "0",
  FALSE_POSITIVES = "1",
  ALTERNATES = "3",
  DUPLICATES = "8",
}
