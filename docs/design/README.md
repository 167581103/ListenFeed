# ListenFeed 架构、数据协议与交互设计规范（Design Specs）

本目录是 ListenFeed 前端容器、前后端 JSON 流协议以及所有交互卡片（`InteractiveCard`）的**唯一设计权威源（Single Source of Truth）**。

## 为什么采用「设计稿与协议先行」链路

此前「直接改业务组件 -> 本地构建 -> 推预览环境上真机看效果 -> 返工改布局/改音频状态」的链路成本高，且容易把**容器职责**（全屏滑动、音频生命周期、安全区布局）与**题型职责**（单选、精听、多选、对话、游戏）耦合在同一个组件和同一张平铺数据库表里。

自本版本起，任何新题型或交互变更统一遵循以下四步链路：

```text
1. 交互设计稿 & JSON 协议定稿 (docs/design/ + 原型沙盒评审)
        ↓
2. 协议 Schema 与纯函数校验器单测 (lib/protocol/ + scripts/cms/validate)
        ↓
3. 独立 InteractiveCard 组件实现与注册 (components/cards/<feed_type>)
        ↓
4. 端到端验证与静态快照发布
```

---

## 核心架构分层

```text
┌──────────────────────────────────────────────────────────────────────┐
│ 1. FeedStream                                                         │
│    拉取 CDN JSON 流 · 去重选片                                        │
└──────────────────────────────────┬───────────────────────────────────┘
                                   ▼
┌──────────────────────────────────────────────────────────────────────┐
│ 2. 三区壳子                                                           │
│    顶部 · 可交互区 · 最下方的播放器                                  │
│    左滑打开账号，右滑打开精听页                                      │
└──────────────────────────────────┬───────────────────────────────────┘
                                   ▼
┌──────────────────────────────────────────────────────────────────────┐
│ 3. 卡片模板                                                           │
│    先从 CDN 拉取模板（布局 / 渲染器 / 槽位）                          │
│    再把卡片 JSON 里的 data 填进去                                     │
│    前期渲染器：choice（选题）、read（阅读）                           │
└──────────────────────────────────────────────────────────────────────┘
```

可交互区不再拆成固定的内容区和按钮区。模板自己决定里面怎么排。

---

## 文档目录索引

### 基础架构与通用规范
1. [01-feed-json-protocol.md](./01-feed-json-protocol.md) —— 前后端 JSON 流与 Neon `jsonb` 扩展。卡片业务数据放在 JSON 内，不进壳子。
2. [02-feed-shell-and-gestures.md](./02-feed-shell-and-gestures.md) —— 三区壳子：顶部、可交互区、最下方的播放器。左滑打开账号，右滑打开精听页。
3. [03-card-templates.md](./03-card-templates.md) —— 模板从 CDN 拉取，数据从卡片 JSON 填入。前期是选题和阅读。
4. [04-mcp-and-pools.md](./04-mcp-and-pools.md) —— 公共池与私人池，按 tag 隔离的静态快照。MCP 协议见 [mcp.md](../mcp.md)。
5. [05-logging-and-observability.md](./05-logging-and-observability.md) —— 后端日志与可观测性：`X-Request-Id`、结构化宽事件、Postgres 错误归因、脱敏边界与 OTLP 扩展。

### 以后的题型稿
下面这些稿子描述以后可以做成模板的交互。当前壳子不给它们预留固定底栏，也不再用左右滑进出精听。前期真正实现的只有 `choice` 和 `read`，见 [03-card-templates.md](./03-card-templates.md)。

| 类型标识 (`feed_type` / `card_type`) | 定位与适用场景 | 阶段 | 设计稿与协议文档 |
| --- | --- | --- | --- |
| `single_choice` | 经典单选听力卡（播至阈值渐显选项，可挂接精听右抽屉） | Phase 1 | [cards/single-choice.md](./cards/single-choice.md) |
| `audio_story` | 无选择题纯听主卡（新闻播报/播客导听，引导左滑或点进精听） | Phase 1 | [cards/audio-story.md](./cards/audio-story.md) |
| `sentence_listening` | 逐句精听卡片（既可独立做主卡，也可挂在任意主卡右抽屉） | Phase 1 | [cards/sentence-listening.md](./cards/sentence-listening.md) |
| `multi_choice` | 多选听力卡（多项勾选 + 底部固定提交栏 + 漏选/错选反馈） | Phase 2 | [cards/multi-choice.md](./cards/multi-choice.md) |
| `question_group` | 一音多题题组卡（长对话共享音频 + 子题分段切换器） | Phase 2 | [cards/question-group.md](./cards/question-group.md) |
| `shadowing` / `dialogue` | 跟读打分卡 & 角色扮演对话卡（录音互斥、分词发音反馈） | Phase 3 | [cards/shadowing-and-dialogue.md](./cards/shadowing-and-dialogue.md) |
| `word_order_game` | 听音词块拼句微游戏卡（词块入槽/撤回 + 语序校验） | Phase 3 | [cards/word-order-game.md](./cards/word-order-game.md) |
