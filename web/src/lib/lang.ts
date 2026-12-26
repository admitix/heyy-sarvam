/**
 * The languages a learner can pick (the API's list). Lessons, the tutor's voice and Hey Coach follow the choice.
 * `mix` names the code-mixed style the lessons use: everyday words in the language, technical words in English.
 */
export const LANGUAGES = [
  { code: "en-IN", name: "English", native: "English", mix: "English" },
  { code: "hi-IN", name: "Hindi", native: "हिन्दी", mix: "Hinglish" },
  { code: "bn-IN", name: "Bengali", native: "বাংলা", mix: "Benglish" },
  { code: "ta-IN", name: "Tamil", native: "தமிழ்", mix: "Tanglish" },
  { code: "te-IN", name: "Telugu", native: "తెలుగు", mix: "Telugu + English" },
  { code: "kn-IN", name: "Kannada", native: "ಕನ್ನಡ", mix: "Kanglish" },
  { code: "ml-IN", name: "Malayalam", native: "മലയാളം", mix: "Manglish" },
  { code: "mr-IN", name: "Marathi", native: "मराठी", mix: "Marathi + English" },
  { code: "gu-IN", name: "Gujarati", native: "ગુજરાતી", mix: "Gujarati + English" },
  { code: "pa-IN", name: "Punjabi", native: "ਪੰਜਾਬੀ", mix: "Punjabi + English" },
  { code: "od-IN", name: "Odia", native: "ଓଡ଼ିଆ", mix: "Odia + English" },
] as const;
export type Lang = (typeof LANGUAGES)[number]["code"];
export const DEFAULT_LANG: Lang = "en-IN";
/** Not HttpOnly: the picker writes it and the server reads it to render the page in that language. */
export const LANG_COOKIE = "heyy_lang";
export const isLang = (v: unknown): v is Lang => typeof v === "string" && LANGUAGES.some((l) => l.code === v);
export const langOf = (v: unknown): Lang => (isLang(v) ? v : DEFAULT_LANG);
/** The HTML lang attribute for a code ("od-IN" is "or" in BCP 47). */
export const htmlLang = (l: Lang) => (l === "od-IN" ? "or-IN" : l);
