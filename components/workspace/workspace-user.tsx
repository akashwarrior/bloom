"use client";

import { createContext, useContext, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { authClient } from "@/lib/auth-client";

type WorkspaceUser = {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
};

const UserContext = createContext<WorkspaceUser | null>(null);

export function WorkspaceUserProvider({
  user,
  children,
}: {
  user: WorkspaceUser;
  children: ReactNode;
}) {
  return <UserContext.Provider value={user}>{children}</UserContext.Provider>;
}

export function useWorkspaceUser() {
  const user = useContext(UserContext);
  if (!user)
    throw new Error(
      "useWorkspaceUser must be used inside the workspace layout",
    );
  return user;
}

export function initial(name: string) {
  return name.trim().slice(0, 1).toUpperCase() || "U";
}

export function useLogout() {
  const router = useRouter();
  return async () => {
    try {
      const { error } = await authClient.signOut();
      if (error) throw new Error(error.message || "Could not log out");
      router.replace("/login");
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not log out");
    }
  };
}
