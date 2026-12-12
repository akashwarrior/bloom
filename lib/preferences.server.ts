import "server-only";

import prisma from "@/lib/prisma";
import {
  DEFAULT_PREFERENCES,
  type PreferencesPatch,
  type UserPreferences,
} from "@/lib/preferences";

const preferencesSelect = {
  homeTheme: true,
  homeRecents: true,
  homeMotion: true,
  completionSound: true,
  completionNotification: true,
  productEmails: true,
  reduceMotion: true,
  earlyAccess: true,
} as const;

export async function getPreferences(userId: string): Promise<UserPreferences> {
  const row = await prisma.userPreferences.findUnique({
    where: { userId },
    select: preferencesSelect,
  });
  return row ?? DEFAULT_PREFERENCES;
}

export async function updatePreferences(
  userId: string,
  patch: PreferencesPatch,
): Promise<UserPreferences> {
  return prisma.userPreferences.upsert({
    where: { userId },
    create: { userId, ...DEFAULT_PREFERENCES, ...patch },
    update: patch,
    select: preferencesSelect,
  });
}
