# 05 · 点词讲解（Word Lookup）设计规范与系统架构

点词讲解是面向听力与阅读理解的上下文点词学习辅助能力。协议语言无关，Phase 1 以日语（`ja`）作为核心验证语言。解释文案跟随用户的译文语言设置（`translationLocale`，支持 `zh-CN` / `en` / `ja`），按 `translationLocale → en → 首个可用值` 回退。

## 核心场景（用户故事）

| 编号 | 场景 | 交付阶段 |
| --- | --- | --- |
| 故事 1 | 在已解锁原译文视图或单句精听页中，点击任意预切分语块，通过卡片内部叠加弹窗查看原型、读音、词性、活用表与按本句语境排序的释义 | Phase 1 |
| 故事 2 | 切换账号页的译文语言（`translationLocale`）后，查词弹窗中的词性标签、活用名与释义列表同步切换 | Phase 1 |
| 故事 3 | 在查词弹窗底部点击外部词典链接，以原型词（`lemma`）打开外部完整词典查看完整词条 | Phase 1 |
| 故事 4 | 在查词弹窗中查看该词在自己素材库其他卡片里的原声例句，并播放对应 `startMs`–`endMs` 音频片断 | Phase 2 |
| 故事 5 | 通过自然语言对话让 Agent 调用 MCP 读回并微调某句切分（合并固定搭配、关闭助词点击、调整义项）或为存量旧卡补标 | Phase 2（`get_card` 在 Phase 1 就绪） |
| 故事 6 | Agent 制卡时随卡写入语块与卡级词表，程序执行拼合守恒与结构化引用校验，存量无标注卡片保持纯文本渲染 | Phase 1 |

---

## 1. 架构总览与 Agentic / 程序边界

点词讲解采用「生产期 Agentic 结构化标注 + 运行期确定性词典渲染」架构。浏览器端不发起运行时分词或查词请求。查词弹窗采用机械、标准的词典信息展示形态，Agent 的语境判断完全通过 `lemma`、`reading`、`pos`、`formId`、`senseIndex` 等结构化字段表达。

```text
内容生产期 / 对话微调期（Agentic 侧）
  Agent 读整句与上下文
    • 语境感知切分与教学粒度控制
    • 变形还原（surface → lemma）、词性标注（pos）与活用定位（formId）
    • 同词多义归一（一词一条 senses[]）与当前句义项命中（senseIndex）
    • 生成 en / zh-CN / ja 纯词典式简短义项
    • 对话式微调：get_card → 局部改写 → upsert_card
                    │
                    │  MCP POST /mcp
                    ▼
确定性系统（程序侧）
  ┌────────────────────────────────────────────────────────┐
  │ 1. 契约守卫（lib/mcp-contract.ts, template-schemas.ts）│
  │    • 拼合守恒：tokens.map(t => t.text).join("") === 原句│
  │    • 无悬空 ref / senseIndex 越界校验 / formId 合法性  │
  │    • pos 枚举校验 / senses 非空 LocalizedText[] 校验   │
  │    • 单卡 JSON 体积 <= 256 KB                          │
  └─────────────────────────┬──────────────────────────────┘
                            ▼
  ┌────────────────────────────────────────────────────────┐
  │ 2. 持久化与静态投影（Neon PG → R2 快照）                │
  │    • Phase 1：feed_items.glossary + transcript_lines.tokens│
  │    • Phase 2：有机沉淀素材词表与跨卡原声例句索引        │
  │    • 投影到 R2 page-NNNNN.json                         │
  └─────────────────────────┬──────────────────────────────┘
                            ▼
  ┌────────────────────────────────────────────────────────┐
  │ 3. 纯静态前端（Vercel CDN）                            │
  │    • 零延迟静态渲染，未点击时无任何视觉提示            │
  │    • 卡片内部叠加弹窗（原型头 + 活用条 + 语境排序释义）│
  │    • lib/word-conjugation.ts 确定性生成标准活用表      │
  │    • 横向拖动消费与壳层左右/上下滑手势隔离             │
  │    • 按 lemma 确定性拼接外部词典 URL                   │
  └────────────────────────────────────────────────────────┘
```

### 职责边界

| 维度 | Agentic 侧（内容生产期与对话微调期） | 程序侧（确定性系统） |
| --- | --- | --- |
| 语块切分 | 通读整句与上下文，按教学粒度切分（处理固定搭配、活用形、助词拆合） | 校验 `tokens.map(t => t.text).join("") === 原句`，拦截漏字、改字或标点偏移 |
| 原型与词性 | 完成 `surface → lemma` 还原、纯假名还原汉字原型，并标注标准 `pos` 枚举 | 校验 `pos` 属于枚举集合；按 `(pos, translationLocale)` 映射标准词性标签 |
| 活用形展示 | 标注当前语块命中的 `formId`；仅对非规则或外语词条可选提供 `forms` 覆盖数组 | `lib/word-conjugation.ts` 按 `(lemma, reading, pos)` 确定性生成完整活用表，并将 `formId` 置顶高亮 |
| 多义消歧与释义 | 一词一条写入纯词典式 `senses[]`，并在语块上标注本句命中的 `senseIndex` | 校验 `0 <= senseIndex < senses.length`；渲染时置顶 `senses[senseIndex ?? 0]`，其余义项保持原顺序排在后面 |
| 外部词典 | 不维护词典链接 | 按 `(language, translationLocale, lemma)` 确定性拼接外链 URL |
| 存量与微调 | 按用户自然语言指令调整切分、关闭次要助词点击、调整义项、补标旧卡 | 提供 `get_card` 完整读回与 `upsert_card` 原子覆写 + 快照重建 |
| 跨卡关联 | Phase 2 制卡时参考用户素材词表保持释义风格一致 | Phase 2 按规范化词条归一键 `(language, lemma, reading)` 维护素材词表与出现位置索引 |

---

## 2. 词库演进路线（随卡自包含 → 有机沉淀）

系统不预置外部大型通用词库。词条全部由卡片生产产生，分两阶段演进：

