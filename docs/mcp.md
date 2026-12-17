# MCP

端点 `POST /mcp`。协议 MCP `2025-03-26`，正文 JSON-RPC 2.0。

线上地址 `https://listenfeed-api.167581103a.workers.dev/mcp`。

```text
initialize
tools/list · resources/list · resources/read
        │
        ▼
create_pool
        │
        ▼
create_audio_upload ── PUT 音频 ──► R2
        │
        ▼
upsert_card ── status = published ──► 快照 latest.json
```

## 请求

`Content-Type: application/json`。`User-Agent` 为 `ListenFeed/1.0`。

`Accept` 含 `application/json` 时，响应为 JSON。`Accept` 只有 `text/event-stream` 时，响应为一条 SSE：`event: message`。

正文是一个对象。正文是数组时，HTTP 400，`code` 为 `INVALID_JSON`。

`jsonrpc` 不是 `"2.0"` 或缺少 `method` 时，JSON-RPC 错误 `-32600`。

方法名以 `notifications/` 开头时，HTTP 202，无正文。

| 方法 | 令牌 | 结果 |
| --- | --- | --- |
| `initialize` | 不需要 | `protocolVersion` `2025-03-26`，`serverInfo.name` `listenfeed`，`serverInfo.version` `0.1.0` |
| `ping` | 不需要 | `{}` |
| `tools/list` | 令牌 | 八个工具的名字、说明与 `inputSchema` |
| `resources/list` | 令牌 | `listenfeed://templates`，`listenfeed://pools` |
| `resources/read` | 令牌 | `params.uri` 对应的 JSON 文本 |
| `tools/call` | 令牌 | `params.name`，`params.arguments` |

未知方法：JSON-RPC 错误 `-32601`。

`/mcp` 不是 `POST` 时，HTTP 405，`code` 为 `METHOD_NOT_ALLOWED`。

## 令牌

`Authorization: Bearer lf_tok_…`。

`lf_ses_` 会话令牌调用 `/mcp` 时，HTTP 401，`code` 为 `UNAUTHORIZED`。

令牌无效、已吊销或已过期时，HTTP 401，`code` 为 `UNAUTHORIZED`。

范围：

| 范围 | 允许的调用 |
| --- | --- |
| `private:read` | 随令牌签发。读私人池 |
| `private:write` | `create_pool`（`private`）、`update_pool`（`private`）、`delete_pool`（`private`）、`create_audio_upload`（`private`）、`upsert_card`（`private`）、`publish_pool`（`private`）、`archive_card`（`private`） |
| `public:write` | `create_audio_upload`（`public`）、`upsert_card`（`public`） |
| `public:publish` | `create_pool`（`public`）、`update_pool`（`public`）、`delete_pool`（`public`）、`publish_pool`（`public`）、`archive_card`（`public`）。`upsert_card` 在 `public` 且 `autoPublish` 为真时发布快照 |

缺少所需范围时，工具结果 `isError` 为真，`code` 为 `FORBIDDEN_SCOPE`。

`list_pools` 与 `resources/read`（`listenfeed://pools`）返回全部公共池，以及该令牌用户的私人池。

## 工具结果

