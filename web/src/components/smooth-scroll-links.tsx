"use client";

import { useEffect } from "react";

/**
 * Intercepts in-page anchor clicks (href="#section") to:
 *  - smooth-scroll to the target, and
 *  - keep the URL hash OUT of the address bar
 * so refreshing the page never jumps to a section.
 */
export function SmoothScrollLinks() {
    useEffect(() => {
        function handleClick(e: MouseEvent) {
            if (e.defaultPrevented || e.button !== 0) return;
            const target = e.target as HTMLElement | null;
            const anchor = target?.closest?.('a[href^="#"]') as
                | HTMLAnchorElement
                | null;
            if (!anchor) return;

            const href = anchor.getAttribute("href");
            if (!href) return;

            // Placeholder links ("#") - don't jump to top.
            if (href === "#") {
                e.preventDefault();
                return;
            }

            const id = decodeURIComponent(href.slice(1));
            const el = document.getElementById(id);
            if (!el) return;

            e.preventDefault();
            el.scrollIntoView({ behavior: "smooth", block: "start" });

            // Strip the hash so a refresh won't re-scroll. Keep path + query (UTMs).
            history.replaceState(
                null,
                "",
                window.location.pathname + window.location.search,
            );
        }

        document.addEventListener("click", handleClick);
        return () => document.removeEventListener("click", handleClick);
    }, []);

    return null;
}
