import { AuthScreen } from "@/components/auth-form";

export const metadata = { title: "Log in · Bloom" };

export default function Page() {
  return <AuthScreen mode="login" />;
}
