import type { Metadata } from "next";
import { ResetPasswordView } from "@/components/auth/auth-views";

export const metadata: Metadata = {
  title: "Reset your password",
  description: "Choose a new password for your heyy.coach account.",
  alternates: { canonical: "/reset-password" },
  robots: { index: false, follow: false },
};

export default function Page() {
  return <ResetPasswordView />;
}
