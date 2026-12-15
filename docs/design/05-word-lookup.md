# 05 · 点词讲解（Word Lookup）设计规范与系统架构

点词讲解是面向听力与阅读理解的上下文点词学习辅助能力。协议语言无关，Phase 1 以日语（`ja`）作为核心验证语言。解释文案跟随用户的译文语言设置（`translationLocale`，支持 `zh-CN` / `en` / `ja`），按 `translationLocale → en → 首个可用值` 回退。

## 核心场景（用户故事）

| 编号 | 场景 | 交付阶段 |
| --- | --- | --- |
| 故事 1 | 在已解锁原译文视图或单句精听页中，点击任意预切分语块，查看贴合本句语境的原型、读音、变形说明与释义 | Phase 1 |
| 故事 2 | 切换账号页的译文语言（`translationLocale`）后，解释浮层中的词性、变形说明、释义与补充说明同步切换 | Phase 1 |
| 故事 3 | 在解释浮层中点击外部词典按钮，以原型词（`lemma`）打开外部完整词典查更多义项与例句 | Phase 1 |
| 故事 4 | 在解释浮层中查看该词在自己素材库其他卡片里的原声例句，并播放对应 `startMs`–`endMs` 音频片断 | Phase 2 |
| 故事 5 | 通过自然语言对话让 Agent 调用 MCP 读回并微调某句切分（合并固定搭配、关闭助词点击、修改释义）或为存量旧卡补标 | Phase 2（`get_card` 在 Phase 1 就绪） |
| 故事 6 | Agent 制卡时随卡写入语块与卡级词表，程序执行拼合守恒与引用校验，存量无标注卡片保持纯文本渲染 | Phase 1 |

---

## 1. 架构总览与 Agentic / 程序边界

点词讲解采用「生产期 Agentic 生成 + 运行期确定性静态渲染」架构。浏览器端不发起运行时分词或查词请求。

```text
内容生产期 / 对话微调期（Agentic 侧）
  Agent 读整句与上下文
    • 语境感知切分与教学粒度控制
    • 变形还原（surface → lemma）与同形消歧
    • 生成 en / zh-CN / ja 语境释义与变形说明
    • 对话式微调：get_card → 局部改写 → upsert_card
                    │
                    │  MCP POST /mcp
                    ▼
确定性系统（程序侧）
  ┌────────────────────────────────────────────────────────┐
  │ 1. 契约守卫（lib/mcp-contract.ts, template-schemas.ts）│
  │    • 拼合守恒：tokens.map(t => t.text).join("") === 原句│
  │    • 无悬空 ref / 带 form 必有 ref / LocalizedText 校验│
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
  │    • 点击高亮语块 + 底部解释浮层 + 手势隔离            │
  │    • 按 lemma 确定性拼接外部词典 URL                   │
  └────────────────────────────────────────────────────────┘
```

### 职责边界

| 维度 | Agentic 侧（内容生产期与对话微调期） | 程序侧（确定性系统） |
| --- | --- | --- |
| 语块切分 | 通读整句与上下文，按教学粒度切分（处理固定搭配、活用形、助词拆合） | 校验 `tokens.map(t => t.text).join("") === 原句`，拦截漏字、改字或标点偏移 |
| 原型与消歧 | 完成 `surface → lemma` 还原、纯假名还原汉字原型、同形词/助词消歧（如 `に` 表变化结果 vs 场所、`で` 表形容词中顿 vs 格助词） | 校验 `ref` 均命中卡级 `glossary`，`form` 仅出现在带 `ref` 的语块上 |
| 释义生成 | 生成贴合当前句语境的 `en / zh-CN / ja` 词性、变形说明、释义与可选补充 | 校验 `LocalizedText` 合法性；前端按 `translationLocale` 回退解析 |
| 外部词典 | 不维护词典链接 | 按 `(language, translationLocale, lemma)` 确定性拼接外链 URL |
| 存量与微调 | 按用户自然语言指令调整切分、关闭次要助词点击、改写释义、补标旧卡 | 提供 `get_card` 完整读回与 `upsert_card` 原子覆写 + 快照重建 |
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
| Phase 1 | 卡片内自包含（`feed_items.glossary` + `transcript_lines.tokens` + 快照内嵌） | 单张卡片内出现的词条，卡内复用去重 | 故事 1、2、3、6；零外部词库依赖；旧卡缺省完全兼容 |
| Phase 2 Step A | 前端内存索引（聚合当前已加载池快照中的 `glossary` 与 `transcript`） | 当前池已加载分页内的卡片 | 故事 4 轻量版：同池内跨卡原声例句跳转与片断回放，无需新增后端读接口 |
| Phase 2 Step B | Neon 素材词表索引表（`vocab_entries` + `vocab_occurrences`） | 用户或池内全部已发布卡片中真实出现过的词 | 故事 4 完整版（跨分页原声例句与 `startMs`–`endMs` 索引）与故事 5 风格一致性参考 |

