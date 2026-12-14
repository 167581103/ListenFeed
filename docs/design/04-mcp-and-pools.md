# 04 · MCP 接入协议与公共/私人快照池规范

本规范定义快照池：公共池与私人池，以及按 tag 隔离的静态快照。前端在某个池下只刷该池的内容。

MCP 协议见 [docs/mcp.md](../mcp.md)。

---

## 1. 架构与部署拓扑

前端继续保持 Next.js 纯静态导出（`output: "export"`，部署在 Vercel CDN）。在线写入（MCP）和私有内容鉴权交给一个轻量边缘服务（推荐 **Cloudflare Worker**，代码放在本仓库 `worker/` 目录，与 R2 同账号部署）。

```text
外部 Agent / 定时任务                    浏览器（Vercel 纯静态前端）
   │                                       │               │
   │ MCP Streamable HTTP                   │ 公共池直连     │ 私人池（带登录态/Token）
   │ Authorization: Bearer <mcp_token>     ▼               ▼
   │                             ┌────────────────┐  ┌──────────────────────────┐
   └────────────────────────────►│ 公共 R2 (CDN)  │  │ Cloudflare Worker        │
                                 │  • /audio/*    │  │  • POST /mcp             │
                                 │  • /templates/*│  │  • GET  /private/feed/*  │
                                 │  • /feed/public│  │  • GET  /private/audio/* │
                                 └───────▲────────┘  │  • Auth / Token 管理     │
                                         │           └──────┬───────────┬───────┘
                                         │                  │           │
                                         │   投影发布        ▼           ▼
                                         │           ┌────────────┐ ┌───────────┐
                                         └───────────│ Neon PG    │ │ 私有 R2   │
                                                     │ (权威写库) │ │ (不公开)  │
                                                     └────────────┘ └───────────┘
```

### 为什么推荐独立 Cloudflare Worker 而不是把 Next.js 改成动态服务
- **零改造现有静态站**：Vercel 侧继续纯静态托管，不消耗 Vercel Function 额度，也不受静态导出限制。
- **离 R2 最近且无出口流量费**：Worker 通过 Binding 直接读写公共桶和私有桶，私有音频支持 `Range` 断点续播，无需额外公网中转。
- **部署边界清晰**：前端 UI 迭代与 MCP/鉴权后端解耦，各自独立发版。

---

## 2. 快照池与 Tag 模型

### 2.1 两级隔离：`visibility` × `pool(tag)`

每条卡片归属一个可见域（`visibility`），并可关联一个或多个 `tag`（分区）：

| 可见域 | 归属 | 读权限 | 写权限 | 发布策略 |
| --- | --- | --- | --- | --- |
| `public` | 公共内容池（`owner_id = NULL`） | 所有人，公共 R2 直出 | 具备 `public:write` scope 的 Token | 默认进入 `reviewing`；具备 `public:publish` scope 才可直接 `published` |
| `private` | 指定用户（`owner_id = user.id`） | 仅该用户，经 Worker 鉴权读取 | 该用户签发的 `private:write` Token | 支持 `autoPublish: true`（默认开启），上传完即刻写入该用户快照 |

- **严格刷池隔离**：前端切换到某个 `(visibility, tag)` 后，只拉取该池对应的 `latest.json` 和 `page-NNNNN.json`，不会混入其他池或其他 tag 的卡片。
- **公共只推公共**：未登录或处于公共池时，前端只请求公共 R2 下的 `feed/public/...`。
- **私人多分区**：用户可在私人池下创建任意数量的分区 / tag（如 `daily-news`、`podcast-clips`、`work-notes`、`n5-shadowing`），不同来源（手动上传、Agent 生成、RSS/定时任务订阅）分别写入对应 tag。

### 2.2 R2 路径约定

#### 公共桶（`R2_BUCKET_MEDIA`，公网 CDN 可读）
```text
/audio/<sha256_16>/speech.mp3
/audio/<sha256_16>/speech.webm              # 可选
/templates/<template_id>/<version>.json     # 模板布局 JSON

/feed/public/index.json                     # 公共池目录（全部公共 + 各公共 tag 计数）
/feed/public/all/latest.json                # 公共池全量指针（max-age=30）
/feed/public/all/page-00000.json            # 公共池全量分页（满页 immutable）
/feed/public/tags/<tag_slug>/latest.json    # 某公共 tag 指针
/feed/public/tags/<tag_slug>/page-00000.json

# 兼容期保留（旧前端仍读这个地址，后续下线）
/feed/latest.json
/feed/page-00000.json
```

