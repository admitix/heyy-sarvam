import type { Metadata } from "next";
import { ForgotPasswordView } from "@/components/auth/auth-views";

export const metadata: Metadata = {
  title: "Forgot password",
  description: "Get a link to reset your heyy.coach password.",
  alternates: { canonical: "/forgot-password" },
  robots: { index: false, follow: true },
};

export default function Page() {
  return <ForgotPasswordView />;
}
