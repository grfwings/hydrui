// `null` means no namespace filtering (show all tags). `""` is the
// unnamespaced pseudo-namespace, and any other string is a tag namespace.
export type TagNamespaceFilter = string | null;

export const ALL_NAMESPACES: TagNamespaceFilter = null;
export const UNNAMESPACED_NAMESPACE = "";

export const NO_NAMESPACE_LABEL = "No namespace";

export function getTagNamespace(tag: string): string {
  const colonIndex = tag.indexOf(":");
  if (colonIndex <= 0) {
    return UNNAMESPACED_NAMESPACE;
  }
  return tag.slice(0, colonIndex);
}

// Returns the namespaces present in `tags`, sorted alphabetically, with the
// unnamespaced pseudo-namespace (`""`) first when present.
export function getNamespaceOptions(tags: Iterable<string>): string[] {
  const namespaces = new Set<string>();
  for (const tag of tags) {
    namespaces.add(getTagNamespace(tag));
  }
  return Array.from(namespaces).sort((a, b) => {
    if (a === b) return 0;
    if (a === UNNAMESPACED_NAMESPACE) return -1;
    if (b === UNNAMESPACED_NAMESPACE) return 1;
    return a.localeCompare(b);
  });
}

export function filterTagsByNamespace<T extends { value: string }>(
  tags: readonly T[],
  namespace: TagNamespaceFilter,
): T[] {
  if (namespace === ALL_NAMESPACES) {
    return [...tags];
  }
  return tags.filter((tag) => getTagNamespace(tag.value) === namespace);
}

export function formatNamespaceLabel(namespace: string): string {
  return namespace === UNNAMESPACED_NAMESPACE
    ? NO_NAMESPACE_LABEL
    : `${namespace}:`;
}

const SELECT_ALL_VALUE = "__all__";
const SELECT_NAMESPACE_PREFIX = "ns:";

// Select option values must be strings, and `""` is used by the filter type
// for unnamespaced tags, so encode the filter for use as an option value.
export function namespaceFilterToSelectValue(
  filter: TagNamespaceFilter,
): string {
  if (filter === ALL_NAMESPACES) {
    return SELECT_ALL_VALUE;
  }
  return `${SELECT_NAMESPACE_PREFIX}${filter}`;
}

export function selectValueToNamespaceFilter(
  value: string,
): TagNamespaceFilter {
  if (value === SELECT_ALL_VALUE) {
    return ALL_NAMESPACES;
  }
  if (value.startsWith(SELECT_NAMESPACE_PREFIX)) {
    return value.slice(SELECT_NAMESPACE_PREFIX.length);
  }
  return ALL_NAMESPACES;
}
