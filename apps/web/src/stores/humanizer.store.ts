import { create } from "zustand";
import type { HumanizationSettings } from "@xzy/shared-types";

interface HumanizerState {
  activeJobId: string | null;
  draftText: string;
  settings: HumanizationSettings;
  setActiveJobId: (jobId: string | null) => void;
  setDraftText: (text: string) => void;
  setSettings: (patch: Partial<HumanizationSettings>) => void;
}

export const useHumanizerStore = create<HumanizerState>((set) => ({
  activeJobId: null,
  draftText: "",
  settings: {
    tone: "natural",
    style: "balanced",
    strength: "medium"
  },
  setActiveJobId: (activeJobId) => set({ activeJobId }),
  setDraftText: (draftText) => set({ draftText }),
  setSettings: (patch) =>
    set((state) => ({
      settings: { ...state.settings, ...patch }
    }))
}));
