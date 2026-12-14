import { normalizeLocale, type Locale } from "./locale";

const MANUAL_LOCALE_KEY = "listenfeed.locale";
const TRANSLATION_LOCALE_KEY = "listenfeed.translationLocale";

export function loadSavedLocale(): Locale | null {
  try {
    return normalizeLocale(localStorage.getItem(MANUAL_LOCALE_KEY));
  } catch {
    return null;
  }
}

export function saveLocalLocale(locale: Locale): void {
  try {
    localStorage.setItem(MANUAL_LOCALE_KEY, locale);
  } catch {
    // Ignore storage errors in restricted browsing modes.
  }
}

export function clearLocalLocale(): void {
  try {
    localStorage.removeItem(MANUAL_LOCALE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

export function loadSavedTranslationLocale(): Locale | null {
  try {
    return normalizeLocale(localStorage.getItem(TRANSLATION_LOCALE_KEY));
  } catch {
    return null;
  }
}

export function saveLocalTranslationLocale(locale: Locale | null): void {
  try {
    if (locale === null) {
      localStorage.removeItem(TRANSLATION_LOCALE_KEY);
    } else {
      localStorage.setItem(TRANSLATION_LOCALE_KEY, locale);
    }
  } catch {
    // Ignore storage errors in restricted browsing modes.
  }
}
