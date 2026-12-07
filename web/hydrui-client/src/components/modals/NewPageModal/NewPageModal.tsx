import { XMarkIcon } from "@heroicons/react/24/solid";
import { FocusTrap } from "focus-trap-react";
import React, { useCallback, useState } from "react";

import { SearchBar } from "@/components/widgets/PageView/SearchBar";
import PushButton from "@/components/widgets/PushButton/PushButton";
import { useShortcut } from "@/hooks/useShortcut";

import "./index.css";

export interface NewPageValues {
  pageName: string;
  tags: string[];
}

interface NewPageModalProps {
  title: string;
  requireSearch: boolean;
  description?: string | undefined;
  onCancel: () => void;
  onCreate: (values: NewPageValues) => void;
}

const NewPageModal: React.FC<NewPageModalProps> = ({
  title,
  requireSearch,
  description,
  onCancel,
  onCreate,
}) => {
  useShortcut({
    Escape: onCancel,
  });

  const [pageName, setPageName] = useState("");
  const [tags, setTags] = useState<string[]>([]);

  const addSearchTag = useCallback((tag: string) => {
    setTags((current) => (current.includes(tag) ? current : [...current, tag]));
  }, []);

  const removeSearchTag = useCallback((tag: string) => {
    setTags((current) => current.filter((existing) => existing !== tag));
  }, []);

  const canCreate = !requireSearch || tags.length > 0;

  const create = useCallback(() => {
    if (!canCreate) {
      return;
    }
    onCreate({ pageName, tags });
  }, [canCreate, onCreate, pageName, tags]);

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
          <div className="new-page-modal-backdrop" onClick={onCancel} />

          <div className="new-page-modal-content modal-panel">
            {/* Header */}
            <div className="new-page-modal-header modal-panel-head">
              <h3 className="new-page-modal-title">{title}</h3>
              <button
                onClick={onCancel}
                className="modal-close modal-close-compact"
                aria-label="Close"
              >
                <XMarkIcon />
              </button>
            </div>

            {/* Content */}
            <div className="new-page-modal-body modal-panel-scroll">
              {description && (
                <p className="new-page-modal-description">{description}</p>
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
                />
              </label>

              {requireSearch && (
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

            {/* Footer */}
            <div className="new-page-modal-footer modal-panel-foot">
              <PushButton onClick={onCancel} variant="secondary">
                Cancel
              </PushButton>
              <PushButton
                onClick={create}
                variant="primary"
                disabled={!canCreate}
              >
                Create Page
              </PushButton>
            </div>
          </div>
        </div>
      </div>
    </FocusTrap>
  );
};

export default NewPageModal;
