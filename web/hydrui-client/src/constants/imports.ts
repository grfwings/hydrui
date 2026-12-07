export enum HydrusPageType {
  GALLERY_DOWNLOADER = 1,
  SIMPLE_DOWNLOADER = 2,
  HDD_IMPORT = 3,
  PETITIONS = 5,
  FILE_SEARCH = 6,
  URL_DOWNLOADER = 7,
  DUPLICATES = 8,
  THREAD_WATCHER = 9,
  PAGE_OF_PAGES = 10,
}

export enum ImportSeedStatus {
  UNKNOWN = 0,
  SUCCESSFUL_AND_NEW = 1,
  SUCCESSFUL_BUT_REDUNDANT = 2,
  DELETED = 3,
  ERROR = 4,
  NEW = 5,
  PAUSED = 6,
  VETOED = 7,
  SKIPPED = 8,
  SUCCESSFUL_AND_CHILD_FILES = 9,
}

export const IMPORTER_PAGE_TYPES = new Set<number>([
  HydrusPageType.GALLERY_DOWNLOADER,
  HydrusPageType.SIMPLE_DOWNLOADER,
  HydrusPageType.HDD_IMPORT,
  HydrusPageType.URL_DOWNLOADER,
  HydrusPageType.THREAD_WATCHER,
]);

export const HYDRUI_RETRY_PAGE_PREFIX = "hydrui retries";

// Hydrus Client API v93 introduced POST /manage_pages/new_page. (v94 fixed
// creating a page of pages, which Hydrui does not offer.)
export const NEW_PAGE_MIN_API_VERSION = 93;

// Hydrus Client API v97 introduced POST /manage_pages/close_page.
export const CLOSE_PAGE_MIN_API_VERSION = 97;

export function isImporterPageType(
  pageType: number | null | undefined,
): boolean {
  return pageType !== null && pageType !== undefined
    ? IMPORTER_PAGE_TYPES.has(pageType)
    : false;
}

export function getImporterPageTypeLabel(
  pageType: number | null | undefined,
): string {
  switch (pageType) {
    case HydrusPageType.GALLERY_DOWNLOADER:
      return "Gallery Downloader";
    case HydrusPageType.SIMPLE_DOWNLOADER:
      return "Simple Downloader";
    case HydrusPageType.HDD_IMPORT:
      return "HDD Import";
    case HydrusPageType.URL_DOWNLOADER:
      return "URL Downloader";
    case HydrusPageType.THREAD_WATCHER:
      return "Thread Watcher";
    default:
      return "Downloader";
  }
}

export function getImportSeedStatusLabel(status: number): string {
  switch (status) {
    case ImportSeedStatus.UNKNOWN:
      return "Queued";
    case ImportSeedStatus.SUCCESSFUL_AND_NEW:
      return "Imported";
    case ImportSeedStatus.SUCCESSFUL_BUT_REDUNDANT:
      return "Already in DB";
    case ImportSeedStatus.DELETED:
      return "Previously Deleted";
    case ImportSeedStatus.ERROR:
      return "Failed";
    case ImportSeedStatus.PAUSED:
      return "Paused";
    case ImportSeedStatus.VETOED:
      return "Ignored";
    case ImportSeedStatus.SKIPPED:
      return "Skipped";
    case ImportSeedStatus.SUCCESSFUL_AND_CHILD_FILES:
      return "Parsed Posts";
    default:
      return `Status ${status}`;
  }
}
