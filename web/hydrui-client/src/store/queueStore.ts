import { create } from "zustand";
import { persist } from "zustand/middleware";

import { jsonStorage } from "@/store/storage";

export interface DismissableSeed {
  sourceKey: string;
  importData: string;
  status: number;
  modified?: number | undefined;
  created?: number | undefined;
}

export function getQueueScopeKey(pageType: number, pageName: string): string {
  return `${pageType}:${pageName}`;
}

export function getQueueSeedKey(sourceKey: string, importData: string): string {
  return `${sourceKey}\0${importData}`;
}

export function getQueueSeedFingerprint(
  status: number,
  modified?: number,
  created?: number,
): string {
  return `${status}:${modified ?? created ?? 0}`;
}

interface QueueStoreState {
  // Maps scopeKey -> (seedKey -> fingerprint)
  dismissedByScope: Record<string, Record<string, string>>;
  actions: {
    dismissSeeds: (
      scopeKey: string,
      seeds: DismissableSeed[],
    ) => Record<string, string>;
    restoreScopeSnapshot: (
      scopeKey: string,
      snapshot: Record<string, string>,
    ) => void;
    clearDismissedScope: (scopeKey: string) => void;
  };
}

export const useQueueStore = create<QueueStoreState>()(
  persist(
    (set, get) => ({
      dismissedByScope: {},
      actions: {
        dismissSeeds: (scopeKey, seeds) => {
          const previous = { ...(get().dismissedByScope[scopeKey] ?? {}) };
          if (seeds.length === 0) {
            return previous;
          }
          const updated = { ...previous };
          for (const seed of seeds) {
            const key = getQueueSeedKey(seed.sourceKey, seed.importData);
            updated[key] = getQueueSeedFingerprint(
              seed.status,
              seed.modified,
              seed.created,
            );
          }
          set((state) => ({
            dismissedByScope: {
              ...state.dismissedByScope,
              [scopeKey]: updated,
            },
          }));
          return previous;
        },

        restoreScopeSnapshot: (scopeKey, snapshot) => {
          set((state) => {
            const next = { ...state.dismissedByScope };
            if (Object.keys(snapshot).length === 0) {
              delete next[scopeKey];
            } else {
              next[scopeKey] = snapshot;
            }
            return { dismissedByScope: next };
          });
        },

        clearDismissedScope: (scopeKey) => {
          set((state) => {
            if (!state.dismissedByScope[scopeKey]) {
              return state;
            }
            const next = { ...state.dismissedByScope };
            delete next[scopeKey];
            return { dismissedByScope: next };
          });
        },
      },
    }),
    {
      name: "hydrui-queue-state",
      storage: jsonStorage,
      partialize: (state) => ({
        dismissedByScope: state.dismissedByScope,
      }),
    },
  ),
);
