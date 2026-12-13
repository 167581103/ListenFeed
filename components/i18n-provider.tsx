"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { apiBase } from "@/lib/api-base";
import {
  DEFAULT_LOCALE,
  LocalizedError,
  formatLocalizedError,
  isMessageKey,
  normalizeLocale,
  translate,
  type Locale,
  type MessageKey,
  type TranslationParams,
} from "@/lib/i18n";
import { loadSavedLocale, saveLocalLocale } from "@/lib/i18n/store";
import { loadSession, updateSessionUser, type SessionUser } from "@/lib/session-store";

export type ActiveLocaleSource = "account" | "manual" | "default";

type I18nContextValue = {
  locale: Locale;
  persistedLocale: Locale;
  localeSource: ActiveLocaleSource;
  entryLocale: Locale | null;
  t: (key: MessageKey, params?: TranslationParams) => string;
  formatError: (error: unknown, fallbackKey: MessageKey) => string;
  previewLocale: (next: Locale) => void;
  revertLocalePreview: () => void;
  saveLocale: (next: Locale, token?: string | null) => Promise<SessionUser | null>;
  applyAccountLocale: (next: Locale | null | undefined) => void;
};

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocale] = useState<Locale>(DEFAULT_LOCALE);
  const [persistedLocale, setPersistedLocale] = useState<Locale>(DEFAULT_LOCALE);
  const [localeSource, setLocaleSource] = useState<ActiveLocaleSource>("default");
  const [entryLocale, setEntryLocale] = useState<Locale | null>(null);
  const userInteractedRef = useRef(false);

  const commitLocale = useCallback((next: Locale, source: ActiveLocaleSource) => {
    setLocale(next);
    setPersistedLocale(next);
    setLocaleSource(source);
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${apiBase()}/locale`, { cache: "no-store" });
        if (!res.ok || cancelled) return;
        const body = (await res.json()) as { detectedLocale?: unknown };
        const detected = normalizeLocale(body.detectedLocale);
        if (!cancelled) setEntryLocale(detected);
      } catch {
        // The probe is optional. The interface stays on English or a saved choice.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    const initialize = async () => {
      await Promise.resolve();
      if (cancelled || userInteractedRef.current) return;

      const session = loadSession();
      const savedLocal = loadSavedLocale();

      if (session?.user.locale) {
        commitLocale(session.user.locale, "account");
      } else if (savedLocal) {
        commitLocale(savedLocal, "manual");
      }

      if (session) {

        try {
          const res = await fetch(`${apiBase()}/auth/me`, {
            headers: { Authorization: `Bearer ${session.token}` },
            cache: "no-store",
          });
          if (!res.ok || cancelled || userInteractedRef.current) return;
          const body = (await res.json()) as { user?: SessionUser };
          if (!body.user || cancelled || userInteractedRef.current) return;
          updateSessionUser(body.user);
          const remoteLocale = normalizeLocale(body.user.locale);
          if (remoteLocale) {
            saveLocalLocale(remoteLocale);
            commitLocale(remoteLocale, "account");
          }
        } catch {
          // Ignore background sync failures.
        }
      }
    };

    void initialize();

    return () => {
      cancelled = true;
    };
  }, [commitLocale]);

  const previewLocale = useCallback((next: Locale) => {
    userInteractedRef.current = true;
    setLocale(next);
  }, []);

  const revertLocalePreview = useCallback(() => {
    setLocale(persistedLocale);
  }, [persistedLocale]);

  const applyAccountLocale = useCallback(
    (next: Locale | null | undefined) => {
      const normalized = normalizeLocale(next);
      if (!normalized) return;
      userInteractedRef.current = true;
      saveLocalLocale(normalized);
      commitLocale(normalized, "account");
    },
    [commitLocale],
  );

  const saveLocale = useCallback(
    async (next: Locale, token?: string | null): Promise<SessionUser | null> => {
      userInteractedRef.current = true;
      if (!token) {
        saveLocalLocale(next);
        commitLocale(next, "manual");
        return null;
      }

      let res: Response;
      try {
        res = await fetch(`${apiBase()}/auth/preferences`, {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ locale: next }),
        });
      } catch {
        throw new LocalizedError("account.errors.unreachable");
      }

      const payload = (await res.json().catch(() => ({}))) as {
        user?: SessionUser;
        message?: string;
        details?: { messageKey?: unknown };
      };
      if (!res.ok) {
        if (isMessageKey(payload.details?.messageKey)) {
          throw new LocalizedError(payload.details.messageKey);
        }
        throw new Error(payload.message || translate(next, "account.language.saveFailed"));
      }

      if (payload.user) {
        updateSessionUser(payload.user);
      }
      saveLocalLocale(next);
      commitLocale(next, "account");
      return payload.user ?? null;
    },
    [commitLocale],
  );

  const t = useCallback(
    (key: MessageKey, params?: TranslationParams) => translate(locale, key, params),
    [locale],
  );

  const formatError = useCallback(
    (error: unknown, fallbackKey: MessageKey) => formatLocalizedError(locale, error, fallbackKey),
    [locale],
  );

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      persistedLocale,
      localeSource,
      entryLocale,
      t,
      formatError,
      previewLocale,
      revertLocalePreview,
      saveLocale,
      applyAccountLocale,
    }),
    [
      locale,
      persistedLocale,
      localeSource,
      entryLocale,
      t,
      formatError,
      previewLocale,
      revertLocalePreview,
      saveLocale,
      applyAccountLocale,
    ],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error("useI18n must be used within I18nProvider");
  return ctx;
}
