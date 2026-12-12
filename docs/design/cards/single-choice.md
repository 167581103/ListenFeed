# Card Spec · `single_choice`（单选听力卡片）

## 1. 适用场景与定位
标准短对话/独白单选听力理解卡。默认先盲听音频，避免学习者提前扫读选项猜题；播放接近尾声时平滑展示选项，单击即完成判分。支持可选挂载 `sentence_listening` 右侧精听抽屉。

---

## 2. 界面线框设计稿（Zone A–D）

```text
┌──────────────────────────────────────────┐
│ EN · B1                             #16  │ Zone A: Top Chrome
├──────────────────────────────────────────┤
│ Why did the customer change her drink    │ Zone B: Shared Media Anchor
│ order?                                   │
│ ━━━━━━━━━━━━━━━━━━──────────        (↺)  │
├──────────────────────────────────────────┤
│                                          │ Zone C: Dynamic Stage (scrollable)
│  ┌────────────────────────────────────┐  │
│  │ The espresso machine is being...   │  │ ← 未达 reveal_ratio (0.68) 时渐隐不可点；
│  └────────────────────────────────────┘  │   到达阈值后依次淡入
│  ┌────────────────────────────────────┐  │
│  │ Oat milk is out of stock...   [✓]  │  │ ← 选后反白高亮正确项
│  └────────────────────────────────────┘  │
│  ┌────────────────────────────────────┐  │
│  │ ~~She wants decaf for the...~~     │  │ ← 若选错，所选错项加删除线，其余弱化
│  └────────────────────────────────────┘  │
│  ┌────────────────────────────────────┐  │
│  │ Iced drinks are half price...      │  │
│  └────────────────────────────────────┘  │
│                                          │
├──────────────────────────────────────────┤
│  [               精听 →               ]  │ Zone D: Bottom Action Dock
└──────────────────────────────────────────┘   (仅当 drawers.right 存在时显示)
```

---

## 3. 交互状态机

1. **盲听态 (`LISTENING_HIDDEN`)**：进入卡片自动播放主音轨，选项列表透明度为 `0`（不响应点击，但预先占位防止布局跳动）。
2. **待选态 (`OPTIONS_REVEALED`)**：播放进度达到 `payload.reveal_ratio`（默认 `0.68`）或音频播放结束时，选项按 `70ms` 阶梯延迟渐显，允许点击。
3. **已判分态 (`ANSWERED`)**：
   - 点击任一选项立即锁定结果（无需二次点提交，保持刷流轻快感）；
   - 正确项反色强提示（深底白字）；
   - 若用户点错，用户所选项显示删除线，其余非正确项降低不透明度至 `0.32`；
   - 若 `payload.explanation` 存在，在选项下方展开简短解析。
4. **进精听抽屉（可选）**：若该 Feed 配置了 `drawers.right`，任意时刻点击底部「精听」或左滑均可进入逐句精听，返回后保留已选作答状态。

---

## 4. `payload` 数据契约

```ts
export type SingleChoicePayload = {
  question: string;
  options: Array<{
    id: string;     // 稳定选项键，如 "a", "b", "c", "d"
    label: string;
  }>;
  answer_id: string;
  /** 揭示选项的播放进度比例，默认 0.68；设为 0 表示一进入即展示选项 */
  reveal_ratio?: number;
  /** 是否按 (feed_id, content_version) 确定性洗牌选项顺序，默认 true */
  shuffle_options?: boolean;
  /** 答后展示的简短解析（可选） */
  explanation?: string;
};
```

### 校验规则
- `question` 非空字符串；
- `options` 长度 `2..6`，`id` 唯一且非空；
- `answer_id` 必须命中 `options` 中的某个 `id`；
- `reveal_ratio` 若提供须满足 `0 <= reveal_ratio <= 1`。
