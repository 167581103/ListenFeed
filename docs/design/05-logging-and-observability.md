# 05 · 后端日志与可观测性架构

## 1. 术语

| 术语 | 定义 |
| --- | --- |
| `listenfeed-api` | Cloudflare Workers 后端服务，入口为 `worker/src/index.ts`。 |
| `Vercel 代理` | `vercel.json` 将 `/api/:path*` 重写至 `listenfeed-api` 的反向代理。 |
| `请求 ID` | 单次请求在响应头（`X-Request-Id`）、错误体（`requestId`）、`宽事件` 与 Span 属性中的唯一标识。 |
| `宽事件` | `listenfeed-api` 在每次请求结束时输出的一条结构化对象日志（`event = "http.request"`）。 |
| `调用日志` | Cloudflare Workers Logs 为每次调用生成的平台事件记录。 |
| `错误记录` | 发生 5xx 或未捕获异常时，以原始 `Error` 对象传给 `console.error` 输出的独立日志。 |
| `OTLP 目的地` | Cloudflare Dashboard `Observability > Destinations` 中的 OpenTelemetry 导出目标。 |

---

## 2. 链路结构

```mermaid
flowchart LR
  Browser["浏览器 /api/*"] --> Vercel["Vercel 代理"] --> CFEdge["Cloudflare Edge (cf-ray)"]
  MCPClient["MCP 客户端 /mcp"] --> CFEdge

  subgraph Worker["listenfeed-api"]
    Entry["入口<br/>X-Request-Id · AsyncLocalStorage · Span"]
    Router["路由<br/>/health · /auth/* · /private/* · /mcp"]
    DB["db.ts<br/>SQL 计数/耗时 · NeonDbError 归因"]
    R2["R2 绑定<br/>MEDIA / PRIVATE"]
    Emit["收口<br/>宽事件 · 5xx 错误记录"]
  end

  CFEdge --> Entry --> Router
  Router --> DB --> Neon["Neon Postgres"]
  Router --> R2 --> R2Store["Cloudflare R2"]
  Router --> Emit
  Entry -.响应头 X-Request-Id.-> CFEdge

  subgraph Obs["Cloudflare Observability"]
    WLogs["Workers Logs"]
    WTraces["Workers Traces"]
    WIssues["Workers Issues"]
    OTLP["OTLP 目的地"]
  end

  Emit --> WLogs
  Emit --> WIssues
  Entry --> WTraces
  WLogs -.destinations.-> OTLP
  WTraces -.destinations.-> OTLP
```

---

## 3. `请求 ID` 契约

- 入口读取 `X-Request-Id` 请求头。请求头匹配 `/^[A-Za-z0-9._-]{8,64}$/` 时，沿用该值；否则调用 `crypto.randomUUID()` 生成。
- `cf-ray` 记入 `宽事件` 的 `cfRay`；存在 `x-vercel-id` 时，截取前 64 字符记入 `vercelId`。
- 所有响应（`204`、`200`、`202`、`206`、4xx、5xx、SSE、`/private/audio`）写入响应头 `X-Request-Id`。
- `worker/src/http.ts` 在 `Access-Control-Allow-Headers` 中允许 `X-Request-Id`，并设置 `Access-Control-Expose-Headers: X-Request-Id`。
- HTTP 错误体格式为 `{ code, message, retryable, details, requestId }`。
- MCP 工具错误（`isError: true`）的内层 JSON 为 `{ code, message, retryable, details, requestId }`；JSON-RPC 协议错误（`-32600`、`-32601`）在 `error.data.requestId` 返回 `请求 ID`。
- 入口向当前根 Span 写入 `request.id = requestId`，并将根 Span 的 `traceId` 写入 `宽事件`。
- 请求上下文通过 `node:async_hooks` 的 `AsyncLocalStorage` 在单次请求内传播（`compatibility_date: 2026-12-12` 默认启用 `nodejs_compat`）。

---

## 4. `宽事件` 模型

### 4.1 发射规则

