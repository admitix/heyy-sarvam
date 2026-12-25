import type { Metadata } from "next";
import { LoginView } from "@/components/auth/auth-views";

export const metadata: Metadata = {
  title: "Sign in",
  description: "Sign in to heyy.coach to pick up your courses, tutor and Hey Coach notes on any device.",
  alternates: { canonical: "/login" },
  robots: { index: false, follow: true },
};

export default function Page() {
  return <LoginView />;
}
