import type { Metadata } from "next";
import { SignupView } from "@/components/auth/auth-views";

export const metadata: Metadata = {
  title: "Create a free account",
  description: "A free heyy.coach account opens all of week 1 of any course, the voice tutor and Hey Coach, in 11 Indian languages.",
  alternates: { canonical: "/signup" },
  robots: { index: false, follow: true },
};

export default function Page() {
  return <SignupView />;
}
