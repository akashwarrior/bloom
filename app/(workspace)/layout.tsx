import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import {
  dehydrate,
  HydrationBoundary,
  QueryClient,
} from "@tanstack/react-query";
import { QueryProvider } from "@/components/providers/query-provider";
import { PreferencesProvider } from "@/components/providers/preferences-provider";
import { WorkspaceUserProvider } from "@/components/workspace/workspace-user";
import { getServerSession } from "@/lib/auth";
import { BILLING_QUERY_KEY } from "@/lib/billing";
import { getBilling } from "@/lib/billing.server";
import { getPreferences } from "@/lib/preferences.server";

export default async function WorkspaceLayout({
  children,
}: {
  children: ReactNode;
}) {
  const session = await getServerSession();
  if (!session) redirect("/login");
  const { id, name, email, emailVerified } = session.user;
  const [billing, preferences] = await Promise.all([
    getBilling(id),
    getPreferences(id),
  ]);
  const queryClient = new QueryClient();
  queryClient.setQueryData(BILLING_QUERY_KEY, billing);

  return (
    <QueryProvider key={id}>
      <HydrationBoundary state={dehydrate(queryClient)}>
        <PreferencesProvider initial={preferences}>
          <WorkspaceUserProvider user={{ id, name, email, emailVerified }}>
            {children}
          </WorkspaceUserProvider>
        </PreferencesProvider>
      </HydrationBoundary>
    </QueryProvider>
  );
}