---

## 3. 核心数据契约与校验规则

### 3.1 TypeScript 类型定义（`lib/feed-types.ts`）

```ts
export type TextToken = {
  /** 表层文本。整句所有 token.text 按顺序拼接必须精确等于原句。 */
  text: string;
  /** 指向卡级 glossary 的键；缺省时该语块不可点击（如标点、空格）。 */
  ref?: string;
  /** 是否允许点击。缺省时：有 ref 为 true，无 ref 为 false。显式 false 可保留标注但关闭点击。 */
  clickable?: boolean;
  /** 本句中的语法变形或用法说明；仅当存在 ref 时允许提供。 */
  form?: LocalizedText;
};

export type GlossaryEntry = {
  /** 原型词（辞书形），用于词头展示与外部词典查询。 */
  lemma: string;
  /** 读音（假名、音标、拼音等），可选。 */
  reading?: string;
  /** 词性标签，可选。 */
  pos?: LocalizedText;
  /** 贴合当前语境的简明释义，必填。 */
  gloss: LocalizedText;
  /** 补充说明（搭配、语气、辨析等），可选。 */
  note?: LocalizedText;
  /** 跨卡词条归一键，可选；缺省时由程序按 (language, lemma, reading) 推导。 */
  key?: string;
};

export type Glossary = Record<string, GlossaryEntry>;
```

挂载点：

| 位置 | 字段 | 说明 |
| --- | --- | --- |
| `PublishedItem` | `glossary?: Glossary` | 卡级词表。同卡高频词共用一个键；同形不同义建独立键（如 `ni_change`、`ni_loc`） |
| `TranscriptLine` | `tokens?: TextToken[]` | 句级语块列表。拼接结果必须等于 `line` |
| `composite@1` `data.presentation.blocks[]` | `tokens?: TextToken[]` | 块级语块列表（仅当卡片显式传入 `presentation.blocks` 时使用）。拼接结果必须等于 `text` |

### 3.2 `clickable` 与词条归一键默认规则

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
| `glossary` 类型 | 可选；传入时必须为普通对象，键名匹配 `^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$` | `INVALID_INPUT` | `glossary` / `glossary.<key>` |
| `GlossaryEntry.lemma` | 必填，非空字符串（`trim().length >= 1`） | `INVALID_INPUT` | `glossary.<key>.lemma` |
| `GlossaryEntry.reading` | 可选；传入时必须为非空字符串 | `INVALID_INPUT` | `glossary.<key>.reading` |
| `GlossaryEntry.pos` | 可选；合法 `LocalizedText`（允许 `en / zh-CN / ja`） | `INVALID_INPUT` | `glossary.<key>.pos` |
| `GlossaryEntry.gloss` | 必填；合法非空 `LocalizedText` | `INVALID_INPUT` | `glossary.<key>.gloss` |
| `GlossaryEntry.note` | 可选；合法 `LocalizedText` | `INVALID_INPUT` | `glossary.<key>.note` |
| `GlossaryEntry.key` | 可选；传入时必须为非空字符串，最长 160 字符 | `INVALID_INPUT` | `glossary.<key>.key` |
| `tokens` 容器 | 可选；传入时必须为非空数组（省略表示无语块标注） | `INVALID_INPUT` / `INVALID_TEMPLATE_DATA` | `transcript.<i>.tokens` / `data.presentation.blocks.<i>.tokens` |
| `TextToken.text` | 必填，`typeof text === "string" && text.length > 0`（允许纯空格 token，以支持英文等空格分隔语言） | `INVALID_INPUT` / `INVALID_TEMPLATE_DATA` | `transcript.<i>.tokens.<j>.text` |
| 拼合守恒 | `tokens.map(t => t.text).join("") === line`（对 `blocks` 为 `=== block.text`），逐码点精确相等 | `INVALID_INPUT` / `INVALID_TEMPLATE_DATA` | `transcript.<i>.tokens` / `data.presentation.blocks.<i>.tokens` |
| 无悬空 `ref` | `ref` 存在时必须为非空字符串且存在于卡级 `glossary` 中 | `INVALID_INPUT` / `INVALID_TEMPLATE_DATA` | `transcript.<i>.tokens.<j>.ref` |
| `clickable` 约束 | 存在时必须为 `boolean`；当无 `ref` 且 `clickable === true` 时拒绝 | `INVALID_INPUT` / `INVALID_TEMPLATE_DATA` | `transcript.<i>.tokens.<j>.clickable` |
| `form` 依赖 `ref` | `form` 存在时，同一 token 必须存在 `ref`，且 `form` 为合法 `LocalizedText` | `INVALID_INPUT` / `INVALID_TEMPLATE_DATA` | `transcript.<i>.tokens.<j>.form` |
| 单卡 JSON 上限 | `JSON.stringify({ data, transcript, glossary })` 的 UTF-8 字节数 `<= 256 * 1024`（`JSON_BYTE_LIMIT`） | `PAYLOAD_TOO_LARGE` | — |

