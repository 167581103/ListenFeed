import { normalizeLocale, type Locale } from "./locale";

const MANUAL_LOCALE_KEY = "listenfeed.locale";
const GUEST_IP_LOCALE_KEY = "listenfeed.guestLocale";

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

export function loadGuestIpLocale(): Locale | null {
  try {
    return normalizeLocale(sessionStorage.getItem(GUEST_IP_LOCALE_KEY));
  } catch {
    return null;
  }
}

export function saveGuestIpLocale(locale: Locale): void {
  try {
    sessionStorage.setItem(GUEST_IP_LOCALE_KEY, locale);
  } catch {
    // Ignore storage errors.
  }
}
