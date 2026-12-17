# 生产简报、门禁与音频账单

ListenFeed 的 Agent 闭环是一条有界的读写协议。Agent 用令牌读取一份不超过 1800 token 的生产简报，写出一簇卡片，音频经预签名地址进入 R2，卡片先停在 `reviewing`，本地门禁通过后再发布快照。学习者作答以事件形式回到库里，下一份生产简报只带计数和最多 16 个目标词。

价格、误差和许可的取数日期写在第 11 节。汇率按 1 美元 = 7.2 元人民币折算。

## 1. 名词

| 名词 | 指 |
| --- | --- |
| 母卡 | 一分钟量级的精听卡，句级 `startMs` / `endMs`，带练习任务 |
| 同构卡 | 与母卡同一语法框架、内容词重合度受门禁约束的泛听卡 |
| 主题卡 | 同一主题下另一段场景的泛听卡，音频来自合成或用户自有文件 |
| 簇 | 一张母卡、若干同构卡、若干主题卡，共用一个 `clusterId` |
| 生产简报 | `get_generation_brief` 返回的 JSON，服务端估算 token 并硬顶 1800 |
| 学习杠杆 | 月学习分钟 ÷ 月母卡音频分钟 |
| 范围 | 令牌上的 scope：`private:read`、`private:write`、`public:write`、`public:publish`，以及新增的 `learner:read`、`learner:write` |
| 门禁 | 发布前必须通过的自动检查；不过则卡片保持 `reviewing` |
| 计费字符 | 豆包语音合成模型 3.0 的计费单位：汉字（含日文汉字）计 2，假名、字母、标点、空格计 1 |

`docs/mcp.md` 写八个工具。`worker/src/mcp.ts` 经 `toolCatalog()` 注册十一个工具。下文盘点以代码为准。

## 2. 现有端点

端点 `POST /mcp`，协议版本 `2025-03-26`，正文 JSON-RPC 2.0。线上地址 `https://listenfeed-api.167581103a.workers.dev/mcp`。`initialize` 的 `capabilities` 为 `tools.listChanged = false` 与空的 `resources`。批量请求返回 HTTP 400，`code` 为 `INVALID_JSON`。

令牌前缀 `lf_tok_`。`lf_ses_` 会话令牌调用 `/mcp` 返回 401。签发逻辑在 `worker/src/auth.ts`：请求的范围会被去重，并强制插入 `private:read`；`public:write` 与 `public:publish` 仅 owner 可签发。

| 工具 | 范围 | 现有行为 |
| --- | --- | --- |
| `list_pools` | 已登录即可 | 公共池，以及该用户的私人池 |
| `create_pool` / `update_pool` / `delete_pool` | 私人池 `private:write`；公共池 `public:publish` | 同 slug 再创建返回原池。非空池删除返回 `POOL_NOT_EMPTY` |
| `create_audio_upload` | 私人池 `private:write`；公共池 `public:write` | 预签名 PUT，有效期 15 分钟（`PUT_TTL_SECONDS`）。同一用户、同一可见性、同一哈希、同一字节数且对象已在 R2 时 `alreadyExists: true` |
| `upsert_card` | 私人池 `private:write`；公共池 `public:write` | 同一 `externalId` 覆盖写入。`autoPublish` 缺省为真。公共池还要 `public:publish` 才会直接 `published` |
| `get_card` | 私人池 `private:read` | 读回卡片载荷 |
| `lookup_vocab` | 含私人词时 `private:read` | 候选最多 100 条 |
| `get_vocab_occurrences` | 含私人出现时 `private:read` | 倒排索引，`limit` 最大 50 |
| `publish_pool` | 私人池 `private:write`；公共池 `public:publish` | 将 `reviewing` 改为 `published` 并重写快照 |
| `archive_card` | 同 `publish_pool` | 归档并可选重写快照 |

资源两条：`listenfeed://templates`、`listenfeed://pools`。

幂等已经存在的部分：池 slug、音频内容哈希、卡片 `externalId`。`upsert_card` 在对象未按登记字节数进桶时抛 `AUDIO_NOT_UPLOADED`，`retryable` 现为假。

