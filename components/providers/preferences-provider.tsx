"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import { preferenceUpdater } from "@/lib/preferences.client";
import {
  DEFAULT_PREFERENCES,
  type PreferencesPatch,
  type UserPreferences,
} from "@/lib/preferences";

type PreferencesContextValue = {
  preferences: UserPreferences;
  updatePreferences: (patch: PreferencesPatch) => Promise<UserPreferences>;
};

const PreferencesContext = createContext<PreferencesContextValue>({
  preferences: DEFAULT_PREFERENCES,
  updatePreferences: async () => DEFAULT_PREFERENCES,
});

export function PreferencesProvider({
  initial = DEFAULT_PREFERENCES,
  children,
}: {
  initial?: UserPreferences;
  children: ReactNode;
}) {
  const [preferences, setPreferences] = useState<UserPreferences>(initial);
  const [save] = useState(() => preferenceUpdater(initial, setPreferences));

  useEffect(() => {
    document.documentElement.toggleAttribute(
      "data-reduce-motion",
      preferences.reduceMotion,
    );
    return () => document.documentElement.removeAttribute("data-reduce-motion");
  }, [preferences.reduceMotion]);

  const updatePreferences = useCallback(async (patch: PreferencesPatch) => {
    try {
      return await save(patch);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Couldn’t save preferences",
      );
      throw error;
    }
  }, [save]);

  return (
    <PreferencesContext.Provider value={{ preferences, updatePreferences }}>
      {children}
    </PreferencesContext.Provider>
  );
}

export function usePreferences() {
  return useContext(PreferencesContext);
}