```text
Phase 1：随卡自包含
  Agent 制卡 ──► 卡级 glossary + 句级 tokens ──► Neon (jsonb) ──► R2 page-NNNNN.json
                                                                    └─ 前端直接渲染

Phase 2：素材库有机沉淀
  upsert_card / archive_card
    ├─► Neon：vocab_entries + vocab_occurrences（按规范化词条归一键聚合）
    ├─► 前端：先做当前池已加载快照内存索引，再升级跨分页素材词表查询
    └─► Agent：制卡/微调时参考用户已有词条释义，保持风格一致
```

| 阶段 | 存储形态 | 覆盖范围 | 支撑能力 |
| --- | --- | --- | --- |
| Phase 1 | 卡片内自包含（`feed_items.glossary` + `transcript_lines.tokens` + 快照内嵌） | 单张卡片内出现的词条，卡内一词一条复用 | 故事 1、2、3、6；零外部词库依赖；旧卡缺省完全兼容 |
| Phase 2 Step A | 前端内存索引（聚合当前已加载池快照中的 `glossary` 与 `transcript`） | 当前池已加载分页内的卡片 | 故事 4 轻量版：同池内跨卡原声例句跳转与片断回放，无需新增后端读接口 |
| Phase 2 Step B | Neon 素材词表索引表（`vocab_entries` + `vocab_occurrences`） | 用户或池内全部已发布卡片中真实出现过的词 | 故事 4 完整版（跨分页原声例句与 `startMs`–`endMs` 索引）与故事 5 风格一致性参考 |

---

## 3. 核心数据契约与校验规则

### 3.1 TypeScript 类型定义（`lib/feed-types.ts`）

```ts
export type PosCode =
  // 日语五段动词（按词尾行细分，含行く特例 v5k-s）
  | "v5u" | "v5k" | "v5k-s" | "v5g" | "v5s" | "v5t" | "v5n" | "v5b" | "v5m" | "v5r"
  // 日语一段、カ变、サ变动词
  | "v1" | "vk" | "vs"
  // 日语形容词
  | "adj-i" | "adj-na"
  // 跨语言通用词性（非活用或通过 forms 覆盖）
  | "n" | "pron" | "adv" | "prt" | "conj" | "aux" | "pref" | "suf" | "int" | "exp" | "v" | "adj";

export type VerbFormId = "dict" | "masu" | "te" | "ta" | "nai" | "potential" | "ba" | "volitional";
export type AdjIFormId = "dict" | "ku" | "kute" | "katta" | "kunai" | "kereba";
export type AdjNaFormId = "stem" | "na" | "de" | "ni" | "da" | "datta" | "janai";
export type BuiltinFormId = VerbFormId | AdjIFormId | AdjNaFormId;
export type FormId = BuiltinFormId | (string & {});

export type FormOverride = {
  /** 活用形标识，匹配内置 FormId 或自定义外语活用键。 */
  id: FormId;
  /** 该活用形对应的词形文本。 */
  surface: string;
  /** 自定义活用名；命中内置 FormId 时缺省使用内置多语标签。 */
  label?: LocalizedText;
};

export type TextToken = {
  /** 表层文本。整句所有 token.text 按顺序拼接必须精确等于原句。 */
  text: string;
  /** 指向卡级 glossary 的键；缺省时该语块不可点击（如标点、空格）。 */
  ref?: string;
  /** 是否允许点击。缺省时：有 ref 为 true，无 ref 为 false。显式 false 可保留标注但关闭点击。 */
  clickable?: boolean;
  /** 当前句激活的活用形标识；仅当存在 ref 时允许提供。 */
  formId?: FormId;
  /** 本句命中的义项下标（0-based）；仅当存在 ref 时允许提供，缺省为 0。 */
  senseIndex?: number;
};

export type GlossaryEntry = {
  /** 原型词（辞书形），用于原型头展示与外部词典查询。 */
  lemma: string;
  /** 读音（假名、音标、拼音等），可选；与 lemma 不同时在原型头展示。 */
  reading?: string;
  /** 标准词性枚举，由程序按 translationLocale 映射为展示标签，并驱动标准活用表生成。 */
  pos: PosCode;
  /** 纯词典式简短义项列表，至少 1 项；同一词条的多义项统一收口在此数组内。 */
  senses: LocalizedText[];
  /** 可选活用覆盖数组，仅用于非规则词条或非日语活用词。 */
  forms?: FormOverride[];
  /** 跨卡词条归一键，可选；缺省时由程序按 (language, lemma, reading) 推导。 */
  key?: string;
};

export type Glossary = Record<string, GlossaryEntry>;
```

挂载点：

| 位置 | 字段 | 说明 |
| --- | --- | --- |
| `PublishedItem` | `glossary?: Glossary` | 卡级词表。一词一条，同词多义合并在 `senses[]` 中，语块用 `senseIndex` 定位本句义项 |
| `TranscriptLine` | `tokens?: TextToken[]` | 句级语块列表。拼接结果必须等于 `line` |
| `composite@1` `data.presentation.blocks[]` | `tokens?: TextToken[]` | 块级语块列表（显式传入 `presentation.blocks` 时使用）。拼接结果必须等于 `text` |

### 3.2 可点击判定与词条归一键推导

- **可点击判定**：`isTokenClickable(token, glossary)` 仅当 `token.ref` 非空、`glossary?.[token.ref]` 存在且 `token.clickable !== false` 时返回 `true`。
- **词条归一键（`key`）推导**：`entry.key` 显式提供时直接使用；缺省时程序按以下确定性公式生成，用于 Phase 2 跨卡聚合：

```ts
export function canonicalGlossaryKey(
  language: string | undefined,
  entry: Pick<GlossaryEntry, "lemma" | "reading" | "key">,
): string {
  if (entry.key && entry.key.trim() !== "") return entry.key.trim();
  const lang = (language ?? "und").trim().toLowerCase();
  const lemma = entry.lemma.normalize("NFKC").trim();
  const reading = (entry.reading ?? "").normalize("NFKC").trim();
  return reading ? `${lang}:${lemma}:${reading}` : `${lang}:${lemma}`;
}
```

### 3.3 契约校验规则（`lib/mcp-contract.ts` & `lib/template-schemas.ts`）

所有写入均在 `parseUpsert` 与 `validateTemplateData` 阶段执行强校验，拒绝不合规数据并给出精确定位路径（`details[].path`）：