作答不在服务端。`lib/practice-store.ts` 把复合卡的步骤、对错和答案放在浏览器 `localStorage` 键 `listenfeed.practice.v1`，最多 500 张，超出后按 `updatedAt` 剪到 400。`vocab_occurrences` 是内容倒排，不记录谁答错。

`scripts/cms/validate.ts` 检查导入项的外部编号、题目、选项、单一音频来源、CEFR 等级枚举、逐句精听必须带 `startMs` 与 `endMs`。`proficiency` 只要求是字符串。它不检查时间戳是否落在音频时长内、挖空是否近音、等级词是否串级、同构卡是否只换了主语。

## 3. 裁决

下表是决策记录。后文只写裁决之后的契约。

| 事项 | 裁决 |
| --- | --- |
| 服务端学习者画像 | 改造。作答在本地。新增 `learner:write` 事件与 `learner:read` 聚合之后，画像工具才有数据 |
| `get_generation_brief` | 保留。这是 Agent 每个簇调用的读入口 |
| `list_weak_units` | 保留。最多 16 条，供追问，不替代简报 |
| `get_learner_snapshot` | 改造。只返回计数、等级、`coldStart`、更新时间，不返回词表 |
| 把已学词表整份放进提示词 | 砍掉 |
| `listenfeed://vocab` 全量资源 | 砍掉 |
| 每个令牌强制带 `private:read` | 改造。公共发布令牌只带公共范围 |
| 内容令牌兼写学习事件 | 砍掉。`learner:write` 单独签发 |
| Worker 内长任务编排 | 砍掉。库里一行簇运行记录，步骤在本地 CLI |
| `externalId` 幂等 | 保留。簇内编号固定 |
| `autoPublish` 缺省为真 | 改造。簇写入缺省为假，门禁通过后 `publish_pool` |
| `AUDIO_NOT_UPLOADED` 的 `retryable` | 改造。改为真。预签名过期则用同一 `sha256` 再取 URL |
| 资源订阅、工具目录搜索 | 砍掉。工具数量仍是十一个加六个，目录一次装入 |
| 提示词 `produce_cluster` | 保留 |
| 协议版本 | 改造。注解与提示词落地时 `protocolVersion` 为 `2025-11-25`。现码为 `2025-03-26` |
| 句级时间戳与时长闭合 | 保留，并加进门禁 |
| 词级时间戳作为发布条件 | 砍掉。卡片契约是行级时间 |
| 日语挖空近音 | 改造。公共池硬拦；缺读音时公共池不发布该空 |
| 标称等级与词表 | 改造。公共池超标比例大于 15% 硬拦 |
| 同构卡内容词 Jaccard | 改造。大于 0.85 硬拦；0.60 到 0.85 留在 `reviewing` 等作者听过再发布 |
| 母卡 ASR 对照剧本 | 保留。日语字符错误率大于 8% 不发布 |
| 用 ASR 改写已知剧本 | 砍掉。ASR 只做对照 |
| 自然度自动分 | 砍掉 |
| 模型充当门禁裁判 | 砍掉 |
| CosyVoice 2 作为日语母卡引擎 | 砍掉。论文日语 CER 18.79% |
| aeneas 作为日语对齐 | 砍掉。小样本日语终点中位误差 3.66 秒 |
| stable-ts 作为精听时间戳 | 砍掉。英文 TIMIT 词界 MAE 77.5 毫秒，高于同表的 WhisperX 与 MMS |
| WhisperX 日语词界作为精听跳句依据 | 砍掉。TEDx 字幕平均误差 324 毫秒，终点落在 300 毫秒内的比例 37% |
| 17–21 倍学习杠杆作为成本常数 | 改造。规划用基准 12.9 |
| 每月精听 45 分钟、泛听 225 分钟作为唯一食谱 | 改造。见第 9 节三档 |
| 全员豆包音频生成模型 1.0 | 砍掉。默认 0 分钟，个人上限 10 分钟/月 |
| 公共池自动切片版权节目 | 砍掉 |
| Fish Speech 作为默认引擎 | 砍掉。社区许可设年收入上限并禁止对外提供托管合成 |
| Kokoro-82M 作为同构卡引擎 | 保留。Apache-2.0，本地 CPU |
| VOICEVOX 作为公共池默认音 | 砍掉。私人池在声库允许再分发且卡片能放下署名时可用 |
| `gpt-4o-mini-tts` | 砍掉。厂商页标为弃用，下线日 2027-01-06 |
| 官方提示词与本地 CLI | 保留。文本放在本目录，由接入方复制 |

