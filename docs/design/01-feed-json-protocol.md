# 01 · 前后端 JSON 流协议与存储扩展规范 (`FeedEnvelope` v2)

卡片画面不写死在壳子里。布局从 CDN 上的模板拉取，这一条的具体内容放在卡片 JSON 里。模板文件格式见 [03-card-templates.md](./03-card-templates.md)。下面的信封仍然是一条 Feed 的存储形状；`payload` 就是填进模板的那份数据。壳子只有顶部、播放器和可交互区，不再用伴随抽屉承载精听。

## 1. 设计目标

1. **一条 Feed 流就是一条纯粹的 JSON 流**：前端不感知数据库表结构，只消费标准化的 `FeedEnvelope` JSON 对象流（静态分页快照 `feed/page-NNNNN.json` 或未来的个性化流接口）。
2. **核心信封固定，业务载荷全动态扩展**：外层只保留所有 Feed 共有的身份、序号、媒体资源池和推荐特征；具体题型数据全部封装在 `payload` 与可选的 `drawers` JSON 中。
3. **新增题型零数据库表迁移（Zero-DDL Extensibility）**：后端 Neon Postgres 采用「固定索引/治理列 + `jsonb` 动态载荷」，不再因为增加多选题、题组、游戏、对话而反复新建关系子表或修改 `CHECK` 枚举约束。
4. **保持 CQRS 静态低成本优势**：延续现有的「Neon 权威写库 -> 发布任务投影 -> Cloudflare R2 静态快照 + 内容寻址音频」架构，运行时 0 数据库查询、0 Serverless 计算开销。

---

## 2. 单条 Feed 核心协议 (`FeedEnvelope`)

### 2.1 TypeScript 协议定义

```ts
export type AudioTrackManifest = {
  /** R2 内容寻址哈希 (sha256 前 16 位 hex) */
  hash: string;
  /** 精确音频时长（毫秒） */
  duration_ms: number;
  /** 相对媒体基址的路径，如 "/audio/e9fefdb17b8e9c94/speech.webm" */
  webm: string;
  /** 兜底 MP3 路径，如 "/audio/e9fefdb17b8e9c94/speech.mp3" */
  mp3: string;
};

export type FeedFeatures = {
  language: string;           // ISO 639-1, 如 "en", "ja"
  locale?: string;            // BCP 47, 如 "en-US", "ja-JP"
  accent?: string;
  level?: "A1" | "A2" | "B1" | "B2" | "C1" | "C2";
  proficiency?: string;       // 非 CEFR 体系等级，如 "N5", "IELTS-6.5"
  topic?: string;
  scenario?: string;
  format?: "dialogue" | "monologue" | "interactive";
  speech_rate?: number;
  estimated_seconds?: number; // 预估完成交互耗时，用于学习节奏编排
  quality_score?: number;
  freshness_score?: number;
};

export type DrawerSlot<TCardType extends string = string, TDrawerPayload = unknown> = {
  /** 抽屉内渲染的卡片类型，同样从 CardRegistry 查找 */
  card_type: TCardType;
  /** 抽屉卡片载荷的 schema 版本 */
  schema_version: number;
  /** 主卡显式入口按钮文案，如 "精听"、"原文解析" */
  entry_label: string;
  /** 进入抽屉时的音频接管策略 */
  audio_handoff: "segment_lock" | "keep_playing" | "pause";
  /** 抽屉卡片专属 JSON 载荷 */
  payload: TDrawerPayload;
};

export type FeedEnvelope<TFeedType extends string = string, TPayload = unknown> = {
  /** 全局稳定业务 ID（幂等导入与本地状态存储主键） */
  feed_id: string;
  /** 全局单调递增发布序号（决定静态分页归属与未看优先顺序） */
  seq: number;
  /** 主交互卡片类型，前端据此路由至 CardRegistry[feed_type] */
  feed_type: TFeedType;
  /** 当前 feed_type 对应的 payload 结构版本，初始为 1 */
  schema_version: number;
  /** 内容编辑版本号，每次订正内容递增 */
  content_version: number;
  /** 共享媒体资源清单（支持单主轨，也预留慢速轨、角色分轨等扩展） */
  media: {
    primary_track: string; // 默认为 "main"
    tracks: Record<string, AudioTrackManifest>;
  };
  /** 选片、过滤与本地重排特征 */
  features?: FeedFeatures;
  /** 主卡片动态 JSON 载荷 */
  payload: TPayload;
  /** 可选横向伴随抽屉（解耦主卡与精听/词典等深度练习） */
  drawers?: {
    right?: DrawerSlot;
    left?: DrawerSlot;
  };
};
```