| 校验项 | 规则 | 错误码 | 示例 `details[].path` |
| --- | --- | --- | --- |
| `glossary` 类型 | 可选；传入时必须为普通对象，键名匹配 `^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$` | `INVALID_INPUT` | `glossary` / `glossary.<id>` |
| `GlossaryEntry.lemma` | 必填，非空字符串（`trim().length >= 1`） | `INVALID_INPUT` | `glossary.<id>.lemma` |
| `GlossaryEntry.reading` | 可选；传入时必须为非空字符串 | `INVALID_INPUT` | `glossary.<id>.reading` |
| `GlossaryEntry.pos` | 必填；必须属于 `PosCode` 合法枚举 | `INVALID_INPUT` | `glossary.<id>.pos` |
| `GlossaryEntry.senses` | 必填；非空 `LocalizedText[]`，每项为合法非空 `LocalizedText`（允许 `en / zh-CN / ja`） | `INVALID_INPUT` | `glossary.<id>.senses` / `glossary.<id>.senses.<k>` |
| `GlossaryEntry.forms` | 可选；传入时为非空数组，每项含非空 `id`（词条内不重复）与非空 `surface`，可选 `label` 为合法 `LocalizedText` | `INVALID_INPUT` | `glossary.<id>.forms.<k>` |
| `GlossaryEntry.key` | 可选；传入时必须为非空字符串，最长 160 字符 | `INVALID_INPUT` | `glossary.<id>.key` |
| `tokens` 容器 | 可选；传入时必须为非空数组（省略表示无语块标注） | `INVALID_INPUT` / `INVALID_TEMPLATE_DATA` | `transcript.<i>.tokens` / `data.presentation.blocks.<i>.tokens` |
| `TextToken.text` | 必填，`typeof text === "string" && text.length > 0`（允许纯空格 token，以支持空格分隔语言） | `INVALID_INPUT` / `INVALID_TEMPLATE_DATA` | `transcript.<i>.tokens.<j>.text` |
| 拼合守恒 | `tokens.map(t => t.text).join("") === line`（对 `blocks` 为 `=== block.text`），逐码点精确相等 | `INVALID_INPUT` / `INVALID_TEMPLATE_DATA` | `transcript.<i>.tokens` / `data.presentation.blocks.<i>.tokens` |
| 无悬空 `ref` | `ref` 存在时必须为非空字符串且存在于卡级 `glossary` 中 | `INVALID_INPUT` / `INVALID_TEMPLATE_DATA` | `transcript.<i>.tokens.<j>.ref` |
| `clickable` 约束 | 存在时必须为 `boolean`；无 `ref` 且 `clickable === true` 时拒绝 | `INVALID_INPUT` / `INVALID_TEMPLATE_DATA` | `transcript.<i>.tokens.<j>.clickable` |
| `senseIndex` 约束 | 存在时必须同时存在 `ref`，且为非负整数并满足 `0 <= senseIndex < glossary[ref].senses.length` | `INVALID_INPUT` / `INVALID_TEMPLATE_DATA` | `transcript.<i>.tokens.<j>.senseIndex` |
| `formId` 约束 | 存在时必须同时存在 `ref`，且属于 `glossary[ref].pos` 允许的内置 `FormId` 集合或 `glossary[ref].forms[].id` | `INVALID_INPUT` / `INVALID_TEMPLATE_DATA` | `transcript.<i>.tokens.<j>.formId` |
| 单卡 JSON 上限 | `JSON.stringify({ data, transcript, glossary })` 的 UTF-8 字节数 `<= 256 * 1024`（`JSON_BYTE_LIMIT`） | `PAYLOAD_TOO_LARGE` | — |

说明：
- `composite@1` 的 `presentation.blocks[].tokens` 局部结构校验（元素类型、`text`、`clickable`、`formId` 与 `senseIndex` 基本类型、拼合守恒）在 `lib/template-schemas.ts` 的 `normalizeBlock` 中完成；`blocks[].tokens[]` 与顶层 `glossary` 的跨字段引用校验（`ref` 命中、`senseIndex` 范围、`formId` 合法性）在 `lib/mcp-contract.ts` 的 `parseUpsert` 中统一完成。
- 传入空的 `glossary: {}` 且无任何语块引用时，规范化为 `undefined`。

---

## 4. Neon 与 R2 快照存储方案

### 4.1 Phase 1 数据库迁移（`database/009_word_glossary.sql`）

增量叠加在 `008_user_translation_locale.sql` 之上，所有语句幂等，存量行保持 `NULL`：

```sql
-- Card-level glossary and per-line token segmentation for word lookup.
-- Incremental on 008. Older rows keep NULL and render plain text.

ALTER TABLE feed_items
  ADD COLUMN IF NOT EXISTS glossary jsonb;

ALTER TABLE transcript_lines
  ADD COLUMN IF NOT EXISTS tokens jsonb;
```

`composite@1` 中若显式携带 `presentation.blocks[].tokens`，直接随 `feed_items.card_data jsonb` 持久化，不新增列。

### 4.2 读写与 R2 快照投影链路

| 模块 | 职责 |
| --- | --- |
| `worker/src/cards.ts`（`writeCard`） | `INSERT` / `UPDATE feed_items` 写入 `glossary = $...::jsonb`（无词表时存 `NULL`） |
| `worker/src/cards.ts`（`replaceChildren`） | `INSERT INTO transcript_lines` 写入 `tokens` 列（无语块时存 `NULL`） |
| `lib/published-item.ts`（`FEED_ITEM_SELECT`） | 查询 `fi.glossary`；`transcript_lines` 子查询追加 `'tokens', t.tokens` |
| `lib/published-item.ts`（`toPublishableItem`） | 非空 `glossary` 映射到 `PublishableItem.glossary`；`normalizeTranscriptRows` 在 `row.tokens` 为非空数组时写入 `line.tokens` |
| `lib/pool-snapshot.ts`（`snapshotItem`） | 仅当 `item.glossary` 非空时在快照条目中输出 `glossary` 字段，旧卡快照零字节增加 |
| `lib/card-instance.ts`（`toCardInstance`） | `CardInstance` 增加可选 `glossary?: Glossary` 与 `language?: string`（取自 `item.features?.language`），透传给模板与精听页 |