## 4. 令牌范围

| 范围 | 允许 |
| --- | --- |
| `private:read` | 读该用户私人池、私人词、私人出现、簇运行记录 |
| `private:write` | 写私人池、私人音频、私人卡片、私人簇运行记录 |
| `public:write` | 写公共音频与公共卡片；直接发布仍要 `public:publish` |
| `public:publish` | 建删公共池、发布公共快照、归档公共卡片 |
| `learner:read` | `get_learner_snapshot`、`list_weak_units`、`subject=self` 的生产简报 |
| `learner:write` | `put_learner_events` |

内容 Agent 的令牌是 `private:read`、`private:write`、`learner:read`。它不持有 `learner:write`，也不持有任何公共范围。浏览器同步作答的令牌只有 `learner:write` 加 `private:read`。owner 发布公共池时另签一张只有 `public:write` 与 `public:publish` 的令牌。

缺少范围时工具结果 `isError` 为真，`code` 为 `FORBIDDEN_SCOPE`，与现有工具一致。

## 5. 工具、资源与提示词

新增六个工具。输入用 JSON Schema draft 2020-12。成功体例与现有工具相同：`content[0].text` 是 JSON 字符串。

### 5.1 `get_learner_snapshot`

范围 `learner:read`。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "language": { "type": "string", "minLength": 2, "maxLength": 16 }
  },
  "required": ["language"]
}
```

返回：

```json
{
  "language": "ja",
  "level": "A1",
  "proficiency": "N5",
  "coldStart": false,
  "updatedAt": "2026-12-16T02:00:00.000Z",
  "counts": {
    "events": 420,
    "cardsPracticed": 80,
    "lemmasSeen": 640,
    "correct": 298,
    "incorrect": 122
  },
  "tokenEstimate": 120
}
```

无事件时 `coldStart` 为真，计数为 0。`correct / (correct + incorrect)` 由调用方自算，响应里不重复给一个派生率字段。

### 5.2 `list_weak_units`

范围 `learner:read`。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "language": { "type": "string" },
    "limit": { "type": "integer", "minimum": 1, "maximum": 16 }
  },
  "required": ["language"]
}
```

`limit` 缺省 12。排序：尝试次数不少于 2 且错误不少于正确的词在前，其次是 30 天内未出现的已见词。返回 `units[]`，每条只有 `lemma`、`reading`、`pos`、`attempts`、`correct`、`reason`。`reason` 为 `error` 或 `stale`。

### 5.3 `get_generation_brief`