### 2.2 分页流文件格式 (`feed/latest.json` & `feed/page-NNNNN.json`)

`feed/latest.json`（短缓存指针）：

```json
{
  "protocol_version": 2,
  "catalog_version": 1,
  "page_size": 20,
  "latest_page": 0,
  "count": 13,
  "max_seq": 15,
  "generated_at": "2026-12-01T03:00:00.000Z"
}
```

`feed/page-00000.json`（JSON 流页）：

```json
{
  "protocol_version": 2,
  "page": 0,
  "page_size": 20,
  "items": [
    {
      "feed_id": "en-cafe-order-b1-04",
      "seq": 1,
      "feed_type": "single_choice",
      "schema_version": 1,
      "content_version": 1,
      "media": {
        "primary_track": "main",
        "tracks": {
          "main": {
            "hash": "f5358909a12c4410",
            "duration_ms": 24000,
            "webm": "/audio/f5358909a12c4410/speech.webm",
            "mp3": "/audio/f5358909a12c4410/speech.mp3"
          }
        }
      },
      "features": {
        "language": "en",
        "locale": "en-US",
        "level": "B1",
        "topic": "daily-life"
      },
      "payload": {
        "question": "Why did the customer change her drink order?",
        "reveal_ratio": 0.68,
        "shuffle_options": true,
        "options": [
          { "id": "a", "label": "The espresso machine is being cleaned" },
          { "id": "b", "label": "Oat milk is out of stock this morning" },
          { "id": "c", "label": "She wants decaf for the evening flight" },
          { "id": "d", "label": "Iced drinks are half price before noon" }
        ],
        "answer_id": "b"
      },
      "drawers": {
        "right": {
          "card_type": "sentence_listening",
          "schema_version": 1,
          "entry_label": "精听",
          "audio_handoff": "segment_lock",
          "payload": {
            "sentences": [
              {
                "speaker": "Customer",
                "line": "Could I get a medium iced oat latte, please?",
                "translation": "请给我一杯中杯冰燕麦拿铁。",
                "startMs": 0,
                "endMs": 4200
              }
            ]
          }
        }
      }
    }
  ]
}
```

---

## 3. 后端存储设计（Neon Postgres）

### 3.1 现有表结构的局限
当前 `001`–`003` 迁移将题目属性拆散在 `feed_items.question`、`feed_options` 表、`transcript_lines` 表以及 `learning_mode IN ('quiz', 'sentence-listening')` 约束中。当后续加入多选题（多个正确项）、题组（多个子问题）、跟读（目标句+音标+分词）、拼句游戏（乱序词块）时，关系子表会迅速膨胀，每次迭代都要改表、改 SQL JOIN、改导出脚本。

### 3.2 目标扩展表结构（Core Columns + `jsonb` Payload）