### 4.3 Phase 2 素材词表与出现位置索引（Neon 增量表草案）

Phase 2 Step B 新增迁移（预计 `010_vocab_index.sql`），在 `upsert_card`（发布态）与 `archive_card`（归档移除）时同步维护：

```sql
-- Phase 2: Organic vocabulary index built solely from published cards in each scope.
CREATE TABLE IF NOT EXISTS vocab_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  visibility text NOT NULL CHECK (visibility IN ('public', 'private')),
  owner_id uuid REFERENCES users(id) ON DELETE CASCADE,
  canonical_key text NOT NULL,
  language text NOT NULL,
  lemma text NOT NULL,
  reading text,
  pos text NOT NULL,
  sample_senses jsonb NOT NULL,
  occurrence_count integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((visibility = 'public' AND owner_id IS NULL) OR (visibility = 'private' AND owner_id IS NOT NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS vocab_entries_public_key
  ON vocab_entries (canonical_key) WHERE visibility = 'public';
CREATE UNIQUE INDEX IF NOT EXISTS vocab_entries_private_owner_key
  ON vocab_entries (owner_id, canonical_key) WHERE visibility = 'private';

CREATE TABLE IF NOT EXISTS vocab_occurrences (
  vocab_entry_id uuid NOT NULL REFERENCES vocab_entries(id) ON DELETE CASCADE,
  feed_item_id uuid NOT NULL REFERENCES feed_items(id) ON DELETE CASCADE,
  line_position integer NOT NULL,
  token_index integer NOT NULL,
  surface_text text NOT NULL,
  form_id text,
  sense_index integer NOT NULL DEFAULT 0,
  start_ms integer,
  end_ms integer,
  PRIMARY KEY (vocab_entry_id, feed_item_id, line_position, token_index)
);

CREATE INDEX IF NOT EXISTS vocab_occurrences_entry_idx
  ON vocab_occurrences (vocab_entry_id, feed_item_id);
CREATE INDEX IF NOT EXISTS vocab_occurrences_item_idx
  ON vocab_occurrences (feed_item_id);
```

同步规则：
- `upsert_card` 写入或更新 `published` 卡片时，先按 `feed_item_id` 清理该卡旧的 `vocab_occurrences`，再按卡片 `transcript[].tokens` 与 `glossary` 推导 `canonical_key` 并批量写入新记录、更新 `occurrence_count`。
- `archive_card` 归档卡片时，删除该卡在 `vocab_occurrences` 中的记录并刷新 `occurrence_count`。

---

## 5. MCP 工具与资源扩展

MCP `tools/list` 工具总数为 9 个（含新增的 `get_card`），`upsert_card` 扩展入参，`listenfeed://templates` 声明点词契约。

### 5.1 扩展 `upsert_card`

新增可选字段（均向后兼容）：

| 参数路径 | 类型 | 说明 |
| --- | --- | --- |
| `glossary` | `Record<string, GlossaryEntry>` | 可选。卡级词表（一词一条） |
| `transcript[].tokens` | `TextToken[]` | 可选。对应 `transcript[].line` 的预切分语块 |
| `data.presentation.blocks[].tokens` | `TextToken[]` | 可选（仅 `composite@1`）。对应 `blocks[].text` 的预切分语块 |

权限范围与返回值结构保持不变。

### 5.2 新增只读工具 `get_card`

按 `externalId` 与 `visibility` 读回单张卡片的完整可编辑载荷，用于 Agent 对话微调与存量旧卡补标。

**权限范围**：
- `visibility = "private"`：要求令牌具备 `private:read` 范围，且仅能读取 `owner_id = actor.id` 的卡片。
- `visibility = "public"`：任意有效 MCP 令牌可读（与 `list_pools` 读取公共池一致）。

**输入 Schema**：

```json
{
  "type": "object",
  "required": ["externalId", "visibility"],
  "properties": {
    "externalId": { "type": "string" },
    "visibility": { "type": "string", "enum": ["public", "private"] }
  }
}
```

**成功返回**：

```json
{
  "cardId": "uuid",
  "externalId": "ja-winter-snow-01",
  "visibility": "private",
  "status": "published",
  "seq": 43,
  "version": 1,
  "audioAssetId": "uuid",
  "tags": ["n5-shadowing"],
  "templateId": "composite",
  "templateVersion": 1,
  "data": { "...": "..." },
  "transcript": [
    {
      "speaker": { "en": "Narrator", "zh-CN": "旁白", "ja": "ナレーター" },
      "line": "冬になると、...",
      "translation": { "en": "...", "zh-CN": "...", "ja": "..." },
      "terms": [],
      "startMs": 0,
      "endMs": 6800,
      "tokens": [ "..." ]
    }
  ],
  "glossary": { "...": "..." },
  "features": { "language": "ja", "level": "A1", "proficiency": "N5" },
  "source": { "kind": "agent", "agent": "cursor-card-maker" }
}
```

说明：
- 返回字段与 `upsert_card` 入参对齐。Agent 微调单句切分、关闭助词点击或修改义项时，局部改写 `tokens` / `glossary` 后连同原 `audioAssetId`、`tags`、`data`、`transcript` 回传 `upsert_card`。
- 卡片不存在或不属于当前用户私人池时返回错误码 `NOT_FOUND`。
- 卡片处于 `reviewing` 或 `archived` 状态时同样可读回。

### 5.3 更新 `listenfeed://templates` 资源

`lib/template-schemas.ts` 的 `templateCatalog()` 新增顶层 `wordLookup` 节点，向 Agent 声明：
- `PosCode` 与各词性对应的内置 `FormId` 枚举表；
- `TextToken` 与 `GlossaryEntry` Schema（一词一条、`senses[]` 纯词典短语、`senseIndex` 与 `formId` 约束）；
- 拼合守恒规则（`tokens.map(t => t.text).join("") === line`）；
- `clickable` 缺省与显式 `false` 规则；
- `composite@1` 的 `presentation.blocks[].tokens` 字段说明。

---

## 6. 前端交互、视觉与手势隔离规范

### 6.1 生效范围

