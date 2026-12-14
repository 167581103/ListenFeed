import { normalizeLocale, type Locale } from "./i18n/locale";

export type SessionUser = {
  id: string;
  email: string;
  displayName: string;
  role: "owner" | "member";
  locale?: Locale | null;
  translationLocale?: Locale | null;
};

const TOKEN_KEY = "listenfeed.session";
const USER_KEY = "listenfeed.user";

export function loadSession(): { token: string; user: SessionUser } | null {
  try {
    const token = localStorage.getItem(TOKEN_KEY);
    const raw = localStorage.getItem(USER_KEY);
    if (!token || !raw) return null;
    const user = JSON.parse(raw) as SessionUser;
    if (!user?.id || !user.email) return null;
    return {
      token,
      user: {
        ...user,
        locale: normalizeLocale(user.locale),
        translationLocale: normalizeLocale(user.translationLocale),
      },
    };
  } catch {
    return null;
  }
}

export function saveSession(token: string, user: SessionUser): void {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(
    USER_KEY,
    JSON.stringify({
      ...user,
      locale: normalizeLocale(user.locale),
      translationLocale: normalizeLocale(user.translationLocale),
    }),
  );
}

export function updateSessionUser(user: SessionUser): void {
  const existing = loadSession();
  if (!existing) return;
  saveSession(existing.token, user);
}

export function clearSession(): void {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}