成功：HTTP 200。

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "result": {
    "content": [{ "type": "text", "text": "{...}" }],
    "isError": false
  }
}
```

`text` 是工具返回值的 JSON 字符串。

参数或执行失败：HTTP 200，`isError` 为真。`text` 是 `{ "code", "message", "retryable", "details" }`。`retryable` 为假。

## 池

每个池对应界面顶部的频道。`slug` 匹配 `^[a-z0-9][a-z0-9-]{0,47}$`。

`label` 为非空 `LocalizedText`，每个语言值 1–80 个字符。`description` 缺省为空，有值时为 `LocalizedText`，每个语言值最长 280 个字符。

### list_pools

参数 `visibility` 缺省时返回公共池和该用户的私人池。传入 `public` 或 `private` 时只返回该侧。

```json
{
  "pools": [
    {
      "visibility": "private",
      "slug": "daily-jp-news",
      "label": { "en": "Daily Japanese News", "zh-CN": "每日日语新闻", "ja": "毎日日本語ニュース" },
      "description": null,
      "count": 12
    }
  ]
}
```

`count` 是该池里 `status` 为 `published` 的卡片数。

### create_pool

```json
{
  "visibility": "private",
  "slug": "daily-jp-news",
  "label": { "en": "Daily Japanese News", "zh-CN": "每日日语新闻", "ja": "毎日日本語ニュース" },
  "description": { "en": "Scheduled news feed", "zh-CN": "定时新闻" }
}
```

同一 `visibility` 与 `slug` 已存在时，`created` 为假，返回原 `poolId`、`label` 与 `description`。新建时 `created` 为真，并写出该侧快照。

### update_pool

重命名频道或修改频道描述。参数需至少提供 `label` 或 `description` 之一。`description` 传入 `null` 或空字符串时清空描述。

```json
{
  "visibility": "private",
  "slug": "daily-jp-news",
  "label": { "en": "Daily Japanese News", "zh-CN": "每日日语新闻", "ja": "毎日日本語ニュース" }
}
```

找不到频道时，`code` 为 `NOT_FOUND`。更新后重写该侧快照，返回 `{ "poolId", "visibility", "slug", "label", "description" }`。

### delete_pool

删除频道，并清理该频道对应的 R2 快照文件、重写该侧索引。

```json
{ "visibility": "private", "slug": "daily-jp-news" }
```

找不到频道时，`code` 为 `NOT_FOUND`。

频道内存在任意 `status` 不是 `archived` 的卡片时，拒绝删除，`code` 为 `POOL_NOT_EMPTY`，`details` 包含 `{ "activeCount", "blockingExternalIds" }`。先用 `archive_card` 归档全部卡片后再调用 `delete_pool`。

删除成功时返回 `{ "deleted": true, "visibility": "private", "slug": "daily-jp-news" }`。

## 音频

`create_audio_upload` 返回上传地址。音频字节用返回的 `PUT` 发送，不放进 MCP 正文。

```json
{
  "visibility": "private",
  "sha256": "e9fefdb17b8e9c94e9fefdb17b8e9c94e9fefdb17b8e9c94e9fefdb17b8e9c94",
  "mimeType": "audio/mpeg",
  "byteSize": 398210,
  "durationMs": 50000,
  "format": "mp3"
}
```

`sha256` 为 64 位小写十六进制。对象键使用前 16 位。

| format | mimeType | 对象 |
| --- | --- | --- |
| `mp3` | `audio/mpeg` | `audio/{前16位}/speech.mp3` 或 `users/{用户}/audio/{前16位}/speech.mp3` |
| `webm` | `audio/webm` | 同一目录的 `speech.webm` |

`byteSize` 为 1 到 25 MB 的整数。超出时 `code` 为 `PAYLOAD_TOO_LARGE`。

`durationMs` 为 1 到 3 小时的整数，单位毫秒。

`format` 为 `webm` 且该哈希还没有 mp3 记录时，`code` 为 `AUDIO_NOT_UPLOADED`。

需要上传时：

```json
{
  "audioAssetId": "uuid",
  "alreadyExists": false,
  "upload": {
    "method": "PUT",
    "url": "https://…",
    "headers": { "Content-Type": "audio/mpeg", "User-Agent": "ListenFeed/1.0" },
    "expiresAt": "2026-12-12T03:15:00.000Z"
  }
}
```

`upload.url` 在 15 分钟后失效。`PUT` 带上 `headers` 里的每一项。

同一用户、同一 `visibility`、同一哈希、同一 `byteSize` 再次调用时，R2 中该 mp3 的大小等于 `byteSize`：

```json
{ "audioAssetId": "uuid", "alreadyExists": true, "storageKey": "/users/{用户}/audio/{前16位}/speech.mp3" }
```

## 多语字段

站点界面语言为 `en`、`zh-CN`、`ja`，默认回退语言为 `en`。

`LocalizedText` 是字符串，或键属于 `en`、`zh-CN`、`ja` 的非空对象（例如 `{ "en": "Where are they?", "zh-CN": "他们在哪里？", "ja": "二人はどこにいますか？" }`）。

`LocalizedTerms` 是非空字符串数组，或键属于 `en`、`zh-CN`、`ja`、值为非空字符串数组的对象。

前端按「当前界面语言 → `en` → 首个可用值」解析多语字段。

音频原文（`transcript[].line`、`blocks[].text`、`cloze` 的 `segments[].value`、`blank.answer`、`blank.choices`）保持纯字符串。面向学习者的文案（频道的 `label`、`description`，`composite@1` 的 `title`、`summary`、`notes`、`prompt`、`options[].label`、`blocks[].speaker/translation/terms`，以及 `transcript` 的 `speaker`、`translation`、`terms`）支持 `LocalizedText` / `LocalizedTerms`。

写入 `composite@1` 时，多语字段提供 `en`、`zh-CN`、`ja` 对象（至少包含 `en`）。传入列表之外的语言键时，`code` 为 `INVALID_TEMPLATE_DATA` 或 `INVALID_INPUT`。

## 卡片

### upsert_card

同一用户、同一 `visibility`、同一 `externalId` 再次调用时更新该卡片。

`externalId` 匹配 `^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$`。

`audioAssetId` 为 uuid。它必须属于同一 `visibility` 和当前用户，且 mp3 已在 R2、大小等于登记的 `byteSize`。否则 `code` 为 `AUDIO_NOT_UPLOADED` 或 `FORBIDDEN_SCOPE`。

`templateId` 为 `choice`、`read` 或 `composite`。`templateVersion` 为 `1`。

`data` 与 `transcript` 的 JSON 合计不超过 256 KB。超出时 `code` 为 `PAYLOAD_TOO_LARGE`。

`choice` 的 `data`：

| 字段 | 约束 |
| --- | --- |
| `title` | 非空字符串 |
| `options` | 至少 2 项。每项有非空 `id`、`label`。`id` 不重复 |
| `answerId` | 等于某个 `options[].id` |
| `revealRatio` | 缺省 `0.68`。有值时为 0 到 1 的数 |

`read` 的 `data`：

| 字段 | 约束 |
| --- | --- |
| `title` | 非空字符串 |
| `blocks` | 至少 1 项。每项 `text` 为非空字符串。`speaker`、`translation` 缺省为空。`terms` 缺省为 `[]`，有值时每项为非空字符串 |
| `notes` | 缺省为空字符串 |

`composite` 的 `data`：

| 字段 | 约束 |
| --- | --- |
| `title` | 非空 `LocalizedText` |
| `presentation` | 对象。`kind` 为 `brief`、`article`、`dialogue`。`summary` 可选 `LocalizedText`。`blocks` 可选，缺省 `[]`（省略时原译文视图直接复用 `transcript`）。每项 `text` 为非空字符串，`speaker`、`translation` 为可选 `LocalizedText`，`terms` 缺省 `[]`，有值时为 `LocalizedTerms`。`notes` 为可选 `LocalizedText` |
| `tasks` | 缺省 `[]`，最多 3 项 |

`tasks` 的每一项：

| 字段 | 约束 |
| --- | --- |
| `id` | 非空字符串。同一张卡内不重复 |
| `kind` | `single_choice` 或 `cloze` |
| `prompt` | 非空 `LocalizedText` |
| `revealMode` | `before`、`at_ratio`、`after`。缺省：`single_choice` 为 `at_ratio`，`cloze` 为 `before` |
| `revealRatio` | 缺省 `0.68`。有值时为 0 到 1 的数 |
| `evidenceSentenceIndex` | 可选。有值时为非负整数，且小于 `transcript` 的长度 |

`kind` 为 `single_choice` 时：

| 字段 | 约束 |
| --- | --- |
| `options` | 2 到 6 项。每项有非空 `id`、`label`（`LocalizedText`）。`id` 不重复 |
| `answerId` | 等于某个 `options[].id` |

`kind` 为 `cloze` 时，`segments` 为非空数组。每项是 `{ "type": "text", "value": string }`，或 `{ "type": "blank", "id", "answer", "choices" }`。`blank` 为 1 到 5 个。`id` 非空，且在该题内不重复。`answer` 非空。`choices` 为 2 到 6 个非空字符串，不重复，且包含 `answer`。

`evidenceSentenceIndex` 大于或等于 `transcript` 长度时，`code` 为 `INVALID_TEMPLATE_DATA`。`details[].path` 为 `data.tasks.{下标}.evidenceSentenceIndex`。

写入 `learning_mode`：`read` 为 `sentence-listening`。`composite` 在 `tasks` 为空时为 `sentence-listening`，否则为 `quiz`。`choice` 为 `quiz`。

写入 `feed_items.title`、`question`、`explanation` 的纯文本兜底值取对应字段的 `en` 回退文本；完整多语对象保留在 `card_data` 与 `transcript_lines.i18n` 中。

不符合模板时 `code` 为 `INVALID_TEMPLATE_DATA`。`details` 为 `{ "path", "message" }[]`。

`tags` 为池 `slug` 数组，可为空。重复项只保留一个。某 slug 不存在且 `createMissingTags` 不为真时，`code` 为 `POOL_NOT_FOUND`，`details.missing` 为缺少的 slug。`createMissingTags` 缺省为假。为真时，缺少的池以 slug 作为 `label` 创建。

`transcript` 缺省为 `[]`。每一项：

| 字段 | 约束 |
| --- | --- |
| `speaker` | `LocalizedText` |
| `line` | 非空字符串 |
| `translation` | 可选 `LocalizedText` |
| `terms` | 缺省为 `[]`，有值时为 `LocalizedTerms` |
| `startMs`、`endMs` | 同时缺省，或同时为整数，且 `0 <= startMs < endMs` |

`features.level` 缺省为空。有值时为 `A1`、`A2`、`B1`、`B2`、`C1`、`C2` 之一。`features.language`、`features.proficiency` 缺省为空字符串。

`source` 缺省为空。有值时 `kind` 为 1–40 个字符。`agent`、`url` 缺省为空字符串。

`autoPublish` 缺省为真。

`visibility` 为 `private` 且令牌有 `private:write` 时，`autoPublish` 为真则 `status` 为 `published` 并写出快照。为假则 `status` 为 `reviewing`，`publishedPools` 为 `[]`。

`visibility` 为 `public` 时，令牌有 `public:publish` 且 `autoPublish` 为真，则 `status` 为 `published` 并写出快照。否则 `status` 为 `reviewing`。

```json
{
  "cardId": "uuid",
  "externalId": "jp-news-2026-12-11",
  "seq": 43,
  "version": 1,
  "status": "published",
  "publishedPools": ["all", "tags/daily-jp-news"]
}
```

`status` 为 `reviewing` 时 `seq` 为 `null`。`publishedPools` 含 `all`，以及本次 `tags` 里已写出的 `tags/{slug}`。

### publish_pool

```json
{ "visibility": "private", "tags": ["daily-jp-news"] }
```

`tags` 缺省时，该 `visibility` 下当前用户的 `reviewing` 卡片改为 `published`。传入 `tags` 时，只改挂在这些池上的 `reviewing` 卡片。

然后重写该侧快照。

```json
{ "rebuilt": [{ "prefix": "all", "count": 13, "maxSeq": 43 }, { "prefix": "tags/daily-jp-news", "count": 13, "maxSeq": 43 }] }
```

传入 `tags` 时，`rebuilt` 含 `all` 和这些 `tags/{slug}`。

### archive_card

```json
{ "externalId": "jp-news-2026-12-11", "visibility": "private", "autoPublish": true }
```

`autoPublish` 缺省为真。卡片 `status` 改为 `archived`。`autoPublish` 为真时重写该侧快照。

找不到卡片时，`code` 为 `NOT_FOUND`。

```json
{ "externalId": "jp-news-2026-12-11", "status": "archived", "rebuiltPools": ["all", "tags/daily-jp-news"] }
```

`autoPublish` 为假时 `rebuiltPools` 为 `[]`。

## 资源

`resources/read` 的 `params.uri` 不是下列两项时，HTTP 404，`code` 为 `NOT_FOUND`。

| uri | 正文 |
| --- | --- |
| `listenfeed://templates` | 多语规范 `i18n`，以及 `choice@1`、`composite@1` 的字段和示例 |
| `listenfeed://pools` | 与 `list_pools` 不传 `visibility` 时相同 |