| 位置 | 文件 | 是否启用点词讲解 |
| --- | --- | --- |
| `composite@1` 原译文视图（`locked === false`） | `components/templates/composite/presentations.tsx` | 启用 |
| 单句精听页（`revealed === true` 的原文行） | `components/listening-sheet.tsx` | 启用 |
| `composite@1` 原译文视图遮蔽态（`locked === true`） | `components/templates/composite/presentations.tsx` | 不启用 |
| 单句精听页未展开原文态（`revealed === false`） | `components/listening-sheet.tsx` | 不启用 |
| 答题区（`single_choice` 选项与题干、`cloze` 文本与填空槽） | `components/templates/composite/tasks.tsx` | 不启用 |
| 卡片标题、导语、译文行、`terms`、学习笔记 | `composite-template.tsx` / `listening-sheet.tsx` | 不启用 |
| 无 `tokens` 或无 `glossary` 的存量卡片 | 上述渲染器 | 不启用（纯文本降级渲染） |

在 `composite-template.tsx` 的 `resolveTranscriptLines` 中，未显式提供 `presentation.blocks` 时复用 `transcript` 并同步带入 `item.tokens` 到 `PresentationBlock.tokens`；显式提供 `presentation.blocks` 时直接使用 `block.tokens`。

### 6.2 视觉与排版规范

- **未点击态（静默排版）**：可点击语块与不可点击语块在字重、字色、行高、字间距上完全一致，无下划线、无虚线、无边框、无底色提示。
- **选中态**：点击可点击语块后，仅当前选中语块显示轻柔高亮底色与微小圆角，不引起文本重排或行高跳动。
- **行内渲染**：共用组件 `TokenizedLine`（路径 `components/tokenized-line.tsx`）将 `tokens` 依次渲染在 `<p className="sentence-line">` 内：
  - 不可点击语块渲染为纯文本节点；
  - 可点击语块渲染为行内按钮（`<button type="button" className="word-token">`，重置为 `display: inline; padding: 0; border: 0; background: none; font: inherit; color: inherit; text-align: inherit`，键盘聚焦时展示 `:focus-visible` 轮廓）。

### 6.3 卡片内部叠加弹窗（`WordLookupPopup`）

点击可点击语块后，在当前卡片或单句精听页容器内部叠加弹出 `WordLookupPopup`（组件路径 `components/word-lookup-popup.tsx`）。弹窗采用卡片内绝对定位悬浮层，不推挤原文排版，上方保留原句可见。

```text
┌──────────────────────────────────────────────────────────┐
│ 原文区（保持可见，当前语块高亮，不被弹窗推挤）            │
│ 冬になると、道や木のえだに雪が[つもって]、とてもふしぎで… │
│                                                          │
│  ┌────────────────────────────────────────────────────┐  │
│  │ 積もる  つもる   [五段动词]                    [×] │  │ ← 第 1 行：原型头
│  ├────────────────────────────────────────────────────┤  │
│  │ [て形 つもって]  辞書形 積もる  ます形 積もります ▸│  │ ← 第 2 行：横向可拖动活用标签条
│  ├────────────────────────────────────────────────────┤  │
│  │ [1] 堆积，积聚                                     │  │ ← 第 3 块：按语境排序的编号释义
│  │  2  积累，累积                                     │  │
│  ├────────────────────────────────────────────────────┤  │
│  │ MOJi辞書 ↗                                         │  │ ← 底部极简外链
│  └────────────────────────────────────────────────────┘  │
└──────────────────────────────────────────────────────────┘
```

#### 三段式固定结构与底部外链

| 区域 | 内容与渲染规则 |
| --- | --- |
| 第 1 行：原型头 | 依次展示 `entry.lemma`、`entry.reading`（仅当存在且 `reading !== lemma` 时显示）、标准词性标签（由 `entry.pos` 按 `translationLocale` 查表映射）以及右上角关闭按钮 `[×]` |
| 第 2 行：横向可拖动活用标签条 | 仅活用词（`v5*` / `v1` / `vk` / `vs` / `adj-i` / `adj-na`）或提供 `entry.forms` 的词条渲染；名词、副词、助词等非活用词不渲染此行。第 1 个标签为高亮的当前句激活活用（由 `token.formId` 指定，展示活用名与原句表层词 `token.text`）；后续标签为其余常用活用形，按内置固定顺序横向排列，支持横向拖动浏览 |
| 第 3 块：编号释义列表 | 将 `entry.senses[token.senseIndex ?? 0]` 置顶渲染为第 `1` 条（轻高亮序号 `1` 与主字色）；其余义项保持原相对顺序，以次级字色依次编号为 `2, 3, ...`。全部文本按 `translationLocale` 调用 `resolveLocalizedText` 解析 |
| 底部：极简外链 | 单行轻样式链接，以 `encodeURIComponent(entry.lemma)` 拼接外部完整词典 URL，新标签页打开（`target="_blank" rel="noopener noreferrer"`） |
| Phase 2 扩展区 | 位于释义列表与外链之间，列出同 `canonicalGlossaryKey` 在用户素材库其他卡片中的原声例句，点击播放对应 `startMs`–`endMs` |

#### 确定性活用表引擎（`lib/word-conjugation.ts`）

前端纯函数模块 `conjugateEntry(entry, language)` 按 `(entry.lemma, entry.reading, entry.pos)` 确定性生成标准活用序列，并支持 `entry.forms` 对指定 `id` 进行词形/标签覆盖或追加：

| 词性分组 (`pos`) | 内置固定顺序 (`FormId` 与默认标签) | 不规则特例表 |
| --- | --- | --- |
| 日语动词（`v5u` / `v5k` / `v5k-s` / `v5g` / `v5s` / `v5t` / `v5n` / `v5b` / `v5m` / `v5r` / `v1` / `vk` / `vs`） | `dict`（辞書形） → `masu`（ます形） → `te`（て形） → `ta`（た形） → `nai`（ない形） → `potential`（可能形） → `ba`（ば形） → `volitional`（意向形） | `v5k-s`（`行く → 行って / 行った`）；`ある`（`nai → ない`）；敬语五段 `くださる / いらっしゃる / おっしゃる / なさる / ござる`（`masu → 〜います`）；`vk`（`来る` 完整变格）；`vs`（`する` 及 `〜する` 完整变格） |
| い形容词（`adj-i`） | `dict`（辞書形） → `ku`（く形） → `kute`（くて形） → `katta`（かった） → `kunai`（くない） → `kereba`（ければ） | `いい` / `良い`（非辞書形统一走 `よ-` 词干：`よく / よくて / よかった / よくない / よければ`） |
| な形容词（`adj-na`） | `stem`（語幹） → `na`（連体形(な)） → `de`（で形） → `ni`（に形） → `da`（だ） → `datta`（だった） → `janai`（じゃない） | — |
| 其他非活用词（`n` / `pron` / `adv` / `prt` / `conj` / `aux` / `pref` / `suf` / `int` / `exp`） | 不生成标准活用表；仅当词条显式提供 `forms` 时按 `forms` 顺序展示 | — |

