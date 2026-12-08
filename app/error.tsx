"use client";

import { StatusPage } from "@/components/status-page";

export default function Error({
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  return <StatusPage retry={retry} />;
}
