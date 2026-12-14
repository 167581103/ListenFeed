# 03 · 卡片模板与卡片数据

一条 Feed 的画面由两份东西拼出来：

1. **模板**：描述「长什么样、用哪种渲染器、数据槽位叫什么」。放在 CDN，按 `template_id` + `version` 拉取。开发环境用同源静态文件 `/templates/<id>/<version>.json`，线上把 `NEXT_PUBLIC_TEMPLATE_BASE_URL` 指到同一套文件所在的 CDN 即可。
2. **卡片数据**：描述「这一条的具体内容」。放在 Feed JSON 里，不放进模板。

```text
CDN 模板  choice/1.json  ──┐
                           ├── 渲染器按 binds 取字段，画出可交互区
卡片 JSON data             ──┘
```

## 模板文件

```json
{
  "template_id": "choice",
  "version": 1,
  "renderer": "choice",
  "binds": {
    "title": "title",
    "options": "options",
    "answerId": "answerId",
    "revealRatio": "revealRatio"
  }
}
```

`renderer` 是前端已经实现的渲染器名字。

| 模板 | 渲染器 | 卡片数据 |
| --- | --- | --- |
| `choice@1` | `choice` | `title`、`options[]`、`answerId`、`revealRatio` |
| `read@1` | `read` | `title`、`blocks[]`（speaker / text / translation / terms）、可选 `notes` |
| `composite@1` | `composite` | `title`、`presentation`、`tasks[]`（最多 3 项） |

`composite@1` 的模板文件：

```json
{
  "template_id": "composite",
  "version": 1,
  "renderer": "composite",
  "binds": {
    "title": "title",
    "presentation": "presentation",
    "tasks": "tasks"
  }
}
```

### composite@1

有任务时，主卡默认显示交互视图（标题、可选导语与当前一道任务）。多于一步时，任务区顶部提供可点击的步骤切换条（显示题号与判分状态），可随时在各题之间切换。标题右侧提供「原译文 / 交互」切换按钮，一键切到原译文视图。无任务时，直接显示展开的原译文视图。

`presentation`：

| 字段 | 内容 |
| --- | --- |
| `kind` | `brief`、`article`、`dialogue`（决定原译文视图的排版形态） |
| `summary` | 可选 `LocalizedText`。导语或背景 |
| `blocks` | 可选，缺省 `[]`。省略时原译文视图直接复用卡片的 `transcript`。每项 `text` 为非空字符串，`speaker`、`translation` 为可选 `LocalizedText`，`terms` 缺省 `[]`（支持 `LocalizedTerms`） |
| `notes` | 可选 `LocalizedText`。原译文展开后显示 |

`tasks` 缺省 `[]`，最多 3 项。同一张卡里 `id` 不重复。

| 字段 | 内容 |
| --- | --- |
| `id` | 非空字符串 |
| `kind` | `single_choice`、`cloze` |
| `prompt` | 非空 `LocalizedText` |
| `revealMode` | `before`、`at_ratio`、`after`。缺省：`single_choice` 为 `at_ratio`，`cloze` 为 `before` |
| `revealRatio` | 缺省 `0.68`。0 到 1 |
| `evidenceSentenceIndex` | 可选，非负整数，指向 `transcript` 的下标 |

`single_choice` 另有 `options`（2 到 6 项，`id` 不重复，`label` 为 `LocalizedText`）和 `answerId`。`cloze` 另有 `segments`：`{ type: "text", value }` 或 `{ type: "blank", id, answer, choices }`。空位 1 到 5 个，`choices` 为 2 到 6 个且包含 `answer`。

多语解析：`LocalizedText` 为纯字符串或 `{ en, "zh-CN", ja }` 对象，`LocalizedTerms` 为字符串数组或 `{ en, "zh-CN", ja }` 对象。界面文案、频道名、卡片标题/导语/题干/选项按界面语言解析；译文、术语解释和学习笔记按账号页设置的译文语言解析（默认跟随界面语言），按「目标语言 → `en` → 首个可用值」回退。目标语音频原文（`transcript[].line`、`blocks[].text`、`cloze` 的文本与候选词）保持纯字符串。精听页展开原文后，译文默认以矩形遮蔽，点击后按句显示。

`revealMode`：

| 值 | 当前步何时出现 |
| --- | --- |
| `before` | 立刻 |
| `at_ratio` | `progress >= revealRatio` |
| `after` | `progress >= 0.98` |

当前步出现之后保持出现。播放进度回落时，这一步仍保持出现。未出现时，任务区显示「先听音频」。

原译文视图：有任务且尚未全部答完时，保留对话/文章结构，原文和译文用矩形遮蔽。点击任意矩形后提示是否提前查看，确认后展开。全部做完后自动展开，完成区也提供直接切入原译文的入口。

当前步判分之后：答错且该题有 `evidenceSentenceIndex` 时，显示「精听第 N 句」，N 为下标加 1。点击后打开精听，并从该句播放。还有下一步时，主按钮是「下一步」。

载体按 `kind` 从 `PRESENTATION_RENDERERS` 取渲染器：`brief`、`article`、`dialogue`。任务按 `kind` 从 `TASK_RENDERERS` 取渲染器：`single_choice`、`cloze`。

`cloze` 把文本和空位排在同一行。有 `evidenceSentenceIndex` 时，句子末尾提供精准播放按钮，点击直接播放该对应句子。点当前空位，再点候选词。每个空位都有词之后可以提交。判分后，每个空位标出对错；答错的空位旁边是正确答案。

卡片的练习进度、作答记录与原译文解锁状态按卡片 ID 保存在本地浏览器中，切卡或刷新后自动恢复。全部做完后（以及原译文视图在已有作答时），提供「重新播放并练习」按钮，点击后清空该卡练习状态并从头重新播放整段音频。

写入后的条目：`question` 使用 `title`。`notes` 使用 `presentation.notes`。`data` 是整份卡片数据。`tasks` 为空时 `learningMode` 为 `sentence-listening`，否则为 `quiz`。

现有已发布快照还是旧的题目结构。前端在进壳子之前把它投影成上面的卡片数据：有选项的用 `choice`，逐句文稿、没有选项的用 `read`。快照里已经带有 `templateId` 和 `data` 时，`choice@1`、`read@1`、`composite@1` 直接使用这份数据。
