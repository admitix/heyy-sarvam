/** The languages a learner can pick (the API's list). Lessons, the tutor's voice and Hey Coach follow the choice. */
export const LANGUAGES = [
  { code: "en-IN", name: "English", native: "English" },
  { code: "hi-IN", name: "Hindi", native: "हिन्दी" },
  { code: "bn-IN", name: "Bengali", native: "বাংলা" },
  { code: "ta-IN", name: "Tamil", native: "தமிழ்" },
  { code: "te-IN", name: "Telugu", native: "తెలుగు" },
  { code: "kn-IN", name: "Kannada", native: "ಕನ್ನಡ" },
  { code: "ml-IN", name: "Malayalam", native: "മലയാളം" },
  { code: "mr-IN", name: "Marathi", native: "मराठी" },
  { code: "gu-IN", name: "Gujarati", native: "ગુજરાતી" },
  { code: "pa-IN", name: "Punjabi", native: "ਪੰਜਾਬੀ" },
  { code: "od-IN", name: "Odia", native: "ଓଡ଼ିଆ" },
] as const;
export type Lang = (typeof LANGUAGES)[number]["code"];
export const DEFAULT_LANG: Lang = "en-IN";
/** Not HttpOnly: the picker writes it and the server reads it to render the page in that language. */
export const LANG_COOKIE = "heyy_lang";
export const isLang = (v: unknown): v is Lang => typeof v === "string" && LANGUAGES.some((l) => l.code === v);
export const langOf = (v: unknown): Lang => (isLang(v) ? v : DEFAULT_LANG);
/** The HTML lang attribute for a code ("od-IN" is "or" in BCP 47). */
export const htmlLang = (l: Lang) => (l === "od-IN" ? "or-IN" : l);
