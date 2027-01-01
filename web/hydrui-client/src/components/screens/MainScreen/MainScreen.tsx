import {
  ArrowLeftEndOnRectangleIcon,
  ArrowTopRightOnSquareIcon,
  ArrowUpTrayIcon,
  Cog6ToothIcon,
  FolderIcon,
  InformationCircleIcon,
  PlusIcon,
  TagIcon,
} from "@heroicons/react/24/outline";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import AboutModal from "@/components/modals/AboutModal/AboutModal";
import DemoModal from "@/components/modals/DemoModal/DemoModal";
import ExternalActionModal from "@/components/modals/ExternalActionModal/ExternalActionModal";
import ImportFoldersModal from "@/components/modals/ImportFoldersModal/ImportFoldersModal";
import NewPageChooserModal from "@/components/modals/NewPageModal/NewPageChooserModal";
import SettingsModal from "@/components/modals/SettingsModal/SettingsModal";
import TranscriptionTranscriptModal from "@/components/modals/TranscriptionTranscriptModal/TranscriptionTranscriptModal";
import UploadFailuresModal from "@/components/modals/UploadFailuresModal/UploadFailuresModal";
import PopupPanel from "@/components/panels/PopupPanel/PopupPanel";
import BottomSheet from "@/components/widgets/BottomSheet/BottomSheet";
import ContextMenu from "@/components/widgets/Menu/ContextMenu";
import MenuBar from "@/components/widgets/Menu/MenuBar";
import Sidebar from "@/components/widgets/Sidebar/Sidebar";
import StatusBar from "@/components/widgets/StatusBar/StatusBar";
import TabView from "@/components/widgets/TabView/TabView";
import ToastContainer from "@/components/widgets/Toast/ToastContainer";
import { NEW_PAGE_MIN_API_VERSION } from "@/constants/imports";
import { useIsCompactLayout } from "@/hooks/useMediaQuery";
import { client, useApiActions } from "@/store/apiStore";
import { MenuBarMenu } from "@/store/contextMenuStore";
import { usePageStore } from "@/store/pageStore";
import { useUIStateActions, useUIStateStore } from "@/store/uiStateStore";
import {
  ExternalAction,
  fetchExternalActions,
  readExternalActionsFlag,
} from "@/utils/externalActions";
import { uploadFiles } from "@/utils/fileUpload";
import { isDemoMode, isServerMode } from "@/utils/modes";

import "./index.css";

const SIDEBAR_MIN = 150;