- 每次请求在 `finally` 输出 1 条 `宽事件`，直接传递普通对象给 `console.*`。
- 2xx/3xx 且非 MCP 错误时，调用 `console.log(event)`。
- 4xx、MCP `isError: true` 或 JSON-RPC 协议错误时，调用 `console.warn(event)`。
- 5xx 或未捕获异常时，先调用 `console.error("request_failed", rawError, { requestId, errorCode, pgCode })` 输出 `错误记录`，再调用 `console.error(event)`。

### 4.2 字段定义

| 字段 | 类型 | 必填 | 取值 |
| --- | --- | --- | --- |
| `event` | `string` | 是 | `"http.request"` |
| `service` | `string` | 是 | `"listenfeed-api"` |
| `requestId` | `string` | 是 | `请求 ID` |
| `traceId` | `string \| null` | 是 | 根 Span 的 `traceId` |
| `cfRay` | `string \| null` | 是 | `cf-ray` 请求头 |
| `colo` | `string \| null` | 是 | `request.cf.colo` |
| `vercelId` | `string \| null` | 否 | `x-vercel-id`（截断至 64 字符） |
| `method` | `string` | 是 | HTTP 方法 |
| `route` | `string` | 是 | 归一化路由模板（见 4.3） |
| `status` | `number` | 是 | HTTP 状态码 |
| `outcome` | `string` | 是 | `"ok"` \| `"client_error"` \| `"mcp_error"` \| `"server_error"` |
| `durationMs` | `number` | 是 | 请求耗时（毫秒） |
| `actorId` | `string \| null` | 否 | 用户 UUID |
| `actorKind` | `string \| null` | 否 | `"session"` \| `"mcp"` \| `"signed_audio"` \| `"anonymous"` |
| `actorRole` | `string \| null` | 否 | `"owner"` \| `"member"` |
| `tokenId` | `string \| null` | 否 | `api_tokens.id`（UUID） |
| `mcpMethod` | `string \| null` | 否 | JSON-RPC `method` |
| `mcpTool` | `string \| null` | 否 | `tools/call` 工具名 |
| `mcpResource` | `string \| null` | 否 | `resources/read` 资源 URI |
| `mcpIsError` | `boolean \| null` | 否 | MCP 工具或协议是否报错 |
| `visibility` | `string \| null` | 否 | `"public"` \| `"private"` |
| `dbQueries` | `number` | 是 | `db.ts` SQL 执行次数 |
| `dbDurationMs` | `number` | 是 | `db.ts` SQL 累计耗时（毫秒） |
| `r2Ops` | `number` | 是 | R2 `get`/`head`/`put` 次数 |
| `errorCode` | `string \| null` | 否 | 错误码 |
| `errorKind` | `string \| null` | 否 | `"api"` \| `"mcp_validation"` \| `"jsonrpc"` \| `"pg"` \| `"neon_network"` \| `"r2"` \| `"internal"` |
| `retryable` | `boolean \| null` | 否 | 是否可重试 |
| `pgCode` | `string \| null` | 否 | 5 位 Postgres SQLSTATE |
| `pgConstraint` | `string \| null` | 否 | Postgres 约束名 |
| `pgTable` | `string \| null` | 否 | Postgres 表名 |
| `errorMessage` | `string \| null` | 否 | 脱敏并截断至 256 字符的内部错误摘要 |

### 4.3 路由模板

| 请求路径 | `route` |
| --- | --- |
| `/health`、`/mcp` | 原路径 |
| `/auth/register`、`/auth/login`、`/auth/logout`、`/auth/me`、`/auth/tokens` | 原路径 |
| `/auth/tokens/:uuid` | `"/auth/tokens/:id"` |
| `/private/audio` | `"/private/audio"` |
| `/private/feed/index.json` | `"/private/feed/index"` |
| `/private/feed/all/:file` | `"/private/feed/all/:file"` |
| `/private/feed/tags/:slug/:file` | `"/private/feed/tags/:slug/:file"` |
| 未匹配路径 | `"/*"` |

根 Span 名称同步更新为 `${method} ${route}`。

---

## 5. 错误归因与 Source Maps

### 5.1 异常流转