#### 私有桶（`R2_BUCKET_PRIVATE`，禁止公网直接访问，仅通过 Worker 鉴权读取）
```text
/users/<user_id>/audio/<sha256_16>/speech.mp3
/users/<user_id>/audio/<sha256_16>/speech.webm

/users/<user_id>/feed/index.json
/users/<user_id>/feed/all/latest.json
/users/<user_id>/feed/all/page-00000.json
/users/<user_id>/feed/tags/<tag_slug>/latest.json
/users/<user_id>/feed/tags/<tag_slug>/page-00000.json
```

### 2.3 池目录文件 `index.json` 契约

```json
{
  "visibility": "private",
  "generatedAt": "2026-12-11T03:00:00.000Z",
  "all": {
    "count": 24,
    "latestPage": 1,
    "maxSeq": 42,
    "prefix": "all"
  },
  "tags": [
    {
      "slug": "daily-jp-news",
      "label": "每日日语新闻",
      "description": "定时任务每天抓取并生成的慢速新闻",
      "count": 12,
      "latestPage": 0,
      "maxSeq": 42,
      "prefix": "tags/daily-jp-news"
    }
  ]
}
```

### 2.4 快照卡片 JSON 契约（v2，向后兼容 v1）

分页文件 `page-NNNNN.json` 里的每条 item 在保留现有字段的基础上，直接携带模板信息和卡片数据，避免前端再猜模板：

```json
{
  "id": "jp-news-daily-2026-10-19",
  "seq": 15,
  "version": 1,
  "visibility": "private",
  "tags": ["daily-jp-news", "n5"],
  "templateId": "composite",
  "templateVersion": 1,
  "data": {
    "title": "10月19日新闻",
    "presentation": {
      "kind": "article",
      "blocks": [
        {
          "speaker": "アナウンサー",
          "text": "今日のニュースです。",
          "translation": "今天的新闻。",
          "terms": []
        }
      ],
      "notes": "可选学习笔记"
    },
    "tasks": []
  },
  "durationMs": 50000,
  "audio": {
    "mp3": "/audio/e9fefdb17b8e9c94/speech.mp3",
    "webm": "/audio/e9fefdb17b8e9c94/speech.webm"
  },
  "transcript": [
    {
      "speaker": "アナウンサー",
      "line": "今日のニュースです。",
      "translation": "今天的新闻。",
      "terms": [],
      "startMs": 0,
      "endMs": 1160
    }
  ],
  "source": {
    "kind": "agent",
    "agent": "openclaw-news-bot"
  },
  "features": {
    "language": "ja",
    "level": "A1",
    "proficiency": "N5"
  }
}
```

兼容规则：
- 若快照条目已有 `templateId` + `data`，前端直接使用，不再通过 `toCardInstance` 投影；
- 若为旧快照（无 `templateId`），仍由 `toCardInstance` 自动映射到 `choice@1` 或无任务的 `composite@1`；
- `audio.webm` 改为可选，只有 `audio.mp3` 也能正常播放（降低外部 Agent 上传门槛）。

---

## 3. Neon Postgres 数据表扩展（Migration `004_mcp_and_pools.sql`）

在现有 `001`–`003` 迁移之上增量扩展，不破坏旧表：

