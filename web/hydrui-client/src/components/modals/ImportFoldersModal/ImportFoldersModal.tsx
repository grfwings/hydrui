import { XMarkIcon } from "@heroicons/react/24/solid";
import { FocusTrap } from "focus-trap-react";
import React, { useCallback, useEffect, useRef, useState } from "react";

import { ImportFoldersResponse } from "@/api/types";
import PushButton from "@/components/widgets/PushButton/PushButton";
import { client } from "@/store/apiStore";
import { useToastActions } from "@/store/toastStore";
import {
  EMPTY_IMPORT_FOLDER_COUNTS,
  formatImportFolderCheckingMessage,
  formatImportFolderCounts,
  formatImportFolderProgressMessage,
  formatImportFolderSchedule,
  formatImportFolderTimeoutMessage,
  getImportFolderProgressPercent,
  pollImportFolderCheck,
  summarizeImportFolderCheck,
} from "@/utils/importFolders";

import "./index.css";

interface ImportFoldersModalProps {
  onClose: () => void;
}

type PendingCheck = { kind: "all" } | { kind: "folder"; name: string };

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return "Something went wrong. Please try again.";
}

const ImportFoldersModal: React.FC<ImportFoldersModalProps> = ({ onClose }) => {
  const { addToast, removeToast, updateToastMessage, updateToastProgress } =
    useToastActions();
  const [data, setData] = useState<ImportFoldersResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingCheck, setPendingCheck] = useState<PendingCheck | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadFolders = useCallback(() => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const requestId = ++requestIdRef.current;

    setLoading(true);
    setLoadError(null);
    setActionError(null);

    client
      .getImportFolders(controller.signal)
      .then((response) => {
        if (controller.signal.aborted || requestId !== requestIdRef.current) {
          return;
        }
        setData(response);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || requestId !== requestIdRef.current) {
          return;
        }
        setData(null);
        setLoadError(errorMessage(error));
      })
      .finally(() => {
        if (controller.signal.aborted || requestId !== requestIdRef.current) {
          return;
        }
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    loadFolders();
    return () => {
      requestIdRef.current += 1;
      abortRef.current?.abort();
    };
  }, [loadFolders]);

  const checkFolders = async (name?: string) => {
    if (pendingCheck) {
      return;
    }
    setPendingCheck(
      name === undefined ? { kind: "all" } : { kind: "folder", name },
    );
    setActionError(null);

    let progressToastId: string | null = null;
    try {
      // Refresh the baseline right before checking so count deltas are accurate
      // even if this modal has been open for a while.
      const baseline = await client.getImportFolders();
      if (!mountedRef.current) {
        return;
      }
      setData(baseline);

      const checkResponse =
        name === undefined
          ? await client.checkImportFolder()
          : await client.checkImportFolder(name);

      let checkedNames = checkResponse.checked;
      if (checkedNames.length === 0) {
        checkedNames =
          name === undefined
            ? baseline.import_folders.map((folder) => folder.name)
            : [name];
      }
      if (checkedNames.length === 0) {
        addToast("No import folders were checked.", "info");
        return;
      }

      progressToastId = addToast(
        formatImportFolderCheckingMessage(checkedNames),
        "info",
        {
          duration: false,
          progress: "indeterminate",
        },
      );

      const outcome = await pollImportFolderCheck({
        checkedNames,
        requestedAt: checkResponse.requested_at,
        fetchFolders: () => client.getImportFolders(),
        onSnapshot: (snapshot) => {
          if (mountedRef.current) {
            setData(snapshot);
          }
          if (progressToastId !== null) {
            updateToastMessage(
              progressToastId,
              formatImportFolderProgressMessage(checkedNames, snapshot),
            );
            const percent = getImportFolderProgressPercent(
              checkedNames,
              snapshot,
            );
            if (percent !== null) {
              updateToastProgress(progressToastId, percent);
            }
          }
        },
      });

      if (progressToastId !== null) {
        removeToast(progressToastId);
        progressToastId = null;
      }

      if (mountedRef.current && outcome.response) {
        setData(outcome.response);
      }

      if (outcome.status === "timeout") {
        addToast(formatImportFolderTimeoutMessage(checkedNames), "warning");
        return;
      }

      const globallyPaused = outcome.response?.import_folders_paused ?? false;
      const entries = checkedNames.map((checkedName) => {
        const beforeFolder = baseline.import_folders.find(
          (folder) => folder.name === checkedName,
        );
        const afterFolder = outcome.response?.import_folders.find(
          (folder) => folder.name === checkedName,
        );
        const after =
          afterFolder?.counts ??
          beforeFolder?.counts ??
          EMPTY_IMPORT_FOLDER_COUNTS;
        const before = beforeFolder?.counts ?? after;
        return {
          name: checkedName,
          before,
          after,
          paused: globallyPaused || Boolean(afterFolder?.paused),
        };
      });
      const summary = summarizeImportFolderCheck(entries);
      addToast(summary.message, summary.warning ? "warning" : "success");
    } catch (error: unknown) {
      if (progressToastId !== null) {
        removeToast(progressToastId);
        progressToastId = null;
      }
      const message = errorMessage(error);
      if (mountedRef.current) {
        setActionError(message);
      }
      addToast(message, "error");
    } finally {
      if (progressToastId !== null) {
        removeToast(progressToastId);
      }
      if (mountedRef.current) {
        setPendingCheck(null);
      }
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    }
  };

  const folders = data?.import_folders ?? [];
  const globallyPaused = data?.import_folders_paused ?? false;
  const busy = pendingCheck !== null;

  return (
    <FocusTrap focusTrapOptions={{ allowOutsideClick: true }}>
      <div className="import-folders-modal-container" onKeyDown={handleKeyDown}>
        <div className="import-folders-modal-wrapper modal-shell modal-sheet">
          <div className="import-folders-modal-backdrop" onClick={onClose} />

          <div
            className="import-folders-modal-content modal-panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="import-folders-modal-title"
          >
            <div className="import-folders-modal-header modal-panel-head">
              <h2
                id="import-folders-modal-title"
                className="import-folders-modal-title"
              >
                Import Folders
              </h2>
              <button
                type="button"
                onClick={onClose}
                className="import-folders-modal-close-button modal-close"
                aria-label="Close"
              >
                <XMarkIcon className="import-folders-modal-close-icon" />
              </button>
            </div>

            <div className="import-folders-modal-body modal-panel-scroll">
              {loading ? (
                <p className="import-folders-status" role="status">
                  Loading import folders...
                </p>
              ) : loadError ? (
                <div className="import-folders-load-error">
                  <p className="import-folders-error" role="alert">
                    {loadError}
                  </p>
                  <PushButton variant="secondary" onClick={loadFolders}>
                    Retry
                  </PushButton>
                </div>
              ) : folders.length === 0 ? (
                <p className="import-folders-status">
                  No import folders are configured in Hydrus.
                </p>
              ) : (
                <>
                  {globallyPaused && (
                    <div
                      className="import-folders-banner import-folders-banner-warning"
                      role="status"
                    >
                      Import folders are paused globally in Hydrus.
                    </div>
                  )}
                  {actionError && (
                    <p className="import-folders-error" role="alert">
                      {actionError}
                    </p>
                  )}
                  <ul className="import-folders-list">
                    {folders.map((folder) => {
                      const checkingThis =
                        pendingCheck?.kind === "folder" &&
                        pendingCheck.name === folder.name;
                      return (
                        <li key={folder.name} className="import-folders-item">
                          <div className="import-folders-item-main">
                            <div className="import-folders-item-heading">
                              <span className="import-folders-name">
                                {folder.name}
                              </span>
                              <span
                                className={`import-folders-badge ${
                                  folder.paused
                                    ? "import-folders-badge-paused"
                                    : "import-folders-badge-active"
                                }`}
                              >
                                {folder.paused ? "Paused" : "Active"}
                              </span>
                            </div>
                            <span className="import-folders-path">
                              {folder.path}
                            </span>
                            <span className="import-folders-counts">
                              {formatImportFolderCounts(folder.counts)}
                            </span>
                            <span className="import-folders-schedule">
                              {formatImportFolderSchedule(folder)}
                            </span>
                          </div>
                          <div className="import-folders-item-actions">
                            <PushButton
                              variant="secondary"
                              onClick={() => void checkFolders(folder.name)}
                              disabled={globallyPaused || busy}
                            >
                              {checkingThis ? "Checking..." : "Check now"}
                            </PushButton>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
            </div>

            <div className="import-folders-modal-footer modal-panel-foot">
              <PushButton variant="secondary" onClick={onClose}>
                Cancel
              </PushButton>
              {!loading && !loadError && folders.length > 0 && (
                <PushButton
                  variant="primary"
                  onClick={() => void checkFolders()}
                  disabled={globallyPaused || busy}
                >
                  {pendingCheck?.kind === "all" ? "Checking..." : "Check All"}
                </PushButton>
              )}
            </div>
          </div>
        </div>
      </div>
    </FocusTrap>
  );
};

export default ImportFoldersModal;