```mermaid
flowchart TD
  Err["捕获异常"] --> IsApi{"ApiError?"}
  IsApi -->|是| ApiOut["errorKind = 'api' · 按 status 返回 · 写宽事件"]
  IsApi -->|否| IsNeon{"NeonDbError?"}
  IsNeon -->|是| HasCode{"含 5 位 code?"}
  HasCode -->|是| PgMap["按 SQLSTATE 映射 · 记 pgCode/pgConstraint/pgTable"]
  HasCode -->|否| NeonNet["HTTP 503 · DB_UNAVAILABLE · retryable=true · errorKind='neon_network'"]
  IsNeon -->|否| Unk["HTTP 500 · INTERNAL · retryable=false · errorKind='internal'"]
  PgMap --> Is5xx{"status >= 500?"}
  Is5xx -->|是| Emit5xx["错误记录 + span.recordException + 宽事件 (error)"]
  Is5xx -->|否| Emit4xx["宽事件 (warn)"]
  NeonNet --> Emit5xx
  Unk --> Emit5xx
```

### 5.2 `NeonDbError` SQLSTATE 映射

| 识别条件 | HTTP 状态 | `errorCode` | `retryable` | `errorKind` | 客户端 `message` |
| --- | --- | --- | --- | --- | --- |
| `code = "23505"` 且 `constraint` 含 `users_email` | `409` | `EMAIL_TAKEN` | `false` | `pg` | `"这个邮箱已经注册了"` |
| `code = "23505"`（其他） | `409` | `CONFLICT` | `false` | `pg` | `"Resource already exists"` |
| `code = "23503"` | `409` | `INVALID_REFERENCE` | `false` | `pg` | `"Referenced resource does not exist"` |
| `code = "22P02"` | `400` | `INVALID_INPUT` | `false` | `pg` | `"Invalid identifier format"` |
| `code = "23514"` 或 `"23502"` | `400` | `INVALID_INPUT` | `false` | `pg` | `"Input violates data constraints"` |
| `code = "40001"` 或 `"40P01"` | `503` | `DB_RETRYABLE` | `true` | `pg` | `"Temporary database conflict, retry"` |
| `code = "57014"` / `"53300"` / `"57P01"` / `"08*"` | `503` | `DB_UNAVAILABLE` | `true` | `pg` | `"Database temporarily unavailable"` |
| `NeonDbError` 且存在 `sourceError` | `503` | `DB_UNAVAILABLE` | `true` | `neon_network` | `"Database temporarily unavailable"` |
| 其他 SQLSTATE | `500` | `DB_ERROR` | `false` | `pg` | `"Internal error"` |

数据库内部元数据（`detail`、`hint`、`table`、`constraint`、`routine`、SQL 文本）不返回给客户端。`detail` 不写入 `宽事件`。

### 5.3 Source Maps

- `worker/wrangler.jsonc` 启用 `upload_source_maps: true`（体积上限 15 MiB gzipped / 60 MiB 未压缩）。
- 5xx 与未捕获异常通过 `console.error("request_failed", rawError, meta)` 传递原始 `Error` 实例，由 Cloudflare 平台在调用结束后异步还原 `.ts` 堆栈并归入 Workers Issues。

---

## 6. 安全与脱敏边界

以下规则为强制契约：

- 平台层在 `worker/wrangler.jsonc` 启用 `observability.redact_query_string: true`，自动移除 `调用日志` 与 Trace 中请求 URL 的 Query String，避免 `/private/audio` 的 `sig` 落盘。
- 禁止进入 `宽事件`、`错误记录`、Span 属性与错误响应体的内容：
  - 凭证与密钥：`Authorization`、`lf_ses_*`、`lf_tok_*`、`token_hash`、密码、`password_hash`、`SESSION_SECRET`、`DATABASE_URL`、R2 密钥、`sig`、`X-Amz-Signature`。
  - 个人身份信息：`users.email`、`display_name`、客户端明文 IP。
  - 请求与响应正文：登录/注册正文、Token 签发响应、`upsert_card` 的 `data`/`transcript` 原文、SQL 参数值。