范围：`subject` 为 `self` 时要 `learner:read`；`subject` 为 `pool` 且 `visibility` 为 `public` 时要 `public:write`。公共简报只含公共池的覆盖空洞，不含任何用户的对错。

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "subject": { "enum": ["self", "pool"] },
    "language": { "type": "string" },
    "visibility": { "enum": ["public", "private"] },
    "slug": { "type": "string" },
    "focus": {
      "type": "array",
      "maxItems": 8,
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["lemma"],
        "properties": {
          "lemma": { "type": "string", "maxLength": 40 },
          "reading": { "type": "string", "maxLength": 40 },
          "pos": { "type": "string", "maxLength": 16 }
        }
      }
    }
  },
  "required": ["subject", "language", "visibility", "slug"]
}
```

`focus` 在冷启动时由人给出，最多 8 条，排在自动目标之前。返回体：

```json
{
  "tokenEstimate": 1460,
  "truncated": false,
  "coldStart": false,
  "subject": "self",
  "language": "ja",
  "level": "A1",
  "proficiency": "N5",
  "pool": { "visibility": "private", "slug": "daily-jp" },
  "counts": { "events": 420, "cardsPracticed": 80, "lemmasSeen": 640, "correct": 298, "incorrect": 122 },
  "targets": [
    {
      "lemma": "積もる",
      "reading": "つもる",
      "pos": "v5r",
      "sense": "to pile up",
      "reason": "focus",
      "attempts": 0,
      "correct": 0
    }
  ],
  "avoid": [{ "frame": "NはNです", "clusterId": "2026-12-01-weather" }],
  "recentClusters": [{ "clusterId": "2026-12-01-weather", "theme": "weather" }]
}
```

`targets` 最多 16 条。`sense` 最多 40 个字符，只保留一条。`avoid` 最多 8 条。`recentClusters` 最多 5 条。

token 估算：取响应 JSON 的 Unicode 码点数除以 2，向上取整。结果大于 1800 时按序删除 `avoid`、`recentClusters`、各条 `sense`，然后把 `targets` 从末尾删到 8 条为止。删过则 `truncated` 为真。头部计数和剩余目标保留。3000 个词的词表不进入这个响应。

按每词 15 token 估算，3000 词约为 45000 token。简报把同等信息压成等级计数加 16 个目标。

### 5.4 `put_learner_events`

范围 `learner:write`。单次最多 50 条。同一 `eventId` 再次写入视为成功且不改计数。

```json
{
  "type": "object",
  "additionalProperties": false,
  "required": ["events"],
  "properties": {
    "events": {
      "type": "array",
      "minItems": 1,
      "maxItems": 50,
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["eventId", "externalId", "taskId", "result", "at"],
        "properties": {
          "eventId": { "type": "string", "maxLength": 80 },
          "externalId": { "type": "string", "maxLength": 120 },
          "taskId": { "type": "string", "maxLength": 80 },
          "result": { "enum": ["correct", "incorrect"] },
          "at": { "type": "string", "format": "date-time" }
        }
      }
    }
  }
}
```

事件不存自由文本，不存音频。聚合进该用户的词计数，供简报使用。事件不写入公共快照。

### 5.5 `put_generation_run` 与 `get_generation_run`

写入要 `private:write` 或公共簇上的 `public:write`。读取要对应的 `private:read`；公共簇的读取要 `public:write`。主键是令牌用户加 `clusterId`。

```json
{
  "type": "object",
  "additionalProperties": false,
  "required": ["clusterId", "stage"],
  "properties": {
    "clusterId": { "type": "string", "pattern": "^[a-z0-9][a-z0-9-]{0,47}$" },
    "stage": {
      "enum": ["brief", "script", "audio", "uploaded", "card", "qa", "qa_failed", "published"]
    },
    "externalIds": {
      "type": "array",
      "maxItems": 24,
      "items": { "type": "string", "maxLength": 120 }
    },
    "audioAssetId": { "type": "string" },
    "sha256": { "type": "string", "pattern": "^[a-f0-9]{64}$" },
    "error": { "type": "string", "maxLength": 280 }
  }
}
```

`get_generation_run` 的参数只有 `clusterId`。没有记录时 `code` 为 `NOT_FOUND`。

簇内 `externalId`：

| 卡片 | externalId |
| --- | --- |
| 母卡 | `{clusterId}.mother` |
| 第 n 张同构卡，n 从 1 起 | `{clusterId}.iso.{n}` |
| 第 n 张主题卡 | `{clusterId}.theme.{n}` |

同一编号再次 `upsert_card` 覆盖原卡。TTS 字节变化会得到新的 `sha256`，运行记录改到新的 `audioAssetId`，`externalId` 仍用上表。旧的未引用音频对象留在桶里，不在这条协议里回收。

断点：

| 停在 | 继续 |
| --- | --- |
| `script`，尚无音频 | 重新合成。合成是本地或供应商调用，不经过 MCP 正文 |
| `audio`，PUT 失败或 URL 超过 15 分钟 | 用同一 `sha256`、同一 `byteSize` 再调 `create_audio_upload` |
| `uploaded`，`upsert_card` 得到 `AUDIO_NOT_UPLOADED` | `retryable` 为真。PUT 完成后再 upsert，`externalId` 不变 |
| `qa_failed` | 改剧本或换引擎后从 `script` 再走。失败原因留在 `error` |
| `published` | 再次发布同一 `clusterId` 是覆盖，快照序号按现有发布逻辑增长 |

`upsert_card` 在簇路径上的 `autoPublish` 缺省改为假，卡片状态为 `reviewing`。作者或 CLI 在门禁通过后调用 `publish_pool`。

### 5.6 资源与提示词

`listenfeed://learner/brief` 的正文与 `get_generation_brief` 在 `subject=self`、令牌默认池下的结果相同。注解：`audience` 为 `assistant`，`priority` 为 `0.4`。宿主可以把它放进上下文，协议不要求每个回合自动附上。

