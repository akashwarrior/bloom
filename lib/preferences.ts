import { z } from "zod";

export const HOME_THEMES = ["Meadow", "Coast", "Rail", "Sky", "Dock"] as const;
export type HomeTheme = (typeof HOME_THEMES)[number];

export type UserPreferences = {
  homeTheme: HomeTheme;
  homeRecents: boolean;
  homeMotion: boolean;
  completionSound: boolean;
  completionNotification: boolean;
  productEmails: boolean;
  reduceMotion: boolean;
  earlyAccess: boolean;
};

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

export const preferencesPatchSchema = z
  .strictObject({
    homeTheme: z.enum(HOME_THEMES).optional(),
    homeRecents: z.boolean().optional(),
    homeMotion: z.boolean().optional(),
    completionSound: z.boolean().optional(),
    completionNotification: z.boolean().optional(),
    productEmails: z.boolean().optional(),
    reduceMotion: z.boolean().optional(),
    earlyAccess: z.boolean().optional(),
  })
  .refine(
    (patch) => Object.keys(patch).length > 0,
    "At least one preference is required",
  );

export type PreferencesPatch = z.infer<typeof preferencesPatchSchema>;
