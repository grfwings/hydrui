import {
  ExclamationTriangleIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import { FocusTrap } from "focus-trap-react";
import React from "react";

import PushButton from "@/components/widgets/PushButton/PushButton";
import { useShortcut } from "@/hooks/useShortcut";
import { useUploadStore } from "@/store/uploadStore";

import "./index.css";

const UploadFailuresModal: React.FC = () => {
  const failures = useUploadStore((state) => state.failures);
  const isOpen = useUploadStore((state) => state.isModalOpen);
  const closeModal = useUploadStore((state) => state.actions.closeModal);

  useShortcut(isOpen ? { Escape: closeModal } : {});

  if (!isOpen) {
    return null;
  }

  const failureCount = failures.length;

  return (
    <FocusTrap focusTrapOptions={{ allowOutsideClick: true }}>
      <div className="upload-failures-modal-container">
        <div className="upload-failures-modal-wrapper modal-shell modal-sheet">
          <div
            className="upload-failures-modal-backdrop"
            onClick={closeModal}
          />

          <div
            className="upload-failures-modal-content modal-panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="upload-failures-modal-title"
          >
            <div className="upload-failures-modal-header modal-panel-head">
              <div className="upload-failures-modal-heading">
                <ExclamationTriangleIcon
                  className="upload-failures-modal-heading-icon"
                  aria-hidden="true"
                />
                <div>
                  <h2
                    id="upload-failures-modal-title"
                    className="upload-failures-modal-title"
                  >
                    Upload failures
                  </h2>
                  <p className="upload-failures-modal-subtitle">
                    {failureCount} file{failureCount === 1 ? "" : "s"} failed or
                    skipped
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeModal}
                className="modal-close upload-failures-modal-close"
                aria-label="Close upload failures"
                title="Close"
                autoFocus
              >
                <XMarkIcon className="upload-failures-modal-close-icon" />
              </button>
            </div>

            <div className="upload-failures-modal-body modal-panel-scroll">
              {failureCount === 0 ? (
                <p className="upload-failures-modal-empty">
                  No upload failures to show.
                </p>
              ) : (
                <ul className="upload-failures-list">
                  {failures.map((failure, index) => (
                    <li
                      key={`${failure.filename}-${index}`}
                      className="upload-failures-row"
                    >
                      <span className="upload-failures-filename">
                        {failure.filename}
                      </span>
                      <span className="upload-failures-reason">
                        {failure.reason}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="upload-failures-modal-footer modal-panel-foot">
              <PushButton onClick={closeModal}>Close</PushButton>
            </div>
          </div>
        </div>
      </div>
    </FocusTrap>
  );
};

export default UploadFailuresModal;
