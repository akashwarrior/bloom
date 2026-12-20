import "server-only";

import { betterAuth } from "better-auth";
import { nextCookies } from "better-auth/next-js";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { headers } from "next/headers";
import { cache } from "react";
import prisma from "@/lib/prisma";

const clientId = process.env.GOOGLE_CLIENT_ID;
const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
const google = clientId && clientSecret ? { clientId, clientSecret } : null;
export const googleSignInEnabled = Boolean(google);

export const auth = betterAuth({
  secret: process.env.BETTER_AUTH_SECRET,
  baseURL: process.env.BETTER_AUTH_URL,

  database: prismaAdapter(prisma, {
    provider: "postgresql",
  }),

  emailAndPassword: {
    enabled: true,
  },

  socialProviders: google ? { google } : {},

  session: {
    cookieCache: {
      enabled: true,
      maxAge: 10 * 60,
    },
  },

  plugins: [nextCookies()],
});

export const getServerSession = cache(async () =>
  auth.api.getSession({ headers: await headers() }),
);