`listenfeed://levels/ja/{n5|n4|n3|n2|n1}` 返回该档词目列表，供 CLI 门禁用。Agent 不把整表读进对话。词表文件由运营者提供；公共发布时文件缺失则门禁失败。

提示词 `produce_cluster`，由人在宿主里点名调用。参数 `visibility`、`slug`、`language`、`clusterId`。正文要求的顺序：

1. `get_generation_run`。阶段已是 `published` 则停止。
2. `get_generation_brief`，`subject=self`。
3. 按简报写母卡剧本和同构卡剧本。同构卡改场景里的对象和谓语，保留框架。
4. 母卡用豆包语音合成模型 3.0。同构卡用本地 Kokoro-82M。
5. `lookup_vocab` 之后再 `upsert_card`。`autoPublish` 为假。
6. 跑本地门禁。失败则 `put_generation_run` 阶段 `qa_failed`。
7. 通过后 `publish_pool`，阶段改为 `published`。

`initialize` 在这些字段落地时声明 `prompts`、`resources` 与 `tools`，`protocolVersion` 为 `2025-11-25`。`resources.subscribe` 与 `tools.listChanged` 仍为关。

## 6. 门禁

门禁跑在本地 CLI，读卡片 JSON 和音频文件，不跑在 Worker 请求里。Worker 不执行语音识别。公共池发布前，CLI 把通过结果写进 `put_generation_run` 的阶段 `qa`；没有 `qa` 阶段的公共卡片保持 `reviewing`。

现有 `validateImportItem` 继续检查结构。下面是加在同一条导入和 MCP 写入之前的规则。

| 检查 | 条件 | 公共池 | 私人池 |
| --- | --- | --- | --- |
| 句时间闭合 | 每行同时有 `startMs`、`endMs`，`0 ≤ start < end`，末行 `endMs ≤ durationMs + 200`，相邻重叠 ≤ 200 毫秒，时间单调 | 硬拦 | 硬拦 |
| 母卡剧本对照 | 日语 ASR 与剧本的字符错误率 ≤ 8%。含数字或长音符号 `ー` 的行，ASR 文本含同样的数字串，长音符号个数相同 | 硬拦 | 硬拦 |
| 同构抽检 | 同构卡按 `clusterId` 哈希抽 10% 做同一套 ASR | 抽中的失败则硬拦 | 同左 |
| 挖空 | 答案在选项中；选项 2–6 个且不重复；至少一个干扰项与答案的平假名编辑距离 ≤ 2；选项文本不等于该空的译文 | 硬拦。缺读音则该空不通过 | 缺读音时该卡保持 `reviewing` |
| 等级 | `proficiency` 为空或 `N1`–`N5`。相对卡片等级高出两档及以上的内容词比例，公共池 > 15% 硬拦 | 硬拦 | > 30% 硬拦，否则保持可发布 |
| 同构重合 | 与母卡内容词的 Jaccard 系数 > 0.85 | 硬拦 | 硬拦 |
| 同构重合灰区 | Jaccard 在 0.60 与 0.85 之间 | 保持 `reviewing`，作者听过后 `publish_pool` | 同左 |
| 等级词表缺失 | 公共发布需要 `listenfeed://levels/ja` 对应档 | 硬拦 | 跳过词表比例，其余照旧 |

字符错误率按字面计算：删除空格后，编辑距离除以剧本字数。8% 这个阈值让公开论文里日语 CER 18.79% 的系统不能过母卡，2%–3% 词错误率量级的系统可以过。阈值是本产品的发布线。

