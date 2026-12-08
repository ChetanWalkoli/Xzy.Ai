import { create } from "zustand";

interface AuthUiState {
  sessionNotice: string | null;
  setSessionNotice: (notice: string | null) => void;
}

export const useAuthUiStore = create<AuthUiState>((set) => ({
  sessionNotice: null,
  setSessionNotice: (notice) => set({ sessionNotice: notice })
}));