激活置顶规则：
- 当 `token.formId` 存在时，将该 `formId` 对应项移至第 1 位设为高亮激活态，词形显示原句 `token.text`，其余活用项保持上述固定顺序排在后面。
- 当活用词未提供 `token.formId` 时，默认以首项（动词与い形容词为 `dict`，な形容词为 `stem`）作为激活项。

#### 外部词典默认映射（纯函数 `lib/word-lookup.ts`）

| 音频语言 (`features.language`) | 译文语言 (`translationLocale`) | 默认外部词典 | URL 模板（`{q}` 为 `encodeURIComponent(entry.lemma)`） |
| --- | --- | --- | --- |
| `ja` | `zh-CN` | MOJi辞書 | `https://www.mojidict.com/searchText/{q}` |
| `ja` | `en` | Jisho | `https://jisho.org/search/{q}` |
| `ja` | `ja` | Weblio 国語辞典 | `https://www.weblio.jp/content/{q}` |
| `en` | `zh-CN` | 剑桥英汉词典 | `https://dictionary.cambridge.org/dictionary/english-chinese-simplified/{q}` |
| `en` | `ja` | Weblio 英和辞典 | `https://ejje.weblio.jp/content/{q}` |
| `en` | `en` | Cambridge Dictionary | `https://dictionary.cambridge.org/dictionary/english/{q}` |
| 其他 / 缺省 | 任意 | Wiktionary | `https://en.wiktionary.org/wiki/{q}` |

#### 状态与关闭规则

满足以下任一条件时，清空选中语块并关闭查词弹窗：
1. 再次点击当前已选中的同一语块；
2. 点击弹窗外部区域或弹窗右上角关闭按钮 `[×]`；
3. 按下键盘 `Escape`；
4. 单句精听页切换句子（`index` 变化）或退出精听页（`listeningOpen` 变为 `false`）；
5. 垂直切卡（`isActive` 变为 `false` 或 `feedId` 变化）；
6. 原译文视图切回任务视图，或触发「重新播放并练习」。

点选语块不中断、不暂停当前音频播放。

### 6.4 手势隔离规范

壳层（`components/feed.tsx`）通过顶层 `onPointerDown` / `onPointerMove` / `onPointerUp` 识别手势：位移达到 `AXIS_PX = 8` 时锁定 `x` 或 `y` 轴，横向位移达到 `48px` 时由 `swipeTarget`（`lib/shell-swipe.ts`）切换账号页或精听页；纵向由原生 `scroll-snap` 切换 Feed 卡片。

点词交互与壳层手势的隔离规则：

1. **禁止拖选划词**：`TokenizedLine` 容器应用 `user-select: none; -webkit-user-select: none; -webkit-touch-callout: none`。
2. **原文区滑动透传**：语块 `onPointerDown` 不调用 `stopPropagation()`。在原文区域起手的水平左右滑与垂直上下滑均由壳层正常接管。
3. **滑动不误触点词**：语块记录 `pointerdown` 起点 `(x, y)`，`click` 时若指针移动距离 `>= AXIS_PX`（8px），视为滑动手势并忽略本次点击。
4. **弹窗与活用标签条消费横向手势**：`WordLookupPopup` 面板及第 2 行横向可拖动活用标签条（`overflow-x: auto; overscroll-behavior-x: contain; touch-action: pan-x`）对 `onPointerDown` / `onPointerMove` 调用 `stopPropagation()`，横向拖动浏览活用表时不会误触 `lib/shell-swipe.ts` 切换账号页或精听页。

---

## 7. 完整日语示例

目标句：`冬になると、道や木のえだに雪がつもって、とてもふしぎで、きれいなけしきになります。`

以下 `upsert_card` 载荷片段完整展示一词一条与语境排序：
- `ni` 仅一个词条（含 2 个义项），`冬に` 与 `けしきに` 使用 `senseIndex: 0`（变化结果），`えだに` 使用 `senseIndex: 1`（附着场所）；
- `naru` 仅一个词条（含 2 个义项），`なる` 使用 `formId: "dict", senseIndex: 1`（到了某季节/时间），`なります` 使用 `formId: "masu", senseIndex: 0`（变成，成为）；
- 活用词 `つもって`（`v5r`, `formId: "te"`）、`ふしぎで`（`adj-na`, `formId: "de"`）、`きれいな`（`adj-na`, `formId: "na"`）由前端确定性生成完整活用表；
- 标点（无 `ref`）与显式关闭点击的高频助词 `の`（`clickable: false`）不可点击；
- 全部义项为纯词典短语，无自由文本教学旁白。