说明：
- `composite@1` 的 `presentation.blocks[].tokens` 结构校验（元素类型、`text`、`clickable`、`form` 形态、拼合守恒）在 `lib/template-schemas.ts` 的 `normalizeBlock` 中完成；`blocks[].tokens[].ref` 与顶层 `glossary` 的跨字段引用校验在 `lib/mcp-contract.ts` 的 `parseUpsert` 中统一完成（与现有 `compositeEvidenceErrors` 模式一致）。
- 传入空的 `glossary: {}` 且无任何 token 引用时，规范化为 `undefined`，不占用快照与数据库存储。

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

`composite@1` 中若显式携带 `presentation.blocks[].tokens`，直接随现有 `feed_items.card_data jsonb` 持久化，不新增列。

### 4.2 读写与 R2 快照投影链路

| 模块 | 变更内容 |
| --- | --- |
| `worker/src/cards.ts`（`writeCard`） | `INSERT` / `UPDATE feed_items` 增加 `glossary = $...::jsonb`（无词表时存 `NULL`） |
| `worker/src/cards.ts`（`replaceChildren`） | `INSERT INTO transcript_lines` 增加 `tokens` 列（无语块时存 `NULL`） |
| `lib/published-item.ts`（`FEED_ITEM_SELECT`） | 查询 `fi.glossary`；`transcript_lines` 子查询追加 `'tokens', t.tokens` |
| `lib/published-item.ts`（`toPublishableItem`） | 非空 `glossary` 映射到 `PublishableItem.glossary`；`normalizeTranscriptRows` 在 `row.tokens` 为非空数组时写入 `line.tokens` |
| `lib/pool-snapshot.ts`（`snapshotItem`） | 仅当 `item.glossary` 非空时在输出对象中包含 `glossary` 字段，旧卡快照字节零增加 |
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
  sample_pos jsonb,
  sample_gloss jsonb NOT NULL,
  sample_note jsonb,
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
  form jsonb,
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
- `archive_card` 归档卡片时，删除该卡在 `vocab_occurrences` 中的记录；`occurrence_count` 归零的词条可同步清理或保留为 0。

---

## 5. MCP 工具与资源扩展

MCP `tools/list` 工具总数由 8 个扩展为 9 个（新增 `get_card`），`upsert_card` 扩展入参，`listenfeed://templates` 补充点词契约。

### 5.1 扩展 `upsert_card`

新增可选字段（均向后兼容）：

