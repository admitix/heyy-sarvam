"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { LogOut, UserRound } from "lucide-react";
import { signOut, useAccount } from "@/lib/account";

/** "Sign in" for learners with an account, or their email and a sign-out button once signed in. */
export function AccountButton() {
  const account = useAccount();
  const pathname = usePathname();
  const router = useRouter();
  if (account === undefined) return <span className="hidden w-[72px] sm:block" aria-hidden />;
  if (!account)
    return (
      <Link
        href={`/login?redirect=${encodeURIComponent(pathname || "/")}`}
        className="hidden h-10 items-center gap-1.5 rounded-xl px-3 text-[14px] font-medium text-[var(--lv2-ink-2)] hover:bg-[var(--lv2-paper-2)] hover:text-[var(--lv2-ink)] sm:flex"
      >
        <UserRound size={16} aria-hidden /> Sign in
      </Link>
    );
  return (
    <span className="hidden items-center gap-1 sm:flex">
      <span className="max-w-[160px] truncate text-[13px] text-[var(--lv2-ink-2)]" title={account.email}>
        {account.name || account.email}
      </span>
      <button
        type="button"
        onClick={async () => {
          await signOut();
          router.refresh();
        }}
        className="grid h-10 w-10 place-items-center rounded-xl text-[var(--lv2-ink-2)] hover:bg-[var(--lv2-paper-2)] hover:text-[var(--lv2-ink)]"
      >
        <LogOut size={16} aria-hidden />
        <span className="sr-only">Sign out</span>
      </button>
    </span>
  );
}
