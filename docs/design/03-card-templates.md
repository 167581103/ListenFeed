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

`renderer` 是前端已经实现的渲染器名字。前期只有两个：

| 模板 | 渲染器 | 卡片数据 |
| --- | --- | --- |
| `choice@1` | `choice` | `title`、`options[]`、`answerId`、`revealRatio` |
| `read@1` | `read` | `title`、`blocks[]`（speaker / text / translation / terms）、可选 `notes` |

现有已发布快照还是旧的题目结构。前端在进壳子之前把它投影成上面的卡片数据：有选项的用 `choice`，逐句文稿、没有选项的用 `read`。以后发布任务可以直接写出 `template_id` 和 `data`，投影就可以去掉。

新的交互先加渲染器，再发一份新模板。壳子、播放器和账号页不用为每一种题型改结构。
