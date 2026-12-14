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
import {
  loadSavedLocale,
  loadSavedTranslationLocale,
  saveLocalLocale,
  saveLocalTranslationLocale,
} from "@/lib/i18n/store";
import { loadSession, updateSessionUser, type SessionUser } from "@/lib/session-store";

export type ActiveLocaleSource = "account" | "manual" | "default";

type I18nContextValue = {
  locale: Locale;
  persistedLocale: Locale;
  translationLocale: Locale;
  translationPreference: Locale | null;
  persistedTranslationPreference: Locale | null;
  localeSource: ActiveLocaleSource;
  entryLocale: Locale | null;
  t: (key: MessageKey, params?: TranslationParams) => string;
  formatError: (error: unknown, fallbackKey: MessageKey) => string;
  previewLocale: (next: Locale) => void;
  previewTranslationPreference: (next: Locale | null) => void;
  revertLocalePreview: () => void;
  saveLocale: (
    next: Locale,
    token?: string | null,
    nextTranslation?: Locale | null,
  ) => Promise<SessionUser | null>;
  applyAccountLocale: (
    next: Locale | null | undefined,
    nextTranslation?: Locale | null | undefined,
  ) => void;
};

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocale] = useState<Locale>(DEFAULT_LOCALE);
  const [persistedLocale, setPersistedLocale] = useState<Locale>(DEFAULT_LOCALE);
  const [translationPreference, setTranslationPreference] = useState<Locale | null>(null);
  const [persistedTranslationPreference, setPersistedTranslationPreference] = useState<Locale | null>(null);
  const [localeSource, setLocaleSource] = useState<ActiveLocaleSource>("default");
  const [entryLocale, setEntryLocale] = useState<Locale | null>(null);
  const userInteractedRef = useRef(false);

  const commitLocale = useCallback((next: Locale, source: ActiveLocaleSource) => {
    setLocale(next);
    setPersistedLocale(next);
    setLocaleSource(source);
  }, []);

  const commitTranslation = useCallback((next: Locale | null) => {
    setTranslationPreference(next);
    setPersistedTranslationPreference(next);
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
      const savedTranslation = loadSavedTranslationLocale();

      if (session?.user.locale) {
        commitLocale(session.user.locale, "account");
      } else if (savedLocal) {
        commitLocale(savedLocal, "manual");
      }

      if (session?.user.translationLocale !== undefined) {
        commitTranslation(normalizeLocale(session.user.translationLocale));
      } else if (savedTranslation) {
        commitTranslation(savedTranslation);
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
          if ("translationLocale" in body.user) {
            const remoteTranslation = normalizeLocale(body.user.translationLocale);
            saveLocalTranslationLocale(remoteTranslation);
            commitTranslation(remoteTranslation);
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
  }, [commitLocale, commitTranslation]);

  const previewLocale = useCallback((next: Locale) => {
    userInteractedRef.current = true;
    setLocale(next);
  }, []);

  const previewTranslationPreference = useCallback((next: Locale | null) => {
    userInteractedRef.current = true;
    setTranslationPreference(next);
  }, []);

  const revertLocalePreview = useCallback(() => {
    setLocale(persistedLocale);
    setTranslationPreference(persistedTranslationPreference);
  }, [persistedLocale, persistedTranslationPreference]);

  const applyAccountLocale = useCallback(
    (next: Locale | null | undefined, nextTranslation?: Locale | null | undefined) => {
      const normalized = normalizeLocale(next);
      if (normalized) {
        userInteractedRef.current = true;
        saveLocalLocale(normalized);
        commitLocale(normalized, "account");
      }
      if (nextTranslation !== undefined) {
        const normalizedTranslation = normalizeLocale(nextTranslation);
        userInteractedRef.current = true;
        saveLocalTranslationLocale(normalizedTranslation);
        commitTranslation(normalizedTranslation);
      }
    },
    [commitLocale, commitTranslation],
  );

  const saveLocale = useCallback(
    async (
      next: Locale,
      token?: string | null,
      nextTranslation: Locale | null = persistedTranslationPreference,
    ): Promise<SessionUser | null> => {
      userInteractedRef.current = true;
      if (!token) {
        saveLocalLocale(next);
        saveLocalTranslationLocale(nextTranslation);
        commitLocale(next, "manual");
        commitTranslation(nextTranslation);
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
          body: JSON.stringify({ locale: next, translationLocale: nextTranslation }),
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
      saveLocalTranslationLocale(nextTranslation);
      commitLocale(next, "account");
      commitTranslation(nextTranslation);
      return payload.user ?? null;
    },
    [commitLocale, commitTranslation, persistedTranslationPreference],
  );

  const t = useCallback(
    (key: MessageKey, params?: TranslationParams) => translate(locale, key, params),
    [locale],
  );

  const formatError = useCallback(
    (error: unknown, fallbackKey: MessageKey) => formatLocalizedError(locale, error, fallbackKey),
    [locale],
  );

  const translationLocale = translationPreference ?? locale;

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      persistedLocale,
      translationLocale,
      translationPreference,
      persistedTranslationPreference,
      localeSource,
      entryLocale,
      t,
      formatError,
      previewLocale,
      previewTranslationPreference,
      revertLocalePreview,
      saveLocale,
      applyAccountLocale,
    }),
    [
      locale,
      persistedLocale,
      translationLocale,
      translationPreference,
      persistedTranslationPreference,
      localeSource,
      entryLocale,
      t,
      formatError,
      previewLocale,
      previewTranslationPreference,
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
