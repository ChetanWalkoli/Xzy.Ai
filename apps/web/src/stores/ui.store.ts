import { create } from "zustand";

export type ThemeMode = "light" | "dark";

export interface ToastItem {
  id: string;
  message: string;
  tone: "info" | "success" | "error";
}

function readInitialTheme(): ThemeMode {
  if (typeof window === "undefined") return "light";
  try {
    const stored = window.localStorage.getItem("xzy_theme");
    if (stored === "dark" || stored === "light") {
      document.documentElement.setAttribute("data-theme", stored);
      return stored;
    }
  } catch {
    // Ignore storage access errors in restricted browsing contexts
  }
  document.documentElement.setAttribute("data-theme", "light");
  return "light";
}

interface UiState {
  theme: ThemeMode;
  mobileNavOpen: boolean;
  toasts: ToastItem[];
  toggleTheme: () => void;
  setTheme: (theme: ThemeMode) => void;
  setMobileNavOpen: (open: boolean) => void;
  pushToast: (message: string, tone?: ToastItem["tone"]) => void;
  dismissToast: (id: string) => void;
}

export const useUiStore = create<UiState>((set) => ({
  theme: readInitialTheme(),
  mobileNavOpen: false,
  toasts: [],
  toggleTheme: () =>
    set((state) => {
      const next: ThemeMode = state.theme === "light" ? "dark" : "light";
      if (typeof document !== "undefined") {
        document.documentElement.setAttribute("data-theme", next);
      }
      try {
        window.localStorage.setItem("xzy_theme", next);
      } catch {
        // Ignore storage write failures
      }
      return { theme: next };
    }),
  setTheme: (theme) =>
    set(() => {
      if (typeof document !== "undefined") {
        document.documentElement.setAttribute("data-theme", theme);
      }
      try {
        window.localStorage.setItem("xzy_theme", theme);
      } catch {
        // Ignore storage write failures
      }
      return { theme };
    }),
  setMobileNavOpen: (open) => set({ mobileNavOpen: open }),
  pushToast: (message, tone = "success") => {
    const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    set((state) => ({ toasts: [...state.toasts.slice(-2), { id, message, tone }] }));
    if (typeof window !== "undefined") {
      window.setTimeout(() => {
        set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) }));
      }, 3600);
    }
  },
  dismissToast: (id) => set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) }))
}));