```sql
CREATE TABLE feed_entities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  feed_id text NOT NULL UNIQUE,                    -- 业务幂等键 (原 external_id / slug)
  published_seq bigint UNIQUE,                     -- 首次 approve 时由 feed_publish_seq 分配
  status feed_status NOT NULL DEFAULT 'draft',     -- generated -> draft -> reviewing -> published -> archived
  feed_type text NOT NULL,                         -- 不做硬编码 ENUM，由应用层 Validator Registry 管控
  schema_version smallint NOT NULL DEFAULT 1,
  content_version integer NOT NULL DEFAULT 1,
  features jsonb NOT NULL DEFAULT '{}'::jsonb,     -- 语言、等级、标签、语速等检索特征
  payload jsonb NOT NULL,                          -- 主卡片业务 JSON
  drawers jsonb,                                   -- 可选伴随抽屉 JSON ({ right, left })
  editorial_notes jsonb,                           -- 仅后台留存的审校备注/完整解析（按需投影到公开流）
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 媒体引用关联表：支持单条 Feed 引用 1~N 条音频资产（主轨、慢速轨、对话分轨），
-- 同时用外键保护 audio_assets 不被误清理。
CREATE TABLE feed_entity_tracks (
  feed_entity_id uuid NOT NULL REFERENCES feed_entities(id) ON DELETE CASCADE,
  track_key text NOT NULL DEFAULT 'main',
  audio_asset_id uuid NOT NULL REFERENCES audio_assets(id),
  PRIMARY KEY (feed_entity_id, track_key)
);

CREATE INDEX feed_entities_published_seq_idx
  ON feed_entities (published_seq ASC)
  WHERE status = 'published' AND published_seq IS NOT NULL;

CREATE INDEX feed_entities_type_idx ON feed_entities (feed_type, status);
CREATE INDEX feed_entities_features_gin_idx ON feed_entities USING gin (features);
```

### 3.3 写入校验与治理（Schema Registry）
虽然数据库列使用灵活的 `jsonb`，但**决不允许无结构脏数据入库**：
- 在 `lib/protocol/validators.ts` 中维护 `Record<FeedType, Record<SchemaVersion, ValidatorFn>>`。
- `npm run content:import` 导入时：
  1. 校验外层信封字段与音频源（`masterPath` / `audioContentHash`）；
  2. 根据 `(feed_type, schema_version)` 调用对应的主卡载荷校验器；
  3. 若存在 `drawers.right`，调用 `ValidatorRegistry[drawers.right.card_type]` 递归校验抽屉载荷；
  4. 全部通过后写入 `feed_entities`（状态为 `draft`）并记录 `content_versions` 快照与 `audit_logs`。
- 发布脚本 `npm run feed:publish` 直接按 `published_seq ASC` 顺序把数据库记录一对一组装成 `FeedEnvelope`，无需再写复杂的多表子查询聚合。

---

## 4. 前后端兼容与降级策略

1. **老前端遇到新 `feed_type`（向前兼容）**：
   前端选片器（`lib/feed-select.ts`）接收 `supportedTypes: ReadonlySet<string>`（即 `Object.keys(CardRegistry)`）。遇到尚未支持的 `feed_type` 时静默跳过，不阻塞后续卡片浏览，也不抛运行时异常。
2. **新前端遇到未知伴随抽屉 `drawers.right.card_type`**：
   若主卡 `feed_type` 受支持，仅忽略未识别的抽屉槽位（隐藏抽屉入口与左滑手势），主卡照常渲染可用。
3. **同种 `feed_type` 字段演进**：
   - 新增可选字段：保持 `schema_version: 1`，前端给默认值。
   - 破坏性结构调整：递增为 `schema_version: 2`，前端在 `CardRegistry` 中通过轻量适配器 `normalizePayload(version, raw)` 归一到最新组件 Props。
4. **历史数据平滑迁移**：
   - 原 `learning_mode = 'quiz'` 的 12 条记录：迁移为 `feed_type = 'single_choice'`，若存在 `transcript_lines` 则自动挂载到 `drawers.right`（`sentence_listening`）。
   - 原 `jp-news-daily-2026-10-19`（无选项新闻）：迁移为 `feed_type = 'audio_story'` + `drawers.right = { card_type: 'sentence_listening', ... }`。
