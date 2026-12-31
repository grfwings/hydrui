import { create } from "zustand";

export type UploadFailureOutcome = "failed" | "vetoed" | "error";

export interface UploadFailure {
  filename: string;
  reason: string;
  outcome: UploadFailureOutcome;
}

interface UploadState {
  failures: UploadFailure[];
  isModalOpen: boolean;
  actions: {
    openModal: (failures: UploadFailure[]) => void;
    closeModal: () => void;
  };
}

export const useUploadStore = create<UploadState>((set) => ({
  failures: [],
  isModalOpen: false,
  actions: {
    openModal: (failures) =>
      set(failures.length > 0 ? { failures, isModalOpen: true } : {}),
    closeModal: () => set({ isModalOpen: false }),
  },
}));