const MainScreen = () => {
  const { setCredentials, setAuthenticated } = useApiActions();
  const { setSidebarHidden, setSidebarWidthPercent } = useUIStateActions();
  const hydrusApiVersion = usePageStore((state) => state.hydrusApiVersion);
  const canCreateHydrusPages =
    hydrusApiVersion !== null && hydrusApiVersion >= NEW_PAGE_MIN_API_VERSION;
  const isCompact = useIsCompactLayout();
  const externalActionsEnabled = readExternalActionsFlag();
  const [externalActions, setExternalActions] = useState<ExternalAction[]>([]);
  const [showExternalActionsModal, setShowExternalActionsModal] =
    useState(false);
  const [importFoldersAvailable, setImportFoldersAvailable] = useState(false);
  const [showImportFoldersModal, setShowImportFoldersModal] = useState(false);
  const [showTagsSheet, setShowTagsSheet] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [showNewPageModal, setShowNewPageModal] = useState(false);
  const [showAboutModal, setShowAboutModal] = useState(false);
  const [showDemoModal, setShowDemoModal] = useState(isDemoMode);
  const [sidebarWidth, setSidebarWidth] = useState({
    hidden: useUIStateStore.getState().sidebarHidden,
    percent: useUIStateStore.getState().sidebarWidthPercent,
    pixels: 0,
    lastX: -1,
  });
  // On phones the sidebar lives in a bottom sheet, so compact mode must not
  // write back the desktop split state. Rotating back restores it untouched.
  if (!isCompact) {
    setSidebarHidden(sidebarWidth.hidden);
    setSidebarWidthPercent(sidebarWidth.percent);
  }
  const mainRef = useRef<HTMLDivElement>(null);
  const tagsButtonRef = useRef<HTMLButtonElement>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);

  const handleUploadClick = useCallback(() => {
    uploadInputRef.current?.click();
  }, []);

  const handleUploadFiles = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(event.currentTarget.files ?? []);
      // Reset so selecting the same file again still fires change.
      event.currentTarget.value = "";
      if (files.length === 0) {
        return;
      }
      void uploadFiles(files);
    },
    [],
  );

  useEffect(() => {
    // The import folder API is an optional Hydrus addition. Probe once on
    // mount and stay silent if the endpoint is unavailable. Demo mode uses a
    // fixed in-memory backend that does not implement the route.
    if (isDemoMode) {
      return;
    }
    const controller = new AbortController();
    let cancelled = false;
    client
      .getImportFolders(controller.signal)
      .then(() => {
        if (!cancelled && !controller.signal.aborted) {
          setImportFoldersAvailable(true);
        }
      })
      .catch(() => {
        // Stock Hydrus returns 404 for this route; leave the menu item hidden.
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, []);

  useEffect(() => {
    if (!externalActionsEnabled) {
      setExternalActions([]);
      return;
    }
    let cancelled = false;
    fetchExternalActions()
      .then((actions) => {
        if (!cancelled) {
          setExternalActions(actions);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setExternalActions([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [externalActionsEnabled]);

  // The tags sheet only exists in the compact layout; if the viewport grows
  // while it is open, close it so it does not linger over the desktop layout.
  useEffect(() => {
    if (!isCompact) {
      setShowTagsSheet(false);
    }
  }, [isCompact]);

  const handleMouseMove = useCallback((event: MouseEvent) => {
    setSidebarWidth((current) => {
      if (!mainRef.current) {
        return current;
      }
      event.preventDefault();
      event.stopPropagation();
      const movementX = event.pageX - current.lastX;
      if (current.hidden) {
        const clientLeft = mainRef.current.getBoundingClientRect().left;
        const pixels = event.pageX - clientLeft - 5;
        if (pixels > SIDEBAR_MIN) {
          return {
            ...current,
            hidden: false,
            percent: (pixels / mainRef.current.clientWidth) * 100,
            pixels,
            lastX: event.pageX,
          };
        } else {
          return current;
        }
      } else {
        const pixels = current.pixels + movementX;
        if (pixels < SIDEBAR_MIN) {
          return {
            ...current,
            hidden: true,
            lastX: event.pageX,
          };
        } else {
          return {
            ...current,
            percent: (pixels / mainRef.current.clientWidth) * 100,
            pixels,
            lastX: event.pageX,
          };
        }
      }
    });
  }, []);
  const handleMouseUp = useCallback(() => {
    window.removeEventListener("mousemove", handleMouseMove);
    window.removeEventListener("mouseup", handleMouseUp);
  }, [handleMouseMove]);
  const handleMouseDown = useCallback(
    (event: React.MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      setSidebarWidth((current) => ({ ...current, lastX: event.pageX }));
      window.addEventListener("mousemove", handleMouseMove);
      window.addEventListener("mouseup", handleMouseUp);
    },
    [handleMouseMove, handleMouseUp],
  );
  const handleDoubleClick = useCallback(() => {
    setSidebarWidth((value) => ({ ...value, hidden: !value.hidden }));
  }, []);

  useLayoutEffect(() => {
    if (isCompact) {
      return;
    }
    const adjustSidebarWidth = () => {
      setSidebarWidth((current) => {
        if (!mainRef.current) {
          return current;
        }
        const pixels = (current.percent * mainRef.current.clientWidth) / 100;
        return {
          ...current,
          pixels: pixels < SIDEBAR_MIN ? SIDEBAR_MIN : pixels,
        };
      });
    };

    adjustSidebarWidth();

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(adjustSidebarWidth);
      if (mainRef.current) {
        resizeObserver.observe(mainRef.current);
      }
    } else {
      window.addEventListener("resize", adjustSidebarWidth);
    }

    return () => {
      if (resizeObserver) {
        resizeObserver.disconnect();
      } else {
        window.removeEventListener("resize", adjustSidebarWidth);
      }
    };
  }, [isCompact]);

  const menus: MenuBarMenu[] = [
    {
      label: "Hydrui",
      items: [
        {
          id: "new-page",
          label: "New Page...",
          description: canCreateHydrusPages
            ? "Create a new page in Hydrus."
            : `Creating Hydrus pages needs Hydrus Client API v${NEW_PAGE_MIN_API_VERSION} or newer.`,
          icon: <PlusIcon />,
          disabled: !canCreateHydrusPages,
          onClick: () => setShowNewPageModal(true),
        },
        ...(importFoldersAvailable
          ? [
              {
                id: "import-folders",
                label: "Import Folders...",
                description: "List Hydrus import folders and check them now.",
                icon: <FolderIcon />,
                onClick: () => setShowImportFoldersModal(true),
              },
            ]
          : []),
        ...(externalActionsEnabled && externalActions.length > 0
          ? [
              {
                id: "external-url-actions",
                label: "External URL Actions...",
                description: "Run a configured external URL action.",
                icon: <ArrowTopRightOnSquareIcon />,
                onClick: () => setShowExternalActionsModal(true),
              },
            ]
          : []),
        {
          id: "settings",
          label: "Settings",
          icon: <Cog6ToothIcon />,
          onClick: () => setShowSettingsModal(true),
        },
        {
          id: "divider",
          label: "",
          divider: true,
        },
        {
          id: "logout",
          label: "Log out",
          icon: <ArrowLeftEndOnRectangleIcon />,
          onClick: async () => {
            setCredentials("", "");
            if (isServerMode) {
              await fetch("/logout", {
                method: "POST",
              });
            }
            setAuthenticated(false);
          },
        },
      ],
    },
    {
      label: "Help",
      items: [
        {
          id: "about",
          label: "About Hydrui",
          icon: <InformationCircleIcon />,
          onClick: () => setShowAboutModal(true),
        },
      ],
    },
  ];

  return (
    <div
      className={`main-screen ${isCompact ? "main-screen-compact" : ""}`}
      ref={mainRef}
    >
      <MenuBar
        menus={menus}
        actions={
          <>
            <button
              type="button"
              className="menu-bar-action"
              onClick={handleUploadClick}
              title="Upload files"
            >
              <ArrowUpTrayIcon className="menu-bar-action-icon" />
              <span>Upload</span>
            </button>
            <input
              ref={uploadInputRef}
              type="file"
              multiple
              hidden
              onChange={handleUploadFiles}
              aria-label="Upload files"
            />
          </>
        }
      />
      <div className="main-screen-content">
        {!isCompact &&
          (sidebarWidth.hidden ? undefined : (
            <div
              className="main-screen-sidebar"
              style={{
                width: sidebarWidth.pixels || `${sidebarWidth.percent}%`,
              }}
            >
              <Sidebar />
            </div>
          ))}
        {!isCompact && (
          <div className="main-screen-divider">
            <svg
              width="10"
              height="100%"
              viewBox="0 0 10 20"
              className="main-screen-divider-handle"
              onMouseDown={handleMouseDown}
              onDoubleClick={handleDoubleClick}
            >
              <circle cx="5" cy="2" r="2" fill="currentColor" opacity="0.4" />
              <circle cx="5" cy="8" r="2" fill="currentColor" opacity="0.4" />
              <circle cx="5" cy="14" r="2" fill="currentColor" opacity="0.4" />
            </svg>
          </div>
        )}
        <div className="main-screen-tab-view">
          <TabView />
        </div>
      </div>

      {isCompact ? (
        <div className="main-screen-compact-bar">
          <div className="main-screen-compact-status">
            <StatusBar compact />
          </div>
          <button
            ref={tagsButtonRef}
            type="button"
            className={`main-screen-tags-button ${showTagsSheet ? "is-open" : ""}`}
            onClick={() => setShowTagsSheet(true)}
            aria-haspopup="dialog"
            aria-expanded={showTagsSheet}
          >
            <TagIcon className="main-screen-tags-icon" />
            <span>Tags</span>
          </button>
        </div>
      ) : (
        <div className="main-screen-status-bar">
          <StatusBar />
        </div>
      )}

      {showTagsSheet && (
        <BottomSheet
          title="Tags and preview"
          onClose={() => {
            setShowTagsSheet(false);
          }}
          returnFocusRef={tagsButtonRef}
        >
          <Sidebar stacked />
        </BottomSheet>
      )}

      <PopupPanel />
      <ContextMenu />
      <ToastContainer />
      <TranscriptionTranscriptModal />
      <UploadFailuresModal />
      {showAboutModal && (
        <AboutModal onClose={() => setShowAboutModal(false)} />
      )}
      {showExternalActionsModal && (
        <ExternalActionModal
          actions={externalActions}
          onClose={() => setShowExternalActionsModal(false)}
        />
      )}
      {showImportFoldersModal && (
        <ImportFoldersModal onClose={() => setShowImportFoldersModal(false)} />
      )}
      {showSettingsModal && (
        <SettingsModal onClose={() => setShowSettingsModal(false)} />
      )}
      {showNewPageModal && (
        <NewPageChooserModal onClose={() => setShowNewPageModal(false)} />
      )}
      {showDemoModal && <DemoModal onClose={() => setShowDemoModal(false)} />}
    </div>
  );
};

export default MainScreen;
