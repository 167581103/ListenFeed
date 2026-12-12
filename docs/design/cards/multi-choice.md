# Card Spec · `multi_choice`（多选听力卡片）

## 1. 适用场景与定位
面向会议纪要、多要点通知、高阶听力（B2–C2 / 雅思多选题）场景。与单选题「一点即判」不同，多选题允许反复勾选/取消多个选项，通过 `Zone D` 底部固定按钮统一提交判分。

---

## 2. 界面线框设计稿（Zone A–D）

```text
┌──────────────────────────────────────────┐
│ EN · B2                             #17  │ Zone A: Top Chrome
├──────────────────────────────────────────┤
│ Which TWO blockers were raised during    │ Zone B: Shared Media Anchor
│ the release standup?                     │
│ ━━━━━━━━━━━━━━━━━━──────────        (↺)  │
├──────────────────────────────────────────┤
│ 请选择 2 项                              │ Zone C: Dynamic Stage (scrollable)
│  ┌────────────────────────────────────┐  │
│  │ [ ] iOS push certificate expires   │  │
│  └────────────────────────────────────┘  │
│  ┌────────────────────────────────────┐  │
│  │ [✓] Payment webhook latency spiked │  │ ← 选中态描边高亮，再次点击可取消勾选
│  └────────────────────────────────────┘  │
│  ┌────────────────────────────────────┐  │
│  │ [✓] German strings are missing     │  │
│  └────────────────────────────────────┘  │
│  ┌────────────────────────────────────┐  │
│  │ [ ] DB migration failed on dry-run │  │
│  └────────────────────────────────────┘  │
├──────────────────────────────────────────┤
│  [          确认提交 (已选 2/2)        ]  │ Zone D: Bottom Action Dock
└──────────────────────────────────────────┘   (未满 min_select 时置灰禁用)
```

---

## 3. 交互状态机

1. **盲听渐显**：与 `single_choice` 一致，达 `reveal_ratio` 后解锁选项。
2. **勾选态 (`SELECTING`)**：
   - 点击选项切换选中布尔值；若设置了 `max_select` 且已满额，提示先取消一项或自动替换最早选中的项（默认达到上限未勾选项轻置灰防误选）。
   - `Zone D` 主按钮实时显示 `确认提交 (已选 k 项)`，当 `selected.size >= min_select` 时激活可点。
3. **提交判分态 (`SUBMITTED`)**：
   - **选对项**（选中且在 `answer_ids` 中）：实心高亮 + `✓`；
   - **漏选项**（未选但在 `answer_ids` 中）：虚线高亮边框 + `漏选` 标记；
   - **错选项**（选中但不在 `answer_ids` 中）：删除线 + 弱化；
   - 若挂载了 `drawers.right` 精听抽屉，`Zone D` 主按钮在提交后切换为「进入精听核对原文 →」。

---

## 4. `payload` 数据契约

```ts
export type MultiChoicePayload = {
  question: string;
  options: Array<{ id: string; label: string }>;
  answer_ids: string[];
  /** 最少必选数量，默认 2 */
  min_select?: number;
  /** 最多可选数量（如双选题设为 2；不定项多选不设上限） */
  max_select?: number;
  reveal_ratio?: number;
  shuffle_options?: boolean;
  explanation?: string;
};
```

### 校验规则
- `options.length >= 3`，`answer_ids.length >= 1` 且全部存在于 `options`；
- `1 <= (min_select ?? 1) <= (max_select ?? options.length)`。