时间戳以合成引擎返回的句时间或假名读音上的 wav2vec2 强制对齐为准。ASR 的文本不回写剧本。两套时间如果都有，行界差的中位数大于 300 毫秒时，该卡保持 `reviewing`。300 毫秒对应精听跳句还能落在同一句里的宽度；WhisperX 在日语 TEDx 一分钟样本上的平均误差是 324 毫秒，终点命中 300 毫秒内只有 37%，所以它不作为日语精听的时间源。

对齐的算力不进月账单。英文 TIMIT 上 WhisperX 的 RTF 为 0.033，一分钟音频约两秒 GPU。按每小时 0.5 美元的小 GPU 估算，每分钟不到 0.001 美元。个人基准食谱的母卡是 13 分钟，本地 CPU 即可。

## 7. 学习杠杆

个人食谱把母卡音频固定为每月 13 分钟，约每周三张一分钟母卡。三档只改变句循环次数、同构张数和主题音频有无。

符号：母卡音频分钟 `M = 13`。精听学习分钟 = 循环倍数 × `M`。同构音频分钟 = 同构倍数 × `M`。主题音频分钟 = 主题倍数 × `M`。泛听学习分钟 = 收听倍数 ×（同构音频 + 主题音频）。学习杠杆 =（精听学习 + 泛听学习）÷ `M`。

| 档 | 循环倍数 | 同构倍数 | 主题倍数 | 收听倍数 | 精听学习（分钟） | 泛听学习（分钟） | 学习杠杆 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 保守 | 4 | 2 | 0 | 1.0 | 52 | 26 | 6.0 |
| 基准 | 6 | 4 | 2 | 1.15 | 78 | 90 | 12.9 |
| 乐观 | 8 | 6 | 6 | 1.3 | 104 | 203 | 23.6 |

泛听学习在表中四舍五入到整数。基准的精确值是 1.15 × 78 = 89.7，合计 167.7，167.7 ÷ 13 = 12.9。乐观的精确值是 1.3 × 156 = 202.8，合计 306.8，÷ 13 = 23.6。

「每月精听 45 分钟、泛听 225 分钟」合计 270 分钟。母卡仍为 13 分钟时，总杠杆为 270 ÷ 13 = 20.8，落在乐观档附近。其中精听 45 ÷ 13 = 3.5 倍句循环，低于基准的 6 倍。泛听 225 分钟对应每分钟母卡约 15 分钟额外音频。这个倍数把内容乘法算进了学习杠杆。基准食谱把精听学习定为 78 分钟、泛听学习定为 90 分钟。

主题音频在基准档是 26 分钟，来自用户已有权持有的文件，不计入合成账单。没有这样的文件时，主题倍数按 0，学习杠杆变为 6 + 1.15 × 4 = 10.6，精听学习仍为 78 分钟，泛听学习为 1.15 × 52 = 60 分钟。

## 8. 音频供给

生成分钟 = 母卡 + 同构卡。主题卡不合成。

推荐配比，按生成分钟：

| 引擎 | 占比 | 用途 |
| --- | --- | --- |
| 豆包语音合成模型 3.0（Seed-TTS 3.0） | 20% | 全部母卡。日语学习语速下约 0.061 元/分钟 |
| Kokoro-82M | 80% | 全部同构卡。本地 CPU，Apache-2.0 |
| 豆包音频生成模型 1.0（Seed-Audio 1.0） | 0% | 需要多说话人表演时另行打开，个人每月最多 10 分钟，1 元/分钟 |
| 外部切片 | 不占生成分钟 | 公共池为 0。私人池只接收用户声明有权持有的文件 |

日语单价的算法：学习语速每分钟 300 个显示字符，其中 35% 为汉字。计费字符 = 300 × (0.35 × 2 + 0.65 × 1) = 405。后付费 1.5 元 / 万计费字符，405 / 10000 × 1.5 = 0.06075 元/分钟，表内写作 0.061。

公共快照的默认同构引擎是 Kokoro。VOICEVOX 软件本身可免费使用，生成语音必须服从每个声库的署名和商用条款，并在向他人再许可时把这些义务一并带上。公共 `latest.json` 没有稳定的署名位，因此公共池不用 VOICEVOX。私人卡片的 `source.agent` 可以写成 `VOICEVOX:声库名`。

