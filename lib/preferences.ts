import { z } from "zod";

export const HOME_THEMES = ["Meadow", "Coast", "Rail", "Sky", "Dock"] as const;
export type HomeTheme = (typeof HOME_THEMES)[number];

const preferencesSchema = z.strictObject({
  homeTheme: z.enum(HOME_THEMES),
  homeRecents: z.boolean(),
  homeMotion: z.boolean(),
  completionSound: z.boolean(),
  completionNotification: z.boolean(),
  productEmails: z.boolean(),
  reduceMotion: z.boolean(),
  earlyAccess: z.boolean(),
});

export type UserPreferences = z.infer<typeof preferencesSchema>;

export const DEFAULT_PREFERENCES: UserPreferences = {
  homeTheme: "Meadow",
  homeRecents: true,
  homeMotion: true,
  completionSound: true,
  completionNotification: false,
  productEmails: true,
  reduceMotion: false,
  earlyAccess: false,
};

export const preferencesPatchSchema = preferencesSchema
  .partial()
  .refine(
    (patch) => Object.keys(patch).length > 0,
    "At least one preference is required",
  );

export type PreferencesPatch = z.infer<typeof preferencesPatchSchema>;