```sql
-- 1. 用户（首版支持轻量登录与个人空间归属）
CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text UNIQUE,
  display_name text NOT NULL,
  -- Nullable so a later OAuth or passkey login does not need a password.
  password_hash text,
  -- The first registered account is owner and may mint public-pool tokens.
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'member')),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Browser sessions. The static site and the Worker are different sites, so the
-- browser keeps a bearer token instead of a third-party cookie. Only the hash
-- is stored. Private audio uses a short-lived signed URL, not this token.
CREATE TABLE IF NOT EXISTS sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 2. MCP / API 访问令牌（只存 sha256 哈希，永不落明文）
CREATE TABLE IF NOT EXISTS api_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  scopes text[] NOT NULL DEFAULT ARRAY['private:read', 'private:write'],
  last_used_at timestamptz,
  expires_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 3. 池与 Tag 分区（公共池 owner_id IS NULL，私人池 owner_id = user.id）
CREATE TABLE IF NOT EXISTS pools (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  visibility text NOT NULL CHECK (visibility IN ('public', 'private')),
  owner_id uuid REFERENCES users(id) ON DELETE CASCADE,
  slug text NOT NULL CHECK (slug ~ '^[a-z0-9][a-z0-9-]{0,47}$'),
  label text NOT NULL,
  description text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((visibility = 'public' AND owner_id IS NULL) OR (visibility = 'private' AND owner_id IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS pools_public_slug_key
  ON pools (slug) WHERE visibility = 'public';
CREATE UNIQUE INDEX IF NOT EXISTS pools_private_owner_slug_key
  ON pools (owner_id, slug) WHERE visibility = 'private';

-- 4. feed_items 扩展：归属、模板驱动卡片数据、来源元信息
ALTER TABLE feed_items
  ADD COLUMN IF NOT EXISTS visibility text NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'private')),
  ADD COLUMN IF NOT EXISTS owner_id uuid REFERENCES users(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS template_id text,
  ADD COLUMN IF NOT EXISTS template_version integer,
  ADD COLUMN IF NOT EXISTS card_data jsonb,
  ADD COLUMN IF NOT EXISTS source_kind text DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS source_meta jsonb;

-- 5. 卡片与池/tag 的多对多关联
CREATE TABLE IF NOT EXISTS feed_item_pools (
  feed_item_id uuid NOT NULL REFERENCES feed_items(id) ON DELETE CASCADE,
  pool_id uuid NOT NULL REFERENCES pools(id) ON DELETE CASCADE,
  PRIMARY KEY (feed_item_id, pool_id)
);
CREATE INDEX IF NOT EXISTS feed_item_pools_pool_idx ON feed_item_pools (pool_id);

-- 6. audio_assets 扩展：支持私有桶归属与未完成上传占位
ALTER TABLE audio_assets
  ADD COLUMN IF NOT EXISTS visibility text NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'private')),
  ADD COLUMN IF NOT EXISTS owner_id uuid REFERENCES users(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS upload_status text NOT NULL DEFAULT 'ready' CHECK (upload_status IN ('pending', 'ready'));

-- 7. publish_snapshots 扩展：记录本次发布的是哪个池/tag
ALTER TABLE publish_snapshots
  ADD COLUMN IF NOT EXISTS visibility text NOT NULL DEFAULT 'public',
  ADD COLUMN IF NOT EXISTS owner_id uuid REFERENCES users(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS pool_slug text;
```

---

## 4. 前端池切换与私人池播放

- **入口**：主页面顶部是「公共 / 我的」和各池。左滑账号页签发、吊销令牌。明文只展示一次。
- **已读去重**：`localStorage` 的已读记录键名按池隔离（或继续按全局 `cardId` 记，跨 tag 不重复刷同一条，按产品偏好二选一，默认按 `cardId` 全局去重，单池刷完后按最久未刷循环）。
- **私有音频播放**：私有音频 URL 指向 Worker 的 `/private/audio/<hash>/speech.mp3`，支持浏览器带 Cookie 或短期签名 query 参数播放，并正确响应 `Range` 请求以保证精听模式 `currentTime` 精准跳转。

---

## 5. 最初生产版本落地边界

### 代码侧（Agent 实现）
1. 新增 `database/004_mcp_and_pools.sql` 与迁移测试。
2. 抽取共享的模板数据 Schema 校验器（`lib/template-schemas.ts`），前端/CLI/Worker 共用一份校验逻辑。
3. 扩展 `scripts/publish-feed.ts` 与 Worker 内的增量快照投影器，按 `feed/public/...` 与 `users/<uid>/feed/...` 输出快照并保留旧 `feed/latest.json`。
4. 新增 `worker/`（Cloudflare Worker）：实现 Streamable HTTP `/mcp`、R2 预签名上传、私有快照/音频鉴权转发、轻量登录与 Token 签发。
5. 前端 `lib/feed-source.ts` 支持 `poolPrefix` 与私有鉴权；左滑账号页接入登录、池/tag 切换和 Token 管理。

### 账号与基础设施侧（需要用户配合的一次性动作）
1. 在 Cloudflare 控制台新建一个**私有 R2 桶**（例如 `listenfeed-private`，不开启公网访问）。
2. 提供一个 Cloudflare API Token（或在本地/CI 执行一次 `wrangler login` + `wrangler deploy`），并把 `DATABASE_URL`、R2 凭证、签名密钥写入 Worker Secrets。
3. （可选）绑定自定义 API 域名（如 `api.listenfeed.com`），或在前期直接使用 Cloudflare 分配的 `*.workers.dev` 域名。
4. 在 Vercel 项目环境变量里补上 Worker 地址 `NEXT_PUBLIC_API_BASE_URL`。
