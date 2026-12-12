"use client";

import { useEffect, useState } from "react";
import { apiBase } from "@/lib/api-base";
import { feedAssetUrl, type FeedPool } from "@/lib/feed-source";
import type { PoolIndexFile } from "@/lib/pool-snapshot";
import { clearSession, loadSession, saveSession, type SessionUser } from "@/lib/session-store";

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
  const [user, setUser] = useState<SessionUser | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<FeedPool["visibility"]>(pool.visibility);
  const [index, setIndex] = useState<PoolIndexFile | null>(null);
  const [tokens, setTokens] = useState<TokenRow[]>([]);
  const [tokenName, setTokenName] = useState("外部 Agent");
  const [publicWrite, setPublicWrite] = useState(false);
  const [freshToken, setFreshToken] = useState<string | null>(null);
  const [seenOpen, setSeenOpen] = useState(open);
  if (open !== seenOpen) {
    setSeenOpen(open);
    if (open) {
      const session = loadSession();
      setUser(session?.user ?? null);
      setToken(session?.token ?? null);
      setTab(pool.visibility);
      setError(null);
    }
  }

  useEffect(() => {
    if (!open) return;
    let cancel = false;
    (async () => {
      try {
        const next = tab === "public" ? await loadPublicIndex() : await loadPrivateIndex(token);
        if (!cancel) setIndex(next);
      } catch {
        if (!cancel) setIndex(null);
      }
    })();
    return () => {
      cancel = true;
    };
  }, [open, tab, token]);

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

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const path = mode === "register" ? "/auth/register" : "/auth/login";
      const body = await postJson<{ token: string; user: SessionUser }>(path, {
        email,
        password,
        ...(mode === "register" ? { displayName } : {}),
      });
      if (!body.token || !body.user) throw new Error("账号服务没有返回登录态");
      saveSession(body.token, body.user);
      setUser(body.user);
      setToken(body.token);
      setPassword("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "登录失败");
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
      const body = await postJson<{ token: string }>("/auth/tokens", { name: tokenName, scopes }, token);
      if (!body.token) throw new Error("没有返回 Token");
      setFreshToken(body.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : "没能生成 Token");
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (id: string) => {
    if (!token) return;
    await fetch(`${apiBase()}/auth/tokens/${id}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
    setTokens((current) => current.filter((item) => item.id !== id));
  };

  const configured = apiBase() !== "";

  return (
    <div className={`account-layer${open ? " open" : ""}`} aria-hidden={!open}>
      <button type="button" className="account-scrim" aria-label="关闭账号与设置" onClick={onClose} />
      <aside className="account-sheet" aria-label="账号与设置" onPointerDown={(event) => event.stopPropagation()}>
        <header className="account-head">
          <h2>账号与设置</h2>
          <button type="button" className="account-close" onClick={onClose}>
            关闭
          </button>
        </header>

        {user ? (
          <section>
            <p className="account-name">{user.displayName}</p>
            <p className="account-hint">{user.email}</p>
            <p className="account-hint">私人音频和卡片只属于这个账号。别人注册后也看不到这里的内容。</p>
            <button type="button" className="text-button" onClick={() => void signOut()}>
              退出
            </button>
          </section>
        ) : (
          <section>
            <p className="account-name">未登录</p>
            <p className="account-hint">
              {configured
                ? "注册一个账号后，私人池会跟这个人走。现在只有你在用，以后每个账号仍然互相隔离。"
                : "账号服务还没有配置，公共池仍然可以直接听。"}
            </p>
            {configured && (
              <form
                className="account-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  void submit();
                }}
              >
                {mode === "register" && (
                  <input aria-label="名字" value={displayName} onChange={(event) => setDisplayName(event.target.value)} placeholder="名字" autoComplete="name" />
                )}
                <input aria-label="邮箱" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="邮箱" autoComplete="email" inputMode="email" />
                <input
                  aria-label="密码"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="密码"
                  type="password"
                  autoComplete={mode === "register" ? "new-password" : "current-password"}
                />
                {error && <p className="form-error">{error}</p>}
                <div className="account-actions">
                  <button type="submit" disabled={busy}>
                    {mode === "register" ? "注册" : "登录"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMode(mode === "register" ? "login" : "register");
                      setError(null);
                    }}
                  >
                    {mode === "register" ? "已有账号" : "注册新账号"}
                  </button>
                </div>
              </form>
            )}
          </section>
        )}

        <div className="pool-tabs" role="tablist" aria-label="快照池">
          <button type="button" role="tab" aria-selected={tab === "public"} onClick={() => setTab("public")}>
            公共
          </button>
          <button type="button" role="tab" aria-selected={tab === "private"} onClick={() => setTab("private")}>
            我的
          </button>
        </div>
        {tab === "private" && !user ? (
          <p className="account-hint">登录后可以切换到你自己的 tag。</p>
        ) : (
          <ul className="pool-list">
            <li>
              <button type="button" aria-current={pool.visibility === tab && pool.slug === "all" ? "true" : undefined} onClick={() => onSelectPool({ visibility: tab, slug: "all" })}>
                <span>全部</span>
                <span>{index?.all.count ?? ""}</span>
              </button>
            </li>
            {(index?.tags ?? []).map((tag) => (
              <li key={tag.slug}>
                <button
                  type="button"
                  aria-current={pool.visibility === tab && pool.slug === tag.slug ? "true" : undefined}
                  onClick={() => onSelectPool({ visibility: tab, slug: tag.slug })}
                >
                  <span>{tag.label}</span>
                  <span>{tag.count}</span>
                </button>
              </li>
            ))}
          </ul>
        )}

        {user && configured && (
          <section className="token-block">
            <p className="account-name">MCP Token</p>
            <p className="account-hint">明文只显示一次。外部 Agent 用它申请音频上传地址，再写入卡片 JSON。</p>
            <form
              className="account-form"
              onSubmit={(event) => {
                event.preventDefault();
                void mintToken();
              }}
            >
              <input aria-label="Token 名称" value={tokenName} onChange={(event) => setTokenName(event.target.value)} placeholder="Token 名称" />
              {user.role === "owner" && (
                <label className="account-check">
                  <input type="checkbox" checked={publicWrite} onChange={(event) => setPublicWrite(event.target.checked)} />
                  允许写入并发布公共池
                </label>
              )}
              <button type="submit" disabled={busy}>
                生成 Token
              </button>
            </form>
            {freshToken && <p className="token-once">{freshToken}</p>}
            <ul className="account-list">
              {tokens.map((item) => (
                <li key={item.id}>
                  <span>{item.name}</span>
                  <button type="button" onClick={() => void revoke(item.id)}>
                    吊销
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {error && user && <p className="form-error">{error}</p>}
      </aside>
    </div>
  );
}

async function loadPublicIndex(): Promise<PoolIndexFile | null> {
  const res = await fetch(feedAssetUrl("feed/public/index.json"), { cache: "no-store" });
  if (!res.ok) return null;
  return (await res.json()) as PoolIndexFile;
}

async function loadPrivateIndex(token: string | null): Promise<PoolIndexFile | null> {
  if (!token || !apiBase()) return null;
  const res = await fetch(`${apiBase()}/private/feed/index.json`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  if (!res.ok) return null;
  return (await res.json()) as PoolIndexFile;
}

async function postJson<T>(path: string, body: unknown, token?: string): Promise<T> {
  const base = apiBase();
  if (!base) throw new Error("账号服务还没有配置");
  const res = await fetch(`${base}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const payload = (await res.json().catch(() => ({}))) as { message?: string };
  if (!res.ok) throw new Error(payload.message || "请求失败");
  return payload as T;
}
