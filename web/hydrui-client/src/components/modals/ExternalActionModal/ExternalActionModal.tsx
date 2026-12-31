import { XMarkIcon } from "@heroicons/react/24/solid";
import { FocusTrap } from "focus-trap-react";
import React, { useEffect, useState } from "react";

import PushButton from "@/components/widgets/PushButton/PushButton";
import { useToastStore } from "@/store/toastStore";
import {
  ExternalAction,
  fetchExternalActions,
  runExternalAction,
} from "@/utils/externalActions";

import "./index.css";

interface ExternalActionModalProps {
  actions?: ExternalAction[];
  onClose: () => void;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return "Something went wrong. Please try again.";
}

const ExternalActionModal: React.FC<ExternalActionModalProps> = ({
  actions,
  onClose,
}) => {
  const {
    actions: { addToast },
  } = useToastStore();
  const [loadedActions, setLoadedActions] = useState<ExternalAction[] | null>(
    actions ?? null,
  );
  const [loading, setLoading] = useState(actions === undefined);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [url, setUrl] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (actions !== undefined) {
      setLoadedActions(actions);
      setLoading(false);
      setLoadError(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    fetchExternalActions()
      .then((list) => {
        if (!cancelled) {
          setLoadedActions(list);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setLoadError(errorMessage(err));
          setLoadedActions([]);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [actions]);

  useEffect(() => {
    if (!loadedActions || loadedActions.length === 0) {
      setSelectedId("");
      return;
    }
    setSelectedId((current) =>
      loadedActions.some((action) => action.id === current)
        ? current
        : (loadedActions[0]?.id ?? ""),
    );
  }, [loadedActions]);

  const selectedAction =
    loadedActions?.find((action) => action.id === selectedId) ?? null;

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) {
      return;
    }
    const trimmedUrl = url.trim();
    if (!trimmedUrl) {
      setError("Enter a URL.");
      return;
    }
    if (!selectedAction) {
      setError("Select an action.");
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await runExternalAction(selectedAction.id, trimmedUrl);
      addToast("action started", "success");
      onClose();
    } catch (err: unknown) {
      const message = errorMessage(err);
      setError(message);
      addToast(message, "error");
    } finally {
      setSubmitting(false);
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    }
  };

  return (
    <FocusTrap focusTrapOptions={{ allowOutsideClick: true }}>
      <div
        className="external-action-modal-container"
        onKeyDown={handleKeyDown}
      >
        <div className="external-action-modal-wrapper modal-shell modal-sheet">
          <div className="external-action-modal-backdrop" onClick={onClose} />

          <div
            className="external-action-modal-content modal-panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="external-action-modal-title"
          >
            <form
              id="external-action-form"
              className="external-action-modal-form"
              onSubmit={handleSubmit}
            >
              <div className="external-action-modal-header modal-panel-head">
                <h2
                  id="external-action-modal-title"
                  className="external-action-modal-title"
                >
                  External URL Actions
                </h2>
                <button
                  type="button"
                  onClick={onClose}
                  className="external-action-modal-close-button modal-close"
                  aria-label="Close"
                >
                  <XMarkIcon className="external-action-modal-close-icon" />
                </button>
              </div>

              <div className="external-action-modal-body modal-panel-scroll">
                {loading ? (
                  <p className="external-action-modal-status">
                    Loading actions...
                  </p>
                ) : loadError ? (
                  <p className="external-action-modal-error">{loadError}</p>
                ) : !loadedActions || loadedActions.length === 0 ? (
                  <p className="external-action-modal-status">
                    No external actions are available.
                  </p>
                ) : (
                  <div className="external-action-modal-fields">
                    {loadedActions.length > 1 ? (
                      <div className="external-action-modal-field">
                        <label
                          className="external-action-modal-label"
                          htmlFor="external-action-select"
                        >
                          Action
                        </label>
                        <select
                          id="external-action-select"
                          className="external-action-modal-select"
                          value={selectedId}
                          onChange={(event) =>
                            setSelectedId(event.target.value)
                          }
                          disabled={submitting}
                        >
                          {loadedActions.map((action) => (
                            <option key={action.id} value={action.id}>
                              {action.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    ) : (
                      selectedAction && (
                        <div className="external-action-modal-selected-name">
                          {selectedAction.name}
                        </div>
                      )
                    )}

                    {selectedAction?.description && (
                      <p className="external-action-modal-description">
                        {selectedAction.description}
                      </p>
                    )}
                    {selectedAction?.url_hint && (
                      <p className="external-action-modal-hint">
                        URL format: <code>{selectedAction.url_hint}</code>
                      </p>
                    )}

                    <div className="external-action-modal-field">
                      <label
                        className="external-action-modal-label"
                        htmlFor="external-action-url"
                      >
                        URL
                      </label>
                      <input
                        id="external-action-url"
                        className="external-action-modal-input"
                        type="text"
                        inputMode="url"
                        autoComplete="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        placeholder={selectedAction?.url_hint || "Enter URL"}
                        value={url}
                        onChange={(event) => setUrl(event.target.value)}
                        disabled={submitting}
                      />
                    </div>

                    {error && (
                      <p className="external-action-modal-error">{error}</p>
                    )}
                  </div>
                )}
              </div>

              <div className="external-action-modal-footer modal-panel-foot">
                <PushButton
                  type="button"
                  onClick={onClose}
                  variant="secondary"
                  disabled={submitting}
                >
                  Cancel
                </PushButton>
                <PushButton
                  type="submit"
                  variant="primary"
                  disabled={submitting || loading || !selectedAction}
                >
                  {submitting ? "Starting..." : "Run Action"}
                </PushButton>
              </div>
            </form>
          </div>
        </div>
      </div>
    </FocusTrap>
  );
};

export default ExternalActionModal;
