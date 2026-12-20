import { googleSignInEnabled } from "@/lib/auth";
import { AuthScreen } from "@/components/auth-form";

export const metadata = { title: "Sign up · Bloom" };

export default function Page() {
  return <AuthScreen mode="signup" googleEnabled={googleSignInEnabled} />;
}