| 参数路径 | 类型 | 说明 |
| --- | --- | --- |
| `glossary` | `Record<string, GlossaryEntry>` | 可选。卡级词表 |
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
  "externalId": "jp-winter-snow-01",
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
      "endMs": 6200,
      "tokens": [ "..." ]
    }
  ],
  "glossary": { "...": "..." },
  "features": { "language": "ja", "level": "A1", "proficiency": "N5" },
  "source": { "kind": "agent", "agent": "cursor-card-maker" }
}
```

说明：
- 返回字段与 `upsert_card` 入参对齐。Agent 微调单句切分、关闭某助词点击或修改某词释义时，只需修改局部 `tokens` / `glossary` 后连同原 `audioAssetId`、`tags`、`data`、`transcript` 回传 `upsert_card`。
- 卡片不存在或不属于当前用户私人池时返回错误码 `NOT_FOUND`。
- 卡片 `status` 为 `reviewing` 或 `archived` 时同样可读回，便于审核前修改或恢复前检查。

### 5.3 更新 `listenfeed://templates` 资源

`lib/template-schemas.ts` 的 `templateCatalog()` 新增顶层 `wordLookup` 节点，向 Agent 声明：
- `TextToken` 与 `GlossaryEntry` Schema；
- 拼合守恒规则（`tokens.map(t => t.text).join("") === line`）；
- `clickable` 缺省与显式 `false` 规则；
- 同卡复用与同形消歧的键命名约定；
- 多语释义遵循 `en / zh-CN / ja` 规范；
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

说明：在 `composite-template.tsx` 的 `resolveTranscriptLines` 中，若未显式提供 `presentation.blocks`，复用 `transcript` 时同步带入 `item.tokens` 到 `PresentationBlock.tokens`；若显式提供了 `presentation.blocks`，则直接使用 `block.tokens`。

### 6.2 视觉与排版规范

- **未点击态（静默排版）**：可点击语块与不可点击语块在字重、字色、行高、字间距上完全一致，不添加下划线、虚线、边框或底色提示，保持纯阅读视觉。
- **选中态**：点击可点击语块后，仅当前选中语块显示轻柔高亮底色（半透明主题色背景与微小圆角），不引起文本重排或行高跳动。
- **行内实现**：共用组件 `TokenizedLine`（建议路径 `components/tokenized-line.tsx`）将 `tokens` 依次渲染在 `<p className="sentence-line">` 内：
  - 不可点击 token 渲染为纯文本节点；
  - 可点击 token 渲染为行内交互元素（`<button type="button" className="word-token">` 重置为 `display: inline; padding: 0; border: 0; background: none; font: inherit; color: inherit; text-align: inherit`，聚焦时提供 `:focus-visible` 轮廓以支持键盘可达性）。

### 6.3 解释浮层（`WordLookupSheet`）

点击可点击语块后，在视口底部弹出解释浮层（组件路径 `components/word-lookup-sheet.tsx`）：

```text
┌──────────────────────────────────────────────────────────┐
│ 原文区（保持可见，当前语块高亮）                          │
│ 冬になると、道や木のえだに雪が[つもって]、とてもふしぎで… │
├──────────────────────────────────────────────────────────┤
│ ┌──────────────────────────────────────────────────────┐ │
│ │ つもって → 積もる（つもる）   [五段动词]         [×] │ │
│ │ 变形：动词て形（表动作继起、连接后句）               │ │
│ │ 堆积，积聚（常指雪、灰尘等层层落积）                 │ │
│ │ 补充：自动词，常与「雪が」「ほこりが」搭配。         │ │
│ │                                                      │ │
│ │ [在 MOJi辞書 查看「積もる」 ↗]                       │ │
│ └──────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────┘
```

#### 字段展示规则（全部文本按 `translationLocale` 调用 `resolveLocalizedText` 解析）

| 元素 | 数据来源 | 展示规则 |
| --- | --- | --- |
| 词头 | `token.text`、`entry.lemma`、`entry.reading` | `token.text !== entry.lemma` 时显示 `{token.text} → {entry.lemma}`；相同时显示 `{entry.lemma}`。存在 `entry.reading` 且与 `entry.lemma` 不同时追加 `（{entry.reading}）` |
| 词性标签 | `entry.pos` | 存在非空解析值时以徽章显示 |
| 变形说明 | `token.form` | 存在非空解析值时显示于释义上方 |
| 语境释义 | `entry.gloss` | 必填主文案 |
| 补充说明 | `entry.note` | 存在非空解析值时以次级字色显示 |
| 外部词典外链 | `entry.lemma` + `language` + `translationLocale` | 新标签页打开（`target="_blank" rel="noopener noreferrer"`），查询词使用 `encodeURIComponent(entry.lemma)` |
| 原声例句区（Phase 2） | 同 `canonicalGlossaryKey` 的其他卡片出现记录 | 列出素材标题与例句，点击播放对应 `startMs`–`endMs` |

