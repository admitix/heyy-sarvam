"use client";

/**
 * One-shot "flash" message that survives a client-side navigation. Set it
 * before routing, then the <FlashToast /> mounted in the layout reads and
 * clears it on the destination page.
 */
const KEY = "fde_flash";

export function setFlash(message: string) {
  try {
    sessionStorage.setItem(KEY, message);
  } catch {
    /* ignore */
  }
}

export function takeFlash(): string | null {
  try {
    const m = sessionStorage.getItem(KEY);
    if (m) sessionStorage.removeItem(KEY);
    return m;
  } catch {
    return null;
  }
}
