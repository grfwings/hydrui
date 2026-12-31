import { XMarkIcon } from "@heroicons/react/24/solid";
import { FocusTrap } from "focus-trap-react";
import React, { useCallback, useEffect, useMemo, useState } from "react";

import { SearchBar } from "@/components/widgets/PageView/SearchBar";
import PushButton from "@/components/widgets/PushButton/PushButton";
import { HydrusPageType } from "@/constants/imports";
import { ServiceType } from "@/constants/services";
import { useShortcut } from "@/hooks/useShortcut";
import { usePageActions } from "@/store/pageStore";
import { useServices } from "@/store/servicesStore";
import { useToastActions } from "@/store/toastStore";
import { getNewPageFileDomains } from "@/utils/fileDomains";

import "./index.css";

interface NewPageChooserModalProps {
  onClose: () => void;
}

const PAGE_TYPE_OPTIONS: { value: HydrusPageType; label: string }[] = [
  { value: HydrusPageType.FILE_SEARCH, label: "File Search" },
  { value: HydrusPageType.URL_DOWNLOADER, label: "URL Downloader" },
  { value: HydrusPageType.THREAD_WATCHER, label: "Thread Watcher" },
  { value: HydrusPageType.GALLERY_DOWNLOADER, label: "Gallery Downloader" },
  { value: HydrusPageType.SIMPLE_DOWNLOADER, label: "Simple Downloader" },
];

const NewPageChooserModal: React.FC<NewPageChooserModalProps> = ({
  onClose,
}) => {
  const services = useServices();
  const { createHydrusPage } = usePageActions();
  const { addToast } = useToastActions();
  const fileDomains = useMemo(
    () => getNewPageFileDomains(services),
    [services],
  );

  const [pageType, setPageType] = useState<HydrusPageType>(
    HydrusPageType.FILE_SEARCH,
  );
  const [fileServiceKey, setFileServiceKey] = useState("");
  const [pageName, setPageName] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);

  const isFileSearch = pageType === HydrusPageType.FILE_SEARCH;

  useEffect(() => {
    if (fileServiceKey !== "") {
      return;
    }
    if (fileDomains.length === 0) {
      return;
    }
    const combinedLocalMedia = fileDomains.find(
      (domain) =>
        services[domain.serviceKey]?.type === ServiceType.COMBINED_LOCAL_MEDIA,
    );
    setFileServiceKey(
      combinedLocalMedia?.serviceKey ?? fileDomains[0]?.serviceKey ?? "",
    );
  }, [fileDomains, fileServiceKey, services]);

  const canCreate =
    !submitting &&
    (!isFileSearch ||
      (tags.length > 0 &&
        fileDomains.some((domain) => domain.serviceKey === fileServiceKey)));

  useShortcut({ Escape: onClose });

  const addSearchTag = useCallback((tag: string) => {
    setTags((current) => (current.includes(tag) ? current : [...current, tag]));
  }, []);

  const removeSearchTag = useCallback((tag: string) => {
    setTags((current) => current.filter((existing) => existing !== tag));
  }, []);

  const create = useCallback(() => {
    if (!canCreate) {
      return;
    }
    setSubmitting(true);
    const options = {
      pageType,
      ...(pageType !== HydrusPageType.SIMPLE_DOWNLOADER &&
      pageName.trim() !== ""
        ? { pageName }
        : {}),
      ...(isFileSearch ? { fileServiceKey, tags } : {}),
    };
    void createHydrusPage(options)
      .then(() => {
        onClose();
      })
      .catch((error) => {
        console.error("Failed to create Hydrus page:", error);
        addToast("Failed to create a Hydrus page.", "error");
        setSubmitting(false);
      });
  }, [
    addToast,
    canCreate,
    createHydrusPage,
    fileServiceKey,
    isFileSearch,
    onClose,
    pageName,
    pageType,
    tags,
  ]);

  const handleNameKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "Enter") {
        event.preventDefault();
        create();
      }
    },
    [create],
  );

  return (
    <FocusTrap focusTrapOptions={{ allowOutsideClick: true }}>
      <div className="new-page-modal-container">
        <div className="new-page-modal-wrapper modal-shell modal-sheet">
          <div className="new-page-modal-backdrop" onClick={onClose} />

          <div
            className="new-page-modal-content modal-panel"
            role="dialog"
            aria-modal="true"
            aria-label="New Page"
          >
            <div className="new-page-modal-header modal-panel-head">
              <h3 className="new-page-modal-title">New Page</h3>
              <button
                onClick={onClose}
                className="modal-close modal-close-compact"
                aria-label="Close"
              >
                <XMarkIcon />
              </button>
            </div>

            <div className="new-page-modal-body modal-panel-scroll">
              <label className="new-page-modal-field">
                <span>Page type</span>
                <select
                  className="new-page-modal-select"
                  value={pageType}
                  onChange={(event) =>
                    setPageType(
                      Number(event.currentTarget.value) as HydrusPageType,
                    )
                  }
                  disabled={submitting}
                >
                  {PAGE_TYPE_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>

              {isFileSearch && (
                <label className="new-page-modal-field">
                  <span>File domain</span>
                  <select
                    className="new-page-modal-select"
                    value={fileServiceKey}
                    onChange={(event) =>
                      setFileServiceKey(event.currentTarget.value)
                    }
                    disabled={submitting}
                  >
                    {fileDomains.length === 0 ? (
                      <option value="">No file domains available</option>
                    ) : (
                      fileDomains.map((domain) => (
                        <option
                          key={domain.serviceKey}
                          value={domain.serviceKey}
                        >
                          {domain.name}
                        </option>
                      ))
                    )}
                  </select>
                </label>
              )}

              <label className="new-page-modal-field">
                <span>Name</span>
                <input
                  type="text"
                  value={pageName}
                  onChange={(event) => setPageName(event.target.value)}
                  onKeyDown={handleNameKeyDown}
                  placeholder="Default name"
                  className="new-page-modal-input"
                  autoComplete="off"
                  spellCheck={false}
                  autoFocus
                  disabled={submitting}
                />
              </label>

              {isFileSearch && (
                <div className="new-page-modal-field">
                  <span>Search</span>
                  <SearchBar
                    searchTags={tags}
                    addSearchTag={addSearchTag}
                    removeSearchTag={removeSearchTag}
                  />
                  {tags.length === 0 && (
                    <p className="new-page-modal-hint">
                      Add at least one search term. Use system:everything to
                      show all files.
                    </p>
                  )}
                </div>
              )}
            </div>

            <div className="new-page-modal-footer modal-panel-foot">
              <PushButton onClick={onClose} variant="secondary">
                Cancel
              </PushButton>
              <PushButton
                onClick={create}
                variant="primary"
                disabled={!canCreate}
              >
                {submitting ? "Creating…" : "Create Page"}
              </PushButton>
            </div>
          </div>
        </div>
      </div>
    </FocusTrap>
  );
};

export default NewPageChooserModal;
