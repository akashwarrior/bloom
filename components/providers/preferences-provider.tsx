"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import { readJsonResponse } from "@/lib/http";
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
  const currentRef = useRef(preferences);
  useEffect(() => {
    currentRef.current = preferences;
  }, [preferences]);

  useEffect(() => {
    document.documentElement.toggleAttribute(
      "data-reduce-motion",
      preferences.reduceMotion,
    );
    return () => document.documentElement.removeAttribute("data-reduce-motion");
  }, [preferences.reduceMotion]);

  const updatePreferences = useCallback(async (patch: PreferencesPatch) => {
    const previous = currentRef.current;
    const optimistic = { ...previous, ...patch };
    currentRef.current = optimistic;
    setPreferences(optimistic);
    try {
      const response = await fetch("/api/preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const saved = await readJsonResponse<UserPreferences>(
        response,
        "Couldn’t save preferences",
      );
      currentRef.current = saved;
      setPreferences(saved);
      return saved;
    } catch (error) {
      currentRef.current = previous;
      setPreferences(previous);
      toast.error(
        error instanceof Error ? error.message : "Couldn’t save preferences",
      );
      throw error;
    }
  }, []);

  return (
    <PreferencesContext.Provider value={{ preferences, updatePreferences }}>
      {children}
    </PreferencesContext.Provider>
  );
}

export function usePreferences() {
  return useContext(PreferencesContext);
}
