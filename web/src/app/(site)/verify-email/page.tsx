import type { Metadata } from "next";
import { VerifyEmailView } from "@/components/auth/auth-views";

export const metadata: Metadata = {
  title: "Verify your email",
  description: "Confirm your email address to activate your free heyy.coach account.",
  alternates: { canonical: "/verify-email" },
  robots: { index: false, follow: false },
};

export default function Page() {
  return <VerifyEmailView />;
}