```json
{
  "externalId": "ja-winter-snow-01",
  "visibility": "private",
  "tags": ["n5-shadowing"],
  "templateId": "composite",
  "templateVersion": 1,
  "audioAssetId": "00000000-0000-4000-8000-000000000001",
  "features": {
    "language": "ja",
    "level": "A1",
    "proficiency": "N5"
  },
  "data": {
    "title": {
      "en": "Snowy Winter Scenery",
      "zh-CN": "冬日雪景",
      "ja": "冬の雪景色"
    },
    "presentation": {
      "kind": "brief",
      "summary": {
        "en": "A short description of a snowy winter scene.",
        "zh-CN": "一段描写冬日雪景的短文。",
        "ja": "冬の雪景色を描写する短い文です。"
      }
    },
    "tasks": []
  },
  "transcript": [
    {
      "speaker": {
        "en": "Narrator",
        "zh-CN": "旁白",
        "ja": "ナレーター"
      },
      "line": "冬になると、道や木のえだに雪がつもって、とてもふしぎで、きれいなけしきになります。",
      "translation": {
        "en": "When winter comes, snow piles up on the roads and tree branches, creating a very mysterious and beautiful scene.",
        "zh-CN": "一到冬天，道路和树枝上都会积起雪来，变成非常奇妙而美丽的景色。",
        "ja": "冬が来ると、道や木の枝に雪が積もり、とても不思議で美しい景色に変わります。"
      },
      "terms": [],
      "startMs": 0,
      "endMs": 6800,
      "tokens": [
        { "text": "冬", "ref": "fuyu" },
        { "text": "に", "ref": "ni", "senseIndex": 0 },
        { "text": "なる", "ref": "naru", "formId": "dict", "senseIndex": 1 },
        { "text": "と", "ref": "to", "senseIndex": 0 },
        { "text": "、" },
        { "text": "道", "ref": "michi" },
        { "text": "や", "ref": "ya" },
        { "text": "木", "ref": "ki" },
        { "text": "の", "ref": "no", "clickable": false },
        { "text": "えだ", "ref": "eda" },
        { "text": "に", "ref": "ni", "senseIndex": 1 },
        { "text": "雪", "ref": "yuki" },
        { "text": "が", "ref": "ga" },
        { "text": "つもって", "ref": "tsumoru", "formId": "te", "senseIndex": 0 },
        { "text": "、" },
        { "text": "とても", "ref": "totemo" },
        { "text": "ふしぎで", "ref": "fushigi", "formId": "de" },
        { "text": "、" },
        { "text": "きれいな", "ref": "kirei", "formId": "na", "senseIndex": 0 },
        { "text": "けしき", "ref": "keshiki" },
        { "text": "に", "ref": "ni", "senseIndex": 0 },
        { "text": "なります", "ref": "naru", "formId": "masu", "senseIndex": 0 },
        { "text": "。" }
      ]
    }
  ],
  "glossary": {
    "fuyu": {
      "lemma": "冬",
      "reading": "ふゆ",
      "pos": "n",
      "senses": [
        { "en": "winter", "zh-CN": "冬天，冬季", "ja": "冬" }
      ]
    },
    "ni": {
      "lemma": "に",
      "reading": "に",
      "pos": "prt",
      "senses": [
        { "en": "into; to (result of change)", "zh-CN": "（变化的结果、到达的状态）", "ja": "変化の結果・到達点" },
        { "en": "on; at; in (location of attachment or existence)", "zh-CN": "在……上（附着、存在场所）", "ja": "存在・付着の場所" },
        { "en": "at; on (point in time)", "zh-CN": "在（时间点）", "ja": "時点・時" }
      ]
    },
    "naru": {
      "lemma": "なる",
      "reading": "なる",
      "pos": "v5r",
      "senses": [
        { "en": "to become; to turn into", "zh-CN": "变成，成为", "ja": "ある状態に変わる" },
        { "en": "to arrive; to reach (a time or season)", "zh-CN": "到了（季节、时间）", "ja": "時期・季節が来る" },
        { "en": "to consist of; to amount to", "zh-CN": "构成，合计为", "ja": "成り立つ・達する" }
      ]
    },
    "to": {
      "lemma": "と",
      "reading": "と",
      "pos": "prt",
      "senses": [
        { "en": "when; whenever (natural consequence)", "zh-CN": "一……就……（恒常条件）", "ja": "条件・必然の結果" },
        { "en": "and; with", "zh-CN": "和，与", "ja": "並列・共同の相手" }
      ]
    },
    "michi": {
      "lemma": "道",
      "reading": "みち",
      "pos": "n",
      "senses": [
        { "en": "road; path; street", "zh-CN": "道路，路", "ja": "道路・通路" },
        { "en": "way; course; field", "zh-CN": "途径，道理", "ja": "方法・専門の道" }
      ]
    },
    "ya": {
      "lemma": "や",
      "reading": "や",
      "pos": "prt",
      "senses": [
        { "en": "and; such things as (non-exhaustive)", "zh-CN": "和，以及（不完全列举）", "ja": "例示の並列" }
      ]
    },
    "ki": {
      "lemma": "木",
      "reading": "き",
      "pos": "n",
      "senses": [
        { "en": "tree", "zh-CN": "树，树木", "ja": "樹木" },
        { "en": "wood; timber", "zh-CN": "木材，木头", "ja": "木材" }
      ]
    },
    "no": {
      "lemma": "の",
      "reading": "の",
      "pos": "prt",
      "senses": [
        { "en": "of (possessive / attributive)", "zh-CN": "的（所属、修饰）", "ja": "所有・修飾" }
      ]
    },
    "eda": {
      "lemma": "枝",
      "reading": "えだ",
      "pos": "n",
      "senses": [
        { "en": "branch; bough; twig", "zh-CN": "树枝，枝条", "ja": "木の枝" }
      ]
    },
    "yuki": {
      "lemma": "雪",
      "reading": "ゆき",
      "pos": "n",
      "senses": [
        { "en": "snow", "zh-CN": "雪", "ja": "雪" }
      ]
    },
    "ga": {
      "lemma": "が",
      "reading": "が",
      "pos": "prt",
      "senses": [
        { "en": "subject marker", "zh-CN": "（主语助词）", "ja": "主格" },
        { "en": "but; although", "zh-CN": "但是，然而", "ja": "逆接" }
      ]
    },
    "tsumoru": {
      "lemma": "積もる",
      "reading": "つもる",
      "pos": "v5r",
      "senses": [
        { "en": "to pile up; to accumulate (snow, dust)", "zh-CN": "堆积，积聚", "ja": "重なってたまる" },
        { "en": "to build up (feelings, worries)", "zh-CN": "积累，累积", "ja": "思いなどがたまる" }
      ]
    },
    "totemo": {
      "lemma": "とても",
      "reading": "とても",
      "pos": "adv",
      "senses": [
        { "en": "very; exceedingly", "zh-CN": "非常，很", "ja": "非常に・たいへん" },
        { "en": "(not) at all; by no means", "zh-CN": "无论如何也（不）", "ja": "どうしても（〜ない）" }
      ]
    },
    "fushigi": {
      "lemma": "不思議",
      "reading": "ふしぎ",
      "pos": "adj-na",
      "senses": [
        { "en": "mysterious; wondrous; strange", "zh-CN": "奇妙的，不可思议的", "ja": "神秘的・奇妙な様子" }
      ]
    },
    "kirei": {
      "lemma": "綺麗",
      "reading": "きれい",
      "pos": "adj-na",
      "senses": [
        { "en": "beautiful; pretty; lovely", "zh-CN": "美丽的，漂亮的", "ja": "美しい" },
        { "en": "clean; tidy; neat", "zh-CN": "干净的，整洁的", "ja": "清潔・整っている" }
      ]
    },
    "keshiki": {
      "lemma": "景色",
      "reading": "けしき",
      "pos": "n",
      "senses": [
        { "en": "scenery; landscape; view", "zh-CN": "景色，风景", "ja": "眺め・風景" }
      ]
    }
  }
}
```

