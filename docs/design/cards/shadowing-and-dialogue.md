# Card Spec · `shadowing` & `dialogue`（跟读打分与角色对话卡片）

## 1. 适用场景与定位
口语输出与沉浸式对话交互范式（Phase 3 扩展卡片，协议层现已预留）：
- **`shadowing`（单句跟读卡）**：听母语示范音 -> 底部按住/点击录音跟读 -> 展示词级流利度/准确度反馈与回放对比。
- **`dialogue`（多轮角色扮演卡）**：AI/预设音频播完上文角色台词 -> 轮到用户扮演指定角色开口或选择回应 -> 推进下一轮对话。

---

## 2. 界面线框设计稿（Zone A–D · 以 `shadowing` 为例）

```text
┌──────────────────────────────────────────┐
│ JA · N4                             #19  │ Zone A: Top Chrome
├──────────────────────────────────────────┤
│ 听示范后跟读商务致谢句                    │ Zone B: Shared Media Anchor
│ ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━      (↺)  │
├──────────────────────────────────────────┤
│  ┌────────────────────────────────────┐  │ Zone C: 目标句与发音反馈舞台
│  │ お忙しいところ、ご確認いただき       │  │
│  │ ありがとうございます。               │  │
│  │ おいそがしいところ、ごかくにん...    │  │
│  │ 感谢您在百忙之中抽空确认。           │  │
│  └────────────────────────────────────┘  │
│  ┌────────────────────────────────────┐  │
│  │ 流利度 92 · 语调 89     [回听我的录音]│  │ ← 录音评测完成后展示
│  └────────────────────────────────────┘  │
├──────────────────────────────────────────┤
│  [             按住跟读录音             ] │ Zone D: Bottom Action Dock
└──────────────────────────────────────────┘
```

---

## 3. 音频与麦克风互斥规范

1. **录音抢占**：用户触发「跟读录音」时，`FeedEntityShell` 必须立即暂停背景示范 `<audio>`，避免扬声器回声串入麦克风。
2. **切流自动释放**：用户上下滑离开当前 Feed（`isActive = false`）时，立即中止 `MediaRecorder` 并释放麦克风轨道句柄，绝不在后台持续占用录音指示灯。

---

## 4. `payload` 数据契约

```ts
export type ShadowingPayload = {
  prompt: string;
  target_line: string;
  phonetic_hint?: string; // 假名注音或 IPA 音标
  translation?: string;
  /** 分词列表，用于词级发音高亮反馈 */
  tokens?: string[];
  /** 若示范句只是长音频中的一截，可指定起止毫秒 */
  start_ms?: number;
  end_ms?: number;
};

export type DialogueTurn = {
  turn_id: string;
  role: "partner" | "learner";
  speaker_label: string;
  line: string;
  translation?: string;
  /** 对应 media.tracks 中的分轨键名，或主轨起止区间 */
  track?: string;
  start_ms?: number;
  end_ms?: number;
};

export type DialoguePayload = {
  scenario_title: string;
  learner_role: string;
  turns: DialogueTurn[];
};
```
