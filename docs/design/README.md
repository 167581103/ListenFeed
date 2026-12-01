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
│ 1. FeedStream (流调度层)                                              │
│    拉取 CDN JSON 流 (latest.json + page-NNNNN.json) · 去重选片 · 预取 │
└──────────────────────────────────┬───────────────────────────────────┘
                                   ▼
┌──────────────────────────────────────────────────────────────────────┐
│ 2. FeedEntityShell (单条 Feed 实体容器 · 100svh)                      │
│    • Viewport Safe Frame (Zone A 顶栏 / B 媒体锚点 / C 舞台 / D 底栏) │
│    • Horizontal Deck (Primary [0] 主卡 ⇄ Right Drawer [+1] 伴随抽屉) │
│    • Media Controller (统一音频状态机：连续流 / 单句区间锁 / 完整回听) │
└──────────────────────────────────┬───────────────────────────────────┘
                                   ▼
┌──────────────────────────────────────────────────────────────────────┐
│ 3. CardRegistry[feed_type] (动态卡片插件层)                           │
│    按 JSON 中的 feed_type / card_type 动态渲染独立卡片组件            │
│    single_choice | audio_story | sentence_listening | multi_choice   │
│    question_group | shadowing | dialogue | word_order_game | ...     │
└──────────────────────────────────────────────────────────────────────┘
```

---

## 文档目录索引

### 基础架构与通用规范
1. [01-feed-json-protocol.md](./01-feed-json-protocol.md) —— **前后端 JSON 流协议与 Neon `jsonb` 动态存储规范**（`FeedEnvelope` 信封结构、多音轨清单、伴随抽屉槽位、数据库零 DDL 扩展方案、版本兼容策略）。
2. [02-feed-shell-and-gestures.md](./02-feed-shell-and-gestures.md) —— **Feed 实体容器、四区安全视口骨架、二维手势路由与音频状态机规范**（对标 TikTok / Duolingo / Spotify 交互范式，从结构上根治控件裁切、手势串轴、返回重播/静音问题）。

### 各类型 Feed 交互设计稿与载荷契约（Per-Type Specs）
每种 `feed_type`（及可挂载抽屉的 `card_type`）均保有独立的线框设计稿、状态流转图与 `payload` JSON 契约：

| 类型标识 (`feed_type` / `card_type`) | 定位与适用场景 | 阶段 | 设计稿与协议文档 |
| --- | --- | --- | --- |
| `single_choice` | 经典单选听力卡（播至阈值渐显选项，可挂接精听右抽屉） | Phase 1 | [cards/single-choice.md](./cards/single-choice.md) |
| `audio_story` | 无选择题纯听主卡（新闻播报/播客导听，引导左滑或点进精听） | Phase 1 | [cards/audio-story.md](./cards/audio-story.md) |
| `sentence_listening` | 逐句精听卡片（既可独立做主卡，也可挂在任意主卡右抽屉） | Phase 1 | [cards/sentence-listening.md](./cards/sentence-listening.md) |
| `multi_choice` | 多选听力卡（多项勾选 + 底部固定提交栏 + 漏选/错选反馈） | Phase 2 | [cards/multi-choice.md](./cards/multi-choice.md) |
| `question_group` | 一音多题题组卡（长对话共享音频 + 子题分段切换器） | Phase 2 | [cards/question-group.md](./cards/question-group.md) |
| `shadowing` / `dialogue` | 跟读打分卡 & 角色扮演对话卡（录音互斥、分词发音反馈） | Phase 3 | [cards/shadowing-and-dialogue.md](./cards/shadowing-and-dialogue.md) |
| `word_order_game` | 听音词块拼句微游戏卡（词块入槽/撤回 + 语序校验） | Phase 3 | [cards/word-order-game.md](./cards/word-order-game.md) |
