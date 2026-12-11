import { create } from "zustand";

export type ThemeMode = "light" | "dark";

interface UiState {
  theme: ThemeMode;
  mobileNavOpen: boolean;
  toggleTheme: () => void;
  setMobileNavOpen: (open: boolean) => void;
}

export const useUiStore = create<UiState>((set) => ({
  theme: "light",
  mobileNavOpen: false,
  toggleTheme: () =>
    set((state) => {
      const next: ThemeMode = state.theme === "light" ? "dark" : "light";
      if (typeof document !== "undefined") {
        document.documentElement.setAttribute("data-theme", next);
      }
      return { theme: next };
    }),
  setMobileNavOpen: (open) => set({ mobileNavOpen: open })
}));
