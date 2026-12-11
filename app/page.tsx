import { redirect } from "next/navigation";
import { LandingPage } from "@/components/landing/landing-page";
import { getServerSession } from "@/lib/auth";

export default async function Landing() {
  if (await getServerSession()) redirect("/home");
  return <LandingPage />;
}