- `errorMessage` 落盘前通过正则替换 `postgres(?:ql)?:\/\/\S+`、`lf_(?:ses|tok)_[A-Za-z0-9_-]+`、`sig=[A-Za-z0-9_-]+` 为 `[REDACTED]`，并截断至 256 字符。

---

## 7. 平台配置、额度与采样

### 7.1 `worker/wrangler.jsonc`

```jsonc
{
  "upload_source_maps": true,
  "observability": {
    "enabled": true,
    "redact_query_string": true,
    "issues": {
      "enabled": true
    },
    "logs": {
      "enabled": true,
      "head_sampling_rate": 1,
      "invocation_logs": true,
      "persist": true,
      "destinations": []
    },
    "traces": {
      "enabled": true,
      "head_sampling_rate": 0.2,
      "persist": true,
      "destinations": []
    }
  }
}
```

Preview 环境在 `previews.observability.traces.head_sampling_rate` 下设为 `1`。

### 7.2 Cloudflare Observability 规格（2026-12 统一计费）

| 项目 | 规格 |
| --- | --- |
| 共享额度范围 | Workers Logs、Traces、Issues、R2 Data Access Logs 共享账户 Ingestion 与 Storage 额度。 |
| Free 计划 | Ingestion 0.5 GB / 天（UTC 00:00 重置，超额停止入库）；Storage 7 天留存。 |
| Paid 计划 | Ingestion 50 GB / 周期（超额 $0.25 / GB）；Storage 10 GB-month / 周期（超额 $0.10 / GB-month）；默认 7 天留存。 |
| 查询、看板与告警 | 免费。 |
| 单次调用日志上限 | 256 KB（含全部 `console.*`、异常与元数据）；超限截断并标记 `$cloudflare.truncated = true`。 |
| 单日日志条数上限 | 50 亿条 / 天；超限后当日剩余时间强制 1% 采样。 |
| 实时日志（`wrangler tail`） | 不持久化；最多 10 并发客户端；高流量时自动采样。 |
| Workers Issues 留存 | 明细保留 7 天；Issue 列表长期保留。 |
| Workers Traces 限制 | 纯 CPU 非 I/O 段可能计为 `0 ms`；不自动向 Cloudflare 外部服务传播 W3C `traceparent`；`span.setStatus()` 仅在 OTLP 导出可见。 |
| 单条字段数 / 嵌套深度 / Span 属性字节上限 | 未在官方文档确认（Span 属性超限时丢弃并标记 `span_data_limit_exceeded`）。 |

### 7.3 分阶段采样

- 日请求 < 10 万：`logs.head_sampling_rate = 1`，`invocation_logs = true`，`traces.head_sampling_rate = 0.2`。
- 接近 0.5 GB/天（Free）或 43 GB/月（Paid）阈值：`invocation_logs = false`（仅保留单请求 1 条 `宽事件`），`traces.head_sampling_rate = 0.05`–`0.1`。

---

## 8. 检索、告警与外部扩展

### 8.1 检索入口与常用查询

- 入口：Cloudflare Dashboard Query Builder、Workers Observability REST API、Cloudflare API MCP Server（`https://mcp.cloudflare.com/mcp`）、SQL API（`logs.workersLogs`，仅顶层 `attributes['key']`）、`wrangler tail`。
- 常用过滤：
  - 单次请求：`requestId = "<uuid>"`
  - MCP 业务失败：`route = "/mcp" AND mcpIsError = true`
  - 数据库故障：`pgCode != "" OR errorKind = "neon_network"`
  - 慢请求或高频查询：`durationMs > 1000 OR dbQueries > 10`

### 8.2 告警规则

- Workers Issues Automation：首次出现（`threshold = 1`）或复发时推送 Webhook / 邮件 / Slack，覆盖所有 5xx 与 `错误记录`。
- Cloudflare Monitors（15 分钟窗口）：`outcome = "server_error"` > 0、`route = "/mcp" AND mcpIsError = true` 突增、`errorKind = "neon_network"` 或 `pgCode` 匹配 `53`/`57`/`08` > 0。

### 8.3 外部平台扩展（`OTLP 目的地`）