版权边界：公共桶里的音频是合成输出且模型许可允许再分发，或是项目持有书面许可的录音。协议里没有抓取节目、播客、视频站或教材的工具。研究用语料若禁止再分发，不进入公共快照。私人桶只存该用户令牌写下的对象，经 Worker 鉴权读取。

共享池的母卡产量不随用户数线性增长：1 人用个人食谱的 13 分钟；2–100 人每月 30 分钟母卡；101–1000 人每月 60 分钟母卡。个性化的簇由用户自己的供应商密钥合成，不进 ListenFeed 的账单。

## 9. 月账单

账单只计四项：母卡的 Seed-TTS、打开时的 Seed-Audio、剧本的模型调用、超出 R2 免费档的存储。对齐、Workers、Neon 在下述请求形态下为 0。

剧本调用按每个母卡分钟 1800 token 输入、3500 token 输出，单价取小模型公开量级 0.15 美元与 0.60 美元 / 百万 token，合每母卡分钟 0.02 元。换成 3 美元与 15 美元 / 百万 token 的模型时，此项约为 0.42 元/母卡分钟，仍然小于一分钟 Seed-Audio。

存储按每用户每月 90 MB 私人音频。R2 免费档 10 GB。超出部分 0.015 美元/GB·月。1000 用户为 90 GB，计费 80 GB，合 8.64 元。100 用户约 9 GB，仍在免费档。

| 规模 | 推荐配比，项目月账单（元） | 折合单用户（元） | 同构也改为 Seed-Audio，项目月账单（元） | 折合单用户（元） |
| --- | --- | --- | --- | --- |
| 1 人，基准食谱 | 1.05 | 1.05 | 65.3 | 65.3 |
| 100 人，共享母卡 30 分钟 | 2.42 | 0.024 | 6 530 | 65.3 |
| 1000 人，共享母卡 60 分钟，含私人存储 | 13.5 | 0.014 | 65 300 | 65.3 |

1 人的 1.05 元 = 13 × 0.06075 + 13 × 0.02。100 人的 2.42 元 = 30 × 0.06075 + 30 × 0.02。1000 人的合成与剧本为 60 × 0.06075 + 60 × 0.02 = 4.85，加存储 8.64，得 13.5。

按人代付且同构改为 Seed-Audio 时，基准生成分钟为 13 × 5 = 65，65 × 1 元 + 0.26 元剧本 = 65.3 元/人，再乘人数。1000 人一列的 65 300 元含每人剧本，存储相对此项可以忽略，表中不再单列。

推荐配比下，保守档与乐观档的付费分钟仍是 13 分钟母卡，月账单仍是 1.05 元。杠杆从 6.0 增到 23.6 不增加合成账单。账单上升来自两处：项目替每个用户付个性化合成，或把同构分钟标成 Seed-Audio。

Workers 免费档为每天 10 万次请求，付费档月费 5 美元起、含 1000 万次请求。公共音频由 R2 直接读出，不经 Worker。1000 人的 MCP 与私人签名 URL 仍按这个免费档估算为 0。Neon 免费档为每项目 100 CU-小时与 1 GB；事件写入是短查询。离开免费档后的 Launch 计算为 0.106 美元/CU-小时。本账单按 scale-to-zero 的免费档记 0。

## 10. 外部用户接入

外部用户把自己的 Agent 接到 `POST /mcp`，令牌范围是 `private:read`、`private:write`、`learner:read`。公共范围不发给外部用户。

一次簇的调用顺序与第 5.6 节的提示词相同。冷启动时 `get_learner_snapshot` 的 `coldStart` 为真，用户在 `focus` 里给出最多 8 个词。本地 CLI 做五件事：保存簇运行的副本、调用合成、计算 `sha256` 并 PUT、跑第 6 节门禁、在通过后 `publish_pool`。CLI 的副本路径由用户自定，服务端以 `put_generation_run` 为准。

摩擦与配套：

