import { useEffect, useMemo } from "react";

import { useSearchStore } from "@/store/searchStore";
import { useServices } from "@/store/servicesStore";
import { getSearchFileDomains } from "@/utils/fileDomains";

import { SearchBar } from "./SearchBar";

export const PageSearchBar: React.FC = () => {
  const {
    searchTags,
    searchSort,
    searchAscending,
    fileServiceKey,
    searchStatus,
    searchError,
    autoSearch,
    actions: {
      addSearchTag,
      removeSearchTag,
      setSearchSort,
      setSearchAscending,
      setFileServiceKey,
      performSearch,
      setAutoSearch,
    },
  } = useSearchStore();
  const services = useServices();
  const fileDomains = useMemo(() => getSearchFileDomains(services), [services]);
  const activeFileServiceKey = fileServiceKey ?? null;

  // Drop a persisted domain that no longer exists once services are loaded.
  useEffect(() => {
    if (
      activeFileServiceKey !== null &&
      Object.keys(services).length > 0 &&
      !fileDomains.some((domain) => domain.serviceKey === activeFileServiceKey)
    ) {
      setFileServiceKey(null);
    }
  }, [activeFileServiceKey, fileDomains, services, setFileServiceKey]);

  return (
    <SearchBar
      searchTags={searchTags}
      addSearchTag={addSearchTag}
      removeSearchTag={removeSearchTag}
      controls={{
        searchSort,
        searchAscending,
        fileServiceKey: activeFileServiceKey,
        fileDomains,
        searchStatus,
        searchError,
        autoSearch,
        setSearchSort,
        setSearchAscending,
        setFileServiceKey,
        performSearch,
        setAutoSearch,
      }}
    />
  );
};