Cloudflare 通过 **OTLP/HTTP + JSON**（`resourceLogs` / `resourceSpans`，不支持 Protobuf）向外导出。接入时在 Dashboard 创建目的地并将名称填入 `logs.destinations` / `traces.destinations`，无需改动业务代码；外部平台作为唯一存储时，将 `persist` 设为 `false`。

| 平台 | 官方 OTLP 支持 | 适用场景 |
| --- | --- | --- |
| Sentry | 直接支持 | 异常聚合、Release 回归、告警 |
| Axiom | 直接支持 | 高基数 `宽事件` 长期留存与聚合检索 |
| Grafana Cloud | 直接支持 | 统一大盘（Loki + Tempo）与 SLO 告警 |
| Honeycomb / Datadog / New Relic / SigNoz | 直接支持 | 复用既有可观测栈 |
| Better Stack | 未列入官方列表 | 自定义 OTLP/HTTP JSON 端或 Tail Worker 转发（接收端规格未在 Cloudflare 官方文档确认） |

需要非 OTLP 二次脱敏或尾部动态采样时，接入 Tail Worker（需 Workers Paid；单次 producer 调用捕获上限 256 KB，最大并发与单批事件数未在官方文档确认）。

---

## 9. 落地变更范围

| 文件 | 变更 |
| --- | --- |
| `worker/wrangler.jsonc` | 配置 `redact_query_string`、`issues`、`logs`、`traces` 及采样率。 |
| `worker/src/observability.ts` | 新增 `RequestContext`（`AsyncLocalStorage`）、`resolveRequestId`、`normalizeRoute`、脱敏、`classifyError`、`emitWideEvent`。 |
| `worker/src/index.ts` | 入口初始化 `RequestContext`、绑定 Span 属性、附加 `X-Request-Id`、统一异常分类与 `finally` 收口。 |
| `worker/src/http.ts` | CORS 允许并暴露 `X-Request-Id`；`errorResponse` 附带 `requestId`。 |
| `worker/src/db.ts` | 统计 `dbQueries` 与 `dbDurationMs`。 |
| `worker/src/mcp.ts` | 写入 MCP 元数据至 `RequestContext`；错误体附带 `requestId`。 |
| `worker/src/private.ts`、`worker/src/auth.ts`、`worker/src/cards.ts` | 写入 `actor`、R2 计数与 `visibility`；`audioResponse` 附加 `X-Request-Id`。 |

---

## 决策记录

1. **独立 `X-Request-Id` 与 `cf-ray` 并存**：Cloudflare 官方声明 `cf-ray` 不保证全局唯一，且 `X-Request-Id` 允许调用方自注入并在 `Vercel 代理` 与 `listenfeed-api` 间保持同一标识。
2. **单请求 1 条 `宽事件`**：Workers Logs 按入库体积计费且单调用上限 256 KB，单条高维结构化对象可按任意维度组合过滤并降低体积。
3. **直接传对象给 `console.log(event)` 且 5xx 传原始 `Error` 给 `console.error`**：对象字面量触发平台全字段自动索引；原始 `Error` 对象触发 Cloudflare 异步 Source Map 堆栈还原与 Workers Issues 自动分组。
4. **平台层开启 `redact_query_string: true`**：`/private/audio` 的 6 小时有效 HMAC `sig` 位于 Query String，仅应用层脱敏无法阻止平台 `调用日志` 与 Trace 采集原始 URL。
5. **使用 `AsyncLocalStorage` 传递上下文**：`compatibility_date: 2026-12-12` 默认启用 `nodejs_compat`，避免全链路业务函数签名侵入。
6. **优先原生 OTLP 而非第三方运行时 SDK / Tail Worker / Logpush**：Workers Traces 已自动埋点 `fetch`（含 Neon）与 R2，原生 OTLP 零包体积与零运行时开销；Logpush 有 16,384 字符截断且需 Paid 计划。
7. **`logs` 100% 采样与 `traces` 20% 采样**：每次请求的 Trace 含多条 Neon/R2 子 Span，体量远大于单条 `宽事件`；日志全量保留确保错误不漏，20% Trace 满足性能分析且控制统一配额消耗。