#### 外部词典默认映射（程序确定性拼接，纯函数位于 `lib/word-lookup.ts`）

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

满足以下任一条件时，清空选中语块并关闭解释浮层：
1. 再次点击当前已选中的同一语块；
2. 点击浮层外空白区域或浮层右上角关闭按钮；
3. 按下键盘 `Escape`；
4. 单句精听页切换句子（`index` 变化）或退出精听页（`listeningOpen` 变为 `false`）；
5. 垂直切卡（`isActive` 变为 `false` 或 `feedId` 变化）；
6. 原译文视图切回任务视图，或触发「重新播放并练习」。

点选语块不中断、不强制暂停当前音频播放。

### 6.4 手势隔离规范

壳层（`components/feed.tsx`）通过顶层 `onPointerDown` / `onPointerMove` / `onPointerUp` 识别手势：位移达到 `AXIS_PX = 8` 时锁定 `x` 或 `y` 轴，横向位移达到 `48px` 时由 `swipeTarget`（`lib/shell-swipe.ts`）切换账号页或精听页；纵向由原生 `scroll-snap` 切换 Feed 卡片。

点词交互必须与壳层手势共存且互不干扰：

1. **禁止拖选划词**：`TokenizedLine` 容器应用 `user-select: none; -webkit-user-select: none; -webkit-touch-callout: none`，避免移动端长按或滑动呼出系统文字选择菜单。
2. **滑动不拦截**：语块 `onPointerDown` 不调用 `stopPropagation()`。用户在原文区域起手的水平左右滑与垂直上下滑均由壳层正常接管。
3. **滑动不误触点击**：语块记录 `pointerdown` 起点 `(x, y)`，在 `click` 时若本次指针移动距离 `>= AXIS_PX`（8px），视为滑动手势而非点选，忽略此次点击。
4. **浮层区域隔离**：解释浮层面板自身对 `onPointerDown` 调用 `stopPropagation()`，防止在浮层内滑动或点外链时触发壳层左右滑；点击浮层外部的非语块区域先关闭浮层，不影响后续滑动。

---

## 7. 完整日语示例

目标句：`冬になると、道や木のえだに雪がつもって、とてもふしぎで、きれいなけしきになります。`

