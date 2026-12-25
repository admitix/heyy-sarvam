/**
 * The theme's storage key and <html> attribute, and the inline script that applies a saved dark theme before the
 * body paints. No "use client": the root layout (a server component) renders THEME_SCRIPT into <head>, and
 * theme-toggle.tsx (client) shares the same names.
 */
export const THEME_KEY = "lv2-theme";
export const THEME_EVENT = "lv2-theme";
export const THEME_ATTR = "data-lv2-theme";

/** Must stay dependency-free; it is stringified into a <script>. */
export const THEME_SCRIPT = `(function(){try{if(localStorage.getItem("${THEME_KEY}")==="dark")document.documentElement.setAttribute("${THEME_ATTR}","dark");}catch(e){}})();`;