| 摩擦 | 配套 |
| --- | --- |
| 作答只在浏览器本地，Agent 看不到错词 | 冷启动用 `focus`。浏览器同步上线后只持有 `learner:write` |
| 旧文档写八个工具，代码有 `lookup_vocab` | 提示词写明先 `lookup_vocab` 再 `upsert_card` |
| 一张令牌既能读私人池又能发公共池 | 内容令牌与公共令牌分开签 |
| 预签名 15 分钟，PUT 失败后卡片写不进去 | CLI 用同一哈希重取 URL；`AUDIO_NOT_UPLOADED` 的 `retryable` 为真 |
| `upsert_card` 的 schema 很长 | 模板以 `listenfeed://templates` 为准，提示词不复制 schema |
| 门禁不在 Worker 里，缺省 `autoPublish` 会直接上架 | 簇写入缺省 `autoPublish: false`，CLI 在 `qa` 之后才 `publish_pool` |

Cursor、Claude Desktop、OpenClaw 与定时脚本都走同一个 HTTP 端点。宿主负责让人确认工具调用。ListenFeed 负责范围、简报上限、幂等编号和 `reviewing` 状态。

## 11. 取数

| 项 | 数 | 出处 |
| --- | --- | --- |
| Seed-TTS 3.0 后付费 | 1.5 元/万计费字符；汉字计 2 | 火山引擎豆包语音价格说明，页面更新时间 2026-11-23 |
| Seed-Audio 1.0 后付费 | 1 元/分钟，按原始时长 | 同上 |
| Azure Neural TTS | 15 美元/百万字符；日语 300 显示字符合 0.032 元/分钟 | Azure Speech 刊例；VoiceCost 于 2026-12-15 核对为 15 美元/百万字符 |
| ElevenLabs v4 | 0.08 美元/千字符；日语 300 显示字符合 0.173 元/分钟 | elevenlabs.io/pricing/api |
| `gpt-4o-mini-tts` | 音频输出 12 美元/百万 token，厂商估约 0.015 美元/分钟；弃用，2027-01-06 下线 | OpenAI 模型页；SILMA 价格对照写明下线日，文章日期 2026-10-05 |
| Kokoro-82M | Apache-2.0；日语预置音色；4 核 CPU 上一段 17.7 秒日语音频 RTF 1.12 | 模型许可；TTS Navi 实测，2026-12-06 |
| CosyVoice 2 日语 | CER 18.79%，NMOS 3.42 | CosyVoice 2 论文表 9 |
| Fish Audio S2 日语 | 厂商多语测试集 WER 2.760% | Fish Audio S2 技术报告表；许可条款见 Fish Audio Community License，含收入上限与托管禁则 |
| VOICEVOX | 软件可商用可非商用；语音遵循各声库，再许可时须传递署名义务 | voicevox.hiroshiba.jp/term |
| WhisperX 日语 | 与人手字幕比，平均误差 324 毫秒；终点在 300 毫秒内占 37% | kugiri 仓库对 TEDxJP 24 段各 1 分钟的测量 |
| 英文词界 MAE | WhisperX 46.9 毫秒，stable-ts 77.5 毫秒，MMS torchaudio 37.5 毫秒；WhisperX RTF 0.033 | Where Words Begin and End，TIMIT，2026-10-19 预印本 |
| aeneas 日语 | 小样本起点中位 2.70 秒、终点中位 3.66 秒 | 20 句演示样本，作者声明不是千小时排名 |
| Workers | 免费档每天 10 万请求；付费档 5 美元/月起，含 1000 万请求 | Cloudflare Workers 价格页 |
| R2 | 免费档 10 GB、Class B 1000 万次；标准存储 0.015 美元/GB·月；出口免费。2027-01-01 及之后新开通的按量订阅为 0.0185 美元/GB·月 | Cloudflare R2 价格页 |
| Neon | 免费档每项目 100 CU-小时、1 GB；Launch 计算 0.106 美元/CU-小时 | Neon 计划文档，更新于 2026-12-11 |

本文件没有 ListenFeed 自己的听辨实验。引擎取舍用的是上表里的标价、许可和已发表误差。Azure Neural 的日语听感没有放进取数表，因此母卡引擎仍是 Seed-TTS 3.0。
