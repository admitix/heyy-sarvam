"use client";

import { useEffect } from "react";
import { m } from "motion/react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

const EASE = [0.22, 1, 0.36, 1] as const;

/**
 * Shared modal shell: animated backdrop + panel, body scroll-lock, and
 * Escape-to-close. Previously the backdrop markup, scroll-lock effect, and
 * Escape handler were duplicated in the curriculum, whats-included, and
 * enterprise modals.
 *
 * Render it inside an <AnimatePresence> so the exit animation plays:
 *   <AnimatePresence>{open && <Modal onClose={...}>...</Modal>}</AnimatePresence>
 */
export function Modal({
    onClose,
    label,
    overlayClassName,
    panelClassName,
    children,
}: {
    onClose: () => void;
    label: string;
    /** Controls overlay alignment / padding / background opacity. */
    overlayClassName?: string;
    panelClassName?: string;
    children: ReactNode;
}) {
    useEffect(() => {
        document.body.style.overflow = "hidden";
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") onClose();
        };
        window.addEventListener("keydown", onKey);
        return () => {
            document.body.style.overflow = "";
            window.removeEventListener("keydown", onKey);
        };
    }, [onClose]);

    return (
        <m.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className={cn(
                "fixed inset-0 z-100 flex backdrop-blur-sm",
                overlayClassName
            )}
        >
            <m.div
                initial={{ opacity: 0, y: 40, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 40, scale: 0.98 }}
                transition={{ duration: 0.35, ease: EASE }}
                onClick={(e) => e.stopPropagation()}
                role="dialog"
                aria-modal="true"
                aria-label={label}
                className={panelClassName}
            >
                {children}
            </m.div>
        </m.div>
    );
}