以下为 `upsert_card` 载荷片段，涵盖：
- 纯假名书写还原汉字原型（`えだ → 枝`、`つもって → 積もる`、`ふしぎ → 不思議`、`きれいな → 綺麗`、`けしき → 景色`）；
- 活用变形与 `form` 说明（`なると → なる`、`つもって → 積もる`、`きれいな → 綺麗`、`なります → なる`）；
- 同卡高频词复用（`naru`、`ni_change` 均在句中出现两次并共享词条）；
- 同形异义消歧（`ni_change` 表变化结果 vs `ni_loc` 表附着场所；`de_te` 表な形容词中顿而非格助词）；
- 不可点标点（无 `ref`）与显式关闭点击的次要助词（`の` 设 `clickable: false`）。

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
        { "text": "に", "ref": "ni_change" },
        {
          "text": "なると",
          "ref": "naru",
          "form": {
            "en": "Conditional form (〜と): whenever / once it becomes",
            "zh-CN": "动词と条件形（一到……就……）",
            "ja": "動詞の「と」条件形（〜になると決まって）"
          }
        },
        { "text": "、" },
        { "text": "道", "ref": "michi" },
        { "text": "や", "ref": "ya" },
        { "text": "木", "ref": "ki" },
        { "text": "の", "ref": "no", "clickable": false },
        { "text": "えだ", "ref": "eda" },
        { "text": "に", "ref": "ni_loc" },
        { "text": "雪", "ref": "yuki" },
        { "text": "が", "ref": "ga" },
        {
          "text": "つもって",
          "ref": "tsumoru",
          "form": {
            "en": "Te-form (て形) linking to the next clause",
            "zh-CN": "动词て形（表动作继起、连接后句）",
            "ja": "動詞のて形（前の状態から次の文へつなぐ）"
          }
        },
        { "text": "、" },
        { "text": "とても", "ref": "totemo" },
        { "text": "ふしぎ", "ref": "fushigi" },
        {
          "text": "で",
          "ref": "de_te",
          "form": {
            "en": "Conjunctive form of na-adjective (not the location particle で)",
            "zh-CN": "な形容词中顿形「で」（非格助词「で」）",
            "ja": "な形容詞の中止形「で」（格助詞ではない）"
          }
        },
        { "text": "、" },
        {
          "text": "きれいな",
          "ref": "kirei",
          "form": {
            "en": "Attributive form (連体形) modifying a noun",
            "zh-CN": "な形容词连体形（修饰后接名词）",
            "ja": "な形容詞の連体形（後ろの名詞を修飾）"
          }
        },
        { "text": "けしき", "ref": "keshiki" },
        { "text": "に", "ref": "ni_change" },
        {
          "text": "なります",
          "ref": "naru",
          "form": {
            "en": "Polite non-past form (ます形)",
            "zh-CN": "动词ます形（敬体肯定）",
            "ja": "動詞のます形（丁寧体）"
          }
        },
        { "text": "。" }
      ]
    }
  ],
  "glossary": {
    "fuyu": {
      "lemma": "冬",
      "reading": "ふゆ",
      "pos": { "en": "noun", "zh-CN": "名词", "ja": "名詞" },
      "gloss": { "en": "winter", "zh-CN": "冬天，冬季", "ja": "四季の一つ。最も寒い季節" }
    },
    "ni_change": {
      "lemma": "に",
      "reading": "に",
      "pos": { "en": "particle", "zh-CN": "格助词", "ja": "格助詞" },
      "gloss": {
        "en": "marks the result or state of a change (used with なる)",
        "zh-CN": "表示变化的结果或到达的季节/状态（常与「なる」搭配）",
        "ja": "変化の結果や到達した状態を表す（「〜になる」の形）"
      }
    },
    "naru": {
      "lemma": "なる",
      "reading": "なる",
      "pos": { "en": "verb (godan)", "zh-CN": "五段动词", "ja": "五段動詞" },
      "gloss": {
        "en": "to become; to arrive (of a season or time)",
        "zh-CN": "变成，成为；到了（某季节/时间）",
        "ja": "ある状態に変わる。季節や時期が来る"
      }
    },
    "michi": {
      "lemma": "道",
      "reading": "みち",
      "pos": { "en": "noun", "zh-CN": "名词", "ja": "名詞" },
      "gloss": { "en": "road; path; street", "zh-CN": "道路，小路", "ja": "人や車が通るところ" }
    },
    "ya": {
      "lemma": "や",
      "reading": "や",
      "pos": { "en": "particle", "zh-CN": "并列助词", "ja": "並列助詞" },
      "gloss": {
        "en": "and (non-exhaustive list, e.g. A and B among others)",
        "zh-CN": "和、以及（不完全列举）",
        "ja": "例を挙げて並べる（〜など）"
      }
    },
    "ki": {
      "lemma": "木",
      "reading": "き",
      "pos": { "en": "noun", "zh-CN": "名词", "ja": "名詞" },
      "gloss": { "en": "tree", "zh-CN": "树，树木", "ja": "樹木" }
    },
    "no": {
      "lemma": "の",
      "reading": "の",
      "pos": { "en": "particle", "zh-CN": "格助词", "ja": "格助詞" },
      "gloss": { "en": "of (possessive / modifying noun)", "zh-CN": "的（连接名词表所属或修饰）", "ja": "名詞どうしをつなぐ" }
    },
    "eda": {
      "lemma": "枝",
      "reading": "えだ",
      "pos": { "en": "noun", "zh-CN": "名词", "ja": "名詞" },
      "gloss": { "en": "branch; twig", "zh-CN": "树枝", "ja": "木の幹から分かれ出た部分" }
    },
    "ni_loc": {
      "lemma": "に",
      "reading": "に",
      "pos": { "en": "particle", "zh-CN": "格助词", "ja": "格助詞" },
      "gloss": {
        "en": "on / onto (marks the surface where something accumulates)",
        "zh-CN": "在……上（表示雪附着、堆积的场所）",
        "ja": "物が着く・積もる場所を表す"
      }
    },
    "yuki": {
      "lemma": "雪",
      "reading": "ゆき",
      "pos": { "en": "noun", "zh-CN": "名词", "ja": "名詞" },
      "gloss": { "en": "snow", "zh-CN": "雪", "ja": "空から降る白い氷の結晶" }
    },
    "ga": {
      "lemma": "が",
      "reading": "が",
      "pos": { "en": "particle", "zh-CN": "格助词", "ja": "格助詞" },
      "gloss": { "en": "marks the grammatical subject", "zh-CN": "提示主语（自然现象的主体）", "ja": "動作や状態の主体を表す" }
    },
    "tsumoru": {
      "lemma": "積もる",
      "reading": "つもる",
      "pos": { "en": "verb (godan)", "zh-CN": "五段动词", "ja": "五段動詞" },
      "gloss": {
        "en": "to pile up; to accumulate (snow, dust, etc.)",
        "zh-CN": "堆积，积聚（常指雪、灰尘等层层落积）",
        "ja": "雪やほこりなどが重なってたまる"
      },
      "note": {
        "en": "Intransitive verb; commonly paired with 雪が (snow piles up).",
        "zh-CN": "自动词，常与「雪が」「ほこりが」搭配。",
        "ja": "自動詞。「雪が積もる」のように使う。"
      }
    },
    "totemo": {
      "lemma": "とても",
      "reading": "とても",
      "pos": { "en": "adverb", "zh-CN": "副词", "ja": "副詞" },
      "gloss": { "en": "very; really", "zh-CN": "非常，很", "ja": "程度がはなはだしい様子" }
    },
    "fushigi": {
      "lemma": "不思議",
      "reading": "ふしぎ",
      "pos": { "en": "na-adjective", "zh-CN": "な形容词", "ja": "な形容詞" },
      "gloss": {
        "en": "mysterious; wondrous; magical",
        "zh-CN": "奇妙的，不可思议的",
        "ja": "理由がわからず、珍しい・神秘的な様子"
      }
    },
    "de_te": {
      "lemma": "だ",
      "reading": "だ",
      "pos": { "en": "auxiliary (te-form)", "zh-CN": "助动词（中顿形）", "ja": "助動詞（中止形）" },
      "gloss": {
        "en": "and (connects two na-adjectives: ふしぎで、きれいな)",
        "zh-CN": "既……又……（连接并列的な形容词）",
        "ja": "な形容詞を並べて後ろへつなぐ形"
      },
      "note": {
        "en": "Here で is the conjunctive form of だ after ふしぎ, not the location/means particle で.",
        "zh-CN": "此处「で」接在な形容词「ふしぎ」后表并列中顿，区别于表示场所或手段的格助词「で」。",
        "ja": "場所・手段の格助詞「で」ではなく、な形容詞の中止形。"
      }
    },
    "kirei": {
      "lemma": "綺麗",
      "reading": "きれい",
      "pos": { "en": "na-adjective", "zh-CN": "な形容词", "ja": "な形容詞" },
      "gloss": { "en": "beautiful; lovely; clean", "zh-CN": "美丽的，漂亮的", "ja": "見て美しい様子" },
      "note": {
        "en": "Ends in -い but conjugates as a na-adjective (きれいな + noun).",
        "zh-CN": "虽以「い」结尾但属于な形容词，修饰名词时用「きれいな」。",
        "ja": "「い」で終わるがな形容詞。名詞の前は「きれいな」。"
      }
    },
    "keshiki": {
      "lemma": "景色",
      "reading": "けしき",
      "pos": { "en": "noun", "zh-CN": "名词", "ja": "名詞" },
      "gloss": { "en": "scenery; view; landscape", "zh-CN": "景色，风景", "ja": "自然や街などの眺め" }
    }
  }
}
```

---

## 8. 测试与分期实施清单

### 8.1 分期范围

| 阶段 | 目标故事 | 交付物 |
| --- | --- | --- |
| Phase 1 | 故事 1、2、3、6 + `get_card` 基础能力 | 1. `database/009_word_glossary.sql`<br>2. `lib/feed-types.ts`、`lib/template-schemas.ts`、`lib/mcp-contract.ts`（含 `get_card` 与 `glossary`/`tokens` 校验）<br>3. `lib/published-item.ts`、`lib/pool-snapshot.ts`、`lib/card-instance.ts`、`lib/word-lookup.ts`<br>4. `worker/src/cards.ts`、`worker/src/mcp.ts`（`upsert_card` 扩展 + `get_card` + `listenfeed://templates`）<br>5. `components/tokenized-line.tsx`、`components/word-lookup-sheet.tsx`，接入 `presentations.tsx` 与 `listening-sheet.tsx`<br>6. 更新 `docs/mcp.md`，并以第 7 节日语样例端到端验证 |
| Phase 2 | 故事 4、故事 5 | 1. Step A：前端当前池内存词条索引（解释浮层展示同池其他卡片原声例句并支持直播 `startMs`–`endMs`）<br>2. Step B：`database/010_vocab_index.sql`（`vocab_entries` + `vocab_occurrences`），在 `upsert_card` / `archive_card` 同步维护，并扩展跨分页素材词表查询接口<br>3. 故事 5 Agent 批量/单句微调工作流：结合 `get_card` 与素材词表查询，支持自然语言合并固定搭配、开关助词点击、修改释义及为存量旧卡补标 |

