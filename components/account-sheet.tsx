"use client";

import { useEffect, useState } from "react";
import { apiBase } from "@/lib/api-base";
import type { FeedPool } from "@/lib/feed-source";
import {
  LOCALE_LABELS,
  LocalizedError,
  SUPPORTED_LOCALES,
  isMessageKey,
  type Locale,
} from "@/lib/i18n";
import { clearSession, loadSession, saveSession, type SessionUser } from "@/lib/session-store";
import { useI18n } from "./i18n-provider";

type TokenRow = {
  id: string;
  name: string;
  scopes: string[];
  createdAt: string;
};

export function AccountSheet({
  open,
  pool,
  onClose,
  onSelectPool,
}: {
  open: boolean;
  pool: FeedPool;
  onClose: () => void;
  onSelectPool: (pool: FeedPool) => void;
}) {
  const {
    locale,
    persistedLocale,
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
  } = useI18n();

  const [user, setUser] = useState<SessionUser | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [tokens, setTokens] = useState<TokenRow[]>([]);
  const [tokenName, setTokenName] = useState(() => t("account.defaultTokenName"));
  const [tokenNameEdited, setTokenNameEdited] = useState(false);
  const [publicWrite, setPublicWrite] = useState(false);
  const [freshToken, setFreshToken] = useState<string | null>(null);

  const [draftLocale, setDraftLocale] = useState<Locale>(persistedLocale);
  const [draftTranslationLocale, setDraftTranslationLocale] = useState<Locale | null>(
    persistedTranslationPreference,
  );
  const [localeBusy, setLocaleBusy] = useState(false);
  const [localeSaved, setLocaleSaved] = useState(false);
  const [localeError, setLocaleError] = useState<unknown>(null);

  const [seenOpen, setSeenOpen] = useState(open);
  if (open !== seenOpen) {
    setSeenOpen(open);
    if (open) {
      const session = loadSession();
      setUser(session?.user ?? null);
      setToken(session?.token ?? null);
      setError(null);
      setDraftLocale(persistedLocale);
      setDraftTranslationLocale(persistedTranslationPreference);
      setLocaleSaved(false);
      setLocaleError(null);
      if (!tokenNameEdited) {
        setTokenName(t("account.defaultTokenName"));
      }
    }
  }

  useEffect(() => {
    if (!open && (locale !== persistedLocale || translationPreference !== persistedTranslationPreference)) {
      revertLocalePreview();
    }
  }, [
    open,
    locale,
    persistedLocale,
    translationPreference,
    persistedTranslationPreference,
    revertLocalePreview,
  ]);

  useEffect(() => {
    if (!open || !token || !apiBase()) return;
    let cancel = false;
    (async () => {
      const res = await fetch(`${apiBase()}/auth/tokens`, { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok || cancel) return;
      const body = (await res.json()) as { tokens?: TokenRow[] };
      if (!cancel) setTokens(body.tokens ?? []);
    })();
    return () => {
      cancel = true;
    };
  }, [open, token, freshToken]);

  const handleClose = () => {
    revertLocalePreview();
    setDraftLocale(persistedLocale);
    setDraftTranslationLocale(persistedTranslationPreference);
    setLocaleError(null);
    onClose();
  };

  const handleSelectLocale = (next: Locale) => {
    setDraftLocale(next);
    setLocaleSaved(false);
    setLocaleError(null);
    previewLocale(next);
    if (!tokenNameEdited) {
      setTokenName(t("account.defaultTokenName"));
    }
  };

  const handleSelectTranslationLocale = (next: Locale | null) => {
    setDraftTranslationLocale(next);
    setLocaleSaved(false);
    setLocaleError(null);
    previewTranslationPreference(next);
  };

  const handleSaveLocale = async () => {
    setLocaleBusy(true);
    setLocaleError(null);
    setLocaleSaved(false);
    try {
      const updatedUser = await saveLocale(draftLocale, token, draftTranslationLocale);
      if (updatedUser) setUser(updatedUser);
      setLocaleSaved(true);
    } catch (err) {
      setLocaleError(err);
    } finally {
      setLocaleBusy(false);
    }
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const path = mode === "register" ? "/auth/register" : "/auth/login";
      const body = await postJson<{ token: string; user: SessionUser }>(path, {
        email,
        password,
        ...(mode === "register" ? { displayName, locale, translationLocale: translationPreference } : {}),
      });
      if (!body.token || !body.user) throw new LocalizedError("account.errors.noSession");
      saveSession(body.token, body.user);
      setUser(body.user);
      setToken(body.token);
      setPassword("");
      if (body.user.locale || body.user.translationLocale !== undefined) {
        applyAccountLocale(body.user.locale, body.user.translationLocale);
        if (body.user.locale) setDraftLocale(body.user.locale);
        setDraftTranslationLocale(body.user.translationLocale ?? null);
      }
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const signOut = async () => {
    if (token) await postJson("/auth/logout", {}, token).catch(() => undefined);
    clearSession();
    setUser(null);
    setToken(null);
    setTokens([]);
    setFreshToken(null);
    if (pool.visibility === "private") onSelectPool({ visibility: "public", slug: "all" });
  };

  const mintToken = async () => {
    if (!token) return;
    setBusy(true);
    setError(null);
    try {
      const scopes = ["private:read", "private:write"];
      if (publicWrite) scopes.push("public:write", "public:publish");
      const nameToUse = tokenNameEdited ? tokenName : t("account.defaultTokenName");
      const body = await postJson<{ token: string }>("/auth/tokens", { name: nameToUse, scopes }, token);
      if (!body.token) throw new LocalizedError("account.errors.noToken");
      setFreshToken(body.token);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (id: string) => {
    if (!token) return;
    await fetch(`${apiBase()}/auth/tokens/${id}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
    setTokens((current) => current.filter((item) => item.id !== id));
  };

  const languageHint = user
    ? t("account.language.hintAccount")
    : localeSource === "manual"
      ? t("account.language.hintSaved")
      : entryLocale && entryLocale !== "en"
        ? t("account.language.hintEntry", { language: LOCALE_LABELS[entryLocale] })
        : t("account.language.hintDefault");

  const localeDirty =
    draftLocale !== persistedLocale || draftTranslationLocale !== persistedTranslationPreference;

  return (
    <div className={`account-layer${open ? " open" : ""}`} aria-hidden={!open}>
      <button type="button" className="account-scrim" aria-label={t("account.closeLabel")} onClick={handleClose} />
      <aside className="account-sheet" aria-label={t("account.sheetLabel")} onPointerDown={(event) => event.stopPropagation()}>
        <header className="account-head">
          <h2>{t("account.title")}</h2>
          <button type="button" className="account-close" onClick={handleClose}>
            {t("account.close")}
          </button>
        </header>

        <section className="language-block">
          <p className="account-name">{t("account.language.title")}</p>
          <p className="account-hint">{languageHint}</p>
          <p className="language-sublabel">{t("account.language.interfaceTitle")}</p>
          <div className="language-options" role="group" aria-label={t("account.language.groupLabel")}>
            {SUPPORTED_LOCALES.map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={draftLocale === option}
                onClick={() => handleSelectLocale(option)}
              >
                {LOCALE_LABELS[option]}
              </button>
            ))}
          </div>
          <p className="language-sublabel">{t("account.language.translationTitle")}</p>
          <div className="language-options" role="group" aria-label={t("account.language.translationGroupLabel")}>
            <button
              type="button"
              aria-pressed={draftTranslationLocale === null}
              onClick={() => handleSelectTranslationLocale(null)}
            >
              {t("account.language.followInterface")}
            </button>
            {SUPPORTED_LOCALES.map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={draftTranslationLocale === option}
                onClick={() => handleSelectTranslationLocale(option)}
              >
                {LOCALE_LABELS[option]}
              </button>
            ))}
          </div>
          <div className="language-save-row">
            <button
              type="button"
              className="text-button language-save-button"
              disabled={localeBusy || (!localeDirty && localeSaved)}
              onClick={() => void handleSaveLocale()}
            >
              {localeBusy ? t("account.language.saving") : t("account.language.save")}
            </button>
            {localeSaved && <span className="account-hint">{t("account.language.saved")}</span>}
          </div>
          {localeError !== null && (
            <p className="form-error">{formatError(localeError, "account.language.saveFailed")}</p>
          )}
        </section>

        {user ? (
          <section>
            <p className="account-name">{user.displayName}</p>
            <p className="account-hint">{user.email}</p>
            <p className="account-hint">{t("account.privateHint")}</p>
            <button type="button" className="text-button" onClick={() => void signOut()}>
              {t("account.signOut")}
            </button>
          </section>
        ) : (
          <section>
            <p className="account-name">{t("account.signedOut")}</p>
            <p className="account-hint">{t("account.guestHint")}</p>
            <form
              className="account-form"
              onSubmit={(event) => {
                event.preventDefault();
                void submit();
              }}
            >
              {mode === "register" && (
                <input
                  aria-label={t("account.displayName")}
                  value={displayName}
                  onChange={(event) => setDisplayName(event.target.value)}
                  placeholder={t("account.displayName")}
                  autoComplete="name"
                />
              )}
              <input
                aria-label={t("account.email")}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder={t("account.email")}
                autoComplete="email"
                inputMode="email"
              />
              <input
                aria-label={t("account.password")}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder={t("account.password")}
                type="password"
                autoComplete={mode === "register" ? "new-password" : "current-password"}
              />
              {error !== null && <p className="form-error">{formatError(error, "account.errors.loginFailed")}</p>}
              <div className="account-actions">
                <button type="submit" disabled={busy}>
                  {mode === "register" ? t("account.register") : t("account.login")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode(mode === "register" ? "login" : "register");
                    setError(null);
                  }}
                >
                  {mode === "register" ? t("account.switchToLogin") : t("account.switchToRegister")}
                </button>
              </div>
            </form>
          </section>
        )}

        {user && (
          <section className="token-block">
            <p className="account-name">{t("account.mcpTokenTitle")}</p>
            <p className="account-hint">{t("account.mcpTokenHint")}</p>
            <form
              className="account-form"
              onSubmit={(event) => {
                event.preventDefault();
                void mintToken();
              }}
            >
              <input
                aria-label={t("account.tokenNamePlaceholder")}
                value={tokenNameEdited ? tokenName : t("account.defaultTokenName")}
                onChange={(event) => {
                  setTokenNameEdited(true);
                  setTokenName(event.target.value);
                }}
                placeholder={t("account.tokenNamePlaceholder")}
              />
              {user.role === "owner" && (
                <label className="account-check">
                  <input type="checkbox" checked={publicWrite} onChange={(event) => setPublicWrite(event.target.checked)} />
                  {t("account.allowPublicWrite")}
                </label>
              )}
              <button type="submit" disabled={busy}>
                {t("account.mintToken")}
              </button>
            </form>
            {freshToken && <p className="token-once">{freshToken}</p>}
            <ul className="account-list">
              {tokens.map((item) => (
                <li key={item.id}>
                  <span>{item.name}</span>
                  <button type="button" onClick={() => void revoke(item.id)}>
                    {t("account.revokeToken")}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {error !== null && user && <p className="form-error">{formatError(error, "account.errors.mintFailed")}</p>}
      </aside>
    </div>
  );
}

async function postJson<T>(path: string, body: unknown, token?: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${apiBase()}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });
  } catch {
    throw new LocalizedError("account.errors.unreachable");
  }
  const payload = (await res.json().catch(() => ({}))) as {
    message?: string;
    details?: { messageKey?: unknown };
  };
  if (!res.ok) {
    if (isMessageKey(payload.details?.messageKey)) {
      throw new LocalizedError(payload.details.messageKey);
    }
    throw payload.message ? new Error(payload.message) : new LocalizedError("account.errors.requestFailed");
  }
  return payload as T;
}