---

## 8. 测试与分期实施清单

### 8.1 分期范围

| 阶段 | 目标故事 | 交付物 |
| --- | --- | --- |
| Phase 1 | 故事 1、2、3、6 + `get_card` 基础能力 | 1. `database/009_word_glossary.sql`<br>2. `lib/feed-types.ts`、`lib/template-schemas.ts`、`lib/mcp-contract.ts`（含 `get_card` 与 `glossary`/`tokens` 校验）<br>3. `lib/published-item.ts`、`lib/pool-snapshot.ts`、`lib/card-instance.ts`、`lib/word-lookup.ts`、`lib/word-conjugation.ts`<br>4. `worker/src/cards.ts`、`worker/src/mcp.ts`（`upsert_card` 扩展 + `get_card` + `listenfeed://templates`）<br>5. `components/tokenized-line.tsx`、`components/word-lookup-popup.tsx`，接入 `presentations.tsx` 与 `listening-sheet.tsx`<br>6. 更新 `docs/mcp.md`，并以第 7 节日语样例端到端验证 |
| Phase 2 | 故事 4、故事 5 | 1. Step A：前端当前池内存词条索引（查词弹窗展示同池其他卡片原声例句并支持直播 `startMs`–`endMs`）<br>2. Step B：`database/010_vocab_index.sql`（`vocab_entries` + `vocab_occurrences`），在 `upsert_card` / `archive_card` 同步维护，并扩展跨分页素材词表查询接口<br>3. 故事 5 Agent 批量/单句微调工作流：结合 `get_card` 与素材词表查询，支持自然语言合并固定搭配、开关助词点击、调整义项及为存量旧卡补标 |

### 8.2 验证与测试矩阵

| 层级 | 测试对象 | 必测用例 |
| --- | --- | --- |
| 契约单测 | `lib/mcp-contract.ts`、`lib/template-schemas.ts` | 1. 正常 `glossary` + `transcript[].tokens` + `blocks[].tokens` 通过校验<br>2. 拼合不等于原句（漏字、改字、少标点、少空格）被拒绝并返回精确 `path`<br>3. 悬空 `ref`、无 `ref` 但带 `senseIndex` / `formId` / `clickable: true` 被拒绝<br>4. `senseIndex` 为负数、非整数或 `>= senses.length` 被拒绝<br>5. `formId` 不属于 `pos` 允许枚举且未出现在 `forms[].id` 中时被拒绝<br>6. 非法 `pos` 枚举、空 `lemma`、空 `senses`、非法 `LocalizedText` 语言键被拒绝<br>7. `data + transcript + glossary` 超 256 KB 返回 `PAYLOAD_TOO_LARGE`<br>8. `get_card` 入参校验（合法/非法 `externalId` 与 `visibility`） |
| 活用与投影单测 | `lib/word-conjugation.ts`、`lib/word-lookup.ts`、`lib/published-item.ts`、`lib/pool-snapshot.ts` | 1. 五段各行（`v5u`–`v5r`）、一段（`v1`）、カ变（`vk`）、サ变（`vs`）、い形容词（`adj-i`）、な形容词（`adj-na`）按内置固定顺序生成正确活用表<br>2. 不规则特例（`行く`、`ある`、`くださる`、`いい / 良い`、`来る`、`する`）与 `forms` 覆盖生效<br>3. `senseIndex` 置顶排序逻辑（选中项置顶为第 1 条，其余项保持原相对顺序）<br>4. `isTokenClickable`、`canonicalGlossaryKey` 及外部词典 URL 映射与编码<br>5. 有/无 `glossary` 与 `tokens` 的卡片投影到快照（旧卡不输出多余空字段） |
| Worker 集成 | `worker/src/cards.ts`、`worker/src/mcp.ts` | 1. `upsert_card` 写入并重写 R2 快照后，`get_card` 读回完整一致载荷（含 `audioAssetId`、`tags`、`tokens`、`glossary`）<br>2. `get_card` 对私人池跨用户访问返回 `NOT_FOUND`，缺 `private:read` 返回 `FORBIDDEN_SCOPE`<br>3. `resources/read` 读取 `listenfeed://templates` 返回 `wordLookup` 契约与 `PosCode` / `FormId` 枚举 |
| 前端组件与交互 | `TokenizedLine`、`WordLookupPopup`、`presentations.tsx`、`listening-sheet.tsx` | 1. 未点击时可点击语块无下划线/虚线/底色；点击后高亮并在卡片内叠加显示弹窗，不推挤原文排版<br>2. 第 1 行正确显示原型、读音（与原型不同时）、标准词性标签与关闭按钮<br>3. 第 2 行仅对活用词渲染：第 1 个标签高亮显示 `formId` 与原句表层词，其余活用按固定顺序横向排列可拖动，非活用词不渲染此行<br>4. 第 3 块将 `senses[senseIndex ?? 0]` 置顶高亮为第 1 条，其余义项保持原顺序次级展示<br>5. 切换 `translationLocale`（`zh-CN / en / ja`）后词性标签、活用名、释义与默认外部词典同步更新<br>6. 横向拖动活用标签条不触发 `lib/shell-swipe.ts` 左右滑；原文区位移 `>= 8px` 滑动不误触点词且左右/上下滑正常<br>7. 点击弹窗外、关闭按钮、同一语块、按 `Escape`、切句、切卡、切回任务视图均关闭弹窗；未解锁态与答题区不启用 |