### 8.2 验证与测试矩阵

| 层级 | 测试对象 | 必测用例 |
| --- | --- | --- |
| 契约单测 | `lib/mcp-contract.ts`、`lib/template-schemas.ts` | 1. 正常 `glossary` + `transcript[].tokens` + `blocks[].tokens` 通过校验<br>2. 拼合不等于原句（漏字、改字、少标点、少空格）被拒绝并返回精确 `path`<br>3. 悬空 `ref`、无 `ref` 但带 `form`、无 `ref` 但 `clickable: true` 被拒绝<br>4. 非法 `LocalizedText` 语言键、空 `lemma`、空 `gloss` 被拒绝<br>5. `data + transcript + glossary` 超 256 KB 返回 `PAYLOAD_TOO_LARGE`<br>6. `get_card` 入参校验（合法/非法 `externalId` 与 `visibility`） |
| 投影单测 | `lib/published-item.ts`、`lib/pool-snapshot.ts`、`lib/word-lookup.ts` | 1. 有 `glossary`/`tokens` 卡片完整投影到快照<br>2. 旧卡无 `glossary`/`tokens` 时快照不输出多余空字段<br>3. `isTokenClickable` 在 `clickable` 缺省/`true`/`false` 与 `ref` 缺失下的行为<br>4. `canonicalGlossaryKey` 对全角/半角 NFKC 与缺省 `reading` 的归一化结果<br>5. 外部词典 URL 按 `(language, translationLocale, lemma)` 正确编码与映射 |
| Worker 集成 | `worker/src/cards.ts`、`worker/src/mcp.ts` | 1. `upsert_card` 写入并重写 R2 快照后，`get_card` 读回完整一致载荷（含 `audioAssetId`、`tags`、`tokens`、`glossary`）<br>2. `get_card` 对私人池跨用户访问返回 `NOT_FOUND`，缺 `private:read` 返回 `FORBIDDEN_SCOPE`<br>3. `resources/read` 读取 `listenfeed://templates` 返回 `wordLookup` 契约说明 |
| 前端组件与交互 | `TokenizedLine`、`WordLookupSheet`、`presentations.tsx`、`listening-sheet.tsx` | 1. 未点击时可点击语块无下划线/虚线/底色；点击后高亮并弹出底部解释浮层<br>2. `token.text !== entry.lemma` 显示 `表层词 → 原型（读音）`，相同时显示 `原型（读音）`<br>3. 切换 `translationLocale`（`zh-CN / en / ja`）后浮层文案与默认外部词典同步更新<br>4. 再点同一词、点空白处、按 `Escape`、切句、切卡、切回任务视图均关闭浮层<br>5. 未解锁遮蔽态与答题区不渲染可点击语块；旧卡无 `tokens` 降级为纯文本<br>6. 手指位移 `>= 8px` 的水平/垂直滑动不触发点词，且左右滑切页与上下滑切卡正常 |
