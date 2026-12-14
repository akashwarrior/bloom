"use client";

import { createContext, useContext, type ReactNode } from "react";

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
