# 听觉信号层

听的动作先落在句上。词条状态只接受点到某一个义项的信号。评分只来自检索。

## 1. 现状

精听页 `ListeningSheet` 对当前句做三件事：重播调用 `playSegment(startMs, endMs)`，点「听懂了」后展开说话人、原文、翻译和术语，翻译可以再单独揭开。展开后的原文由 `TokenizedSentence` 按 `transcript[].tokens` 切成可点词，点中后 `WordLookupPopup` 打开词典，并请求 `GET /vocab/:vocabId/occurrences`。

复合卡 `CompositeTemplate` 把练习记在 `localStorage` 键 `listenfeed.practice.v1`。一条 `CompositePracticeState` 含 `step`、`grades`、`answers`、`locks`、`unlockedEarly`。提前解锁把 `unlockedEarly` 设为 true。`single_choice` 和 `cloze` 各判一次分，答错且题目带 `evidenceSentenceIndex` 时可以跳到那一句。`seen-store` 的 `listenfeed.seen.v1` 只记录卡片被看过的时间。

词表在 Neon。`vocab_entries` 是词条（lemma、reading、pos、homonym_id、senses）。`vocab_occurrences` 把词条指到某张卡的某一行、某一个 token。`extractCardOccurrences` 写入的 `start_ms` / `end_ms` 是这一行的句级时间，同一行的每个 token 抄同一对数字。快照 `PublishedItem` 带 `glossary` 和 `tokens`，Feed 滚动只读 CDN。

播放器 `useFeedAudio` 有句级 `playSegment` 和任意 `seek`。进度条能回到某一句，不能回到某一个词。

对照已经在用的工具：LingQ 和 Lute 的词状态来自学习者在弹层里点选。Yomitan 加 asbplayer 由学习者选定词，句子和音频作为这个词的载体送进 Anki。Anki 的 FSRS 只吃四档评分。这些实现都不从“一句又听了一遍”推出“这句里每个词都没记住”。

## 2. 名字

| 名字 | 是什么 |
| --- | --- |
| 信号 | 一次可记录的动作，带粒度和时间 |
| 句级疑点 | 附在某一句上的 0 到 1 的数。离开该句时，没有确认就丢弃 |
| 确认 | 句级疑点 ≥ 0.35 之后，展开原文 12 秒内第一次查词，且 4 秒内未撤销 |
| 词条状态 | 一个用户、一个 `vocab_id`、一个 `sense_index` 上的记忆与疑点 |
| 检索 | 带评分的信号。评分是 1 重来、2 困难、3 良好、4 简单 |
| 暴露 | 泛听完播对已有词条的计数。不写评分 |
| 实词 | `pos` 属于 noun、adverb、adjective、adj-i、adj-na、expression、verb 以及各日语动词类。particle、conjunction、interjection 不是实词 |
| 出题 | 只对不稳定词条出现的近音挖空或听写 |
| 载体 | 一次复习所用的卡片和句级音频区间 |
| 换载体 | 载体的 `feed_item_id` 不同于该词条的 `last_feed_item_id` |
| 同载体 | 载体的 `feed_item_id` 与 `last_feed_item_id` 相同 |
| 快照 | CDN 上的 `PublishedItem` |
| 稳定度 | FSRS-6 的 stability，单位是天 |
| 难度 | FSRS-6 的 difficulty，范围 1 到 10 |

全文用上表的名字。`vocab_entries` 仍叫词条，`vocab_occurrences` 仍叫出现。

## 3. 信号

句级疑点只活在当次句内：

```
句级疑点 = min(1,
  0.35 × max(0, 重播次数 − 1)
  + 0.25 × 回拖次数
  + 0.15 × 揭开翻译
  + 0.35 × 题目答错)
```

重播次数：同一句两次重播间隔 ≥ 700 毫秒才各计一次。回拖次数：播放头落在当前句的 `startMs`–`endMs` 内，并且相对回退 ≥ 400 毫秒，两次间隔 ≥ 1200 毫秒。揭开翻译和题目答错各是 0 或 1。页面不可见时这四项都不计数。

未确认的句级疑点不写入任何词条。

| 信号 | 裁决 | 写入 |
| --- | --- | --- |
| 单句重播 | 改造 | 句级疑点。不创建词条，不写评分 |
| 查词点击 | 改造 | 点中实词则该义项疑点升到 0.85，`lookups` +1。不写评分。同一词条、同一卡 30 秒内只记一次 |
| 揭开翻译 | 改造 | 句级疑点 +0.15。学习者用它核对已经听懂的句子，所以不写词条 |
| 提前解锁 | 改造 | 留在 `CompositePracticeState.unlockedEarly`。不进入词条状态 |
| 近音挖空 | 保留 | 实词上的检索。答错为重来，答对按第 7 节定档 |
| 听写 | 改造 | 契约里保留信号名。界面在换载体阶段、且该学习者打开听写之后才出现。空答或和目标表面重合不足四成的答案丢弃，不写评分 |
| 进度条回拖 | 改造 | 满足第 3 节间隔时计入句级疑点。出现表上的时间是句级的，回拖不指向词 |
| 泛听划走 | 改造 | 停留 < 1.2 秒或离开时进度 < 0.15，记为跳过。不写词条 |
| 泛听完播 | 改造 | 进度 ≥ 0.85 且本卡没有句级疑点 ≥ 0.35 时，对已有实词词条 `exposures` +1，疑点减 0.05，下限 0。同一词条、同一卡 12 小时内一次。不创建词条，不写评分 |
| 句内均摊 | 砍掉 | 不存在这一种写入。一次句级观察分不到句内各个词 |
| 选择题答错 | 改造 | 题目有 `evidenceSentenceIndex` 时，该句 `题目答错` 记 1，用来打开确认窗口。不写词条 |
| 挖空题空位 | 改造 | 答案字符串在证据句里只等于一个实词 token，且该 token 有 `vocabId` 时，成为这个义项的检索。对上多个、对上零个、或对上的不是实词，分数留在练习状态 |

句内均摊砍掉。一次对错只有一个数，句内有多个实词。每个实词各记一次失败，或各记这份失败的 1/N，都会给没卡住的词写入失败。HLR 的半衰期用的是已经点名到词位标签上的对错次数，不是从重播反推出来的标签。知识追踪在一步对应多个技能时要另选组合函数；一次合取观察确定不了是哪一个技能失败。

示例句「中国の真ん中と東のところは、四度から六度、寒くなります。」取 7 个实词，学习者只卡在其中 1 个。点中该词或一个词都没点时，均摊误伤 6 个实词，确认误伤 0。点错邻词时误伤 1 个，4 秒撤销把它清掉。

查词本身不写评分。词典是听的时候要用的工具，把打开词典记成重来会让人少查。

## 4. 确认

学习者把同一句听了三遍，句级疑点为 0.70。精听页不弹测验，原文仍隐藏。点「听懂了」之后词可以点，和现在的 `TokenizedSentence` 一样。此后 12 秒内第一次点开的实词记为确认：该义项疑点设为 0.85，词典照常打开，底部 4 秒可撤销。撤销记 `stuck_veto`，这次确认的疑点增量取消。

12 秒内没点词就进入下一句：句级疑点丢弃，所有词条不变。

确认创建词条状态（若还没有），阶段为 `new`，稳定度和难度为空，评分不写。

助词、连词、叹词点开只打开词典，不创建词条状态。

## 5. 出题

Feed 滚动的判定只用两份已经在本地的数据：快照里的 token / glossary，以及 `localStorage` 里的词条状态。滚动路径不请求 Worker。

`GlossaryEntry` 增加可选字段 `distractors`，2 到 4 个近音表面，在发布进快照时写好。没有这个字段的词不出近音挖空。

当前句已经播完一次之后，某个实词出题，当且仅当下面全部成立：

- 该 token 有 `vocabId`，`pos` 是实词，`distractors` 至少 2 个
- 本地已有这个义项的词条状态
- 本本地日还没对这个义项出过题，且本次打开以来出题少于 8 次
- 阶段是 `learning` 或 `relearning`，或疑点 ≥ 0.55，或 `due_at` 已到且稳定度 < 21 天
- 不同时满足：阶段 `review`、稳定度 ≥ 21 天、疑点 < 0.4、未到期

稳定词条不挖空、不听写。第一次遇见、还没有词条状态的词也不挖空，泛听保持连续。

挖空替换这一个 token。正确表面是 token 文本。答对、答错写入第 7 节的评分。跳过不写评分，疑点保持原值。

## 6. 词条状态

未登录与登录后使用同一个归约。未登录存在 `listenfeed.vocab.v1`。登录后把发件箱里的证据交给 Worker，由同一归约得到 Neon 里的行。服务端以 `(user_id, client_event_id)` 去重。

本地形态：

```ts
type Phase = "new" | "learning" | "review" | "relearning";

type VocabSenseState = {
  stability: number | null;
  difficulty: number | null;
  dueAt: number | null;
  lastReviewAt: number | null;
  reps: number;
  lapses: number;
  phase: Phase;
  suspicion: number;
  exposures: number;
  lookups: number;
  lastFeedId: string | null;
  lastSurface: string | null;
  updatedAt: number;
};

type EvidenceDraft = {
  clientEventId: string;
  vocabId: string;
  senseIndex: number;
  feedId: string | null;
  linePosition: number | null;
  tokenIndex: number | null;
  signal:
    | "lookup"
    | "stuck_confirm"
    | "stuck_veto"
    | "cloze_hit"
    | "cloze_miss"
    | "dictation_hit"
    | "dictation_miss"
    | "exposure";
  confidence: number;
  grade: 1 | 2 | 3 | 4 | null;
  carrier: "same" | "other" | null;
  occurredAt: number;
};

type VocabClock = {
  v: 1;
  states: Record<string, VocabSenseState>;
  outbox: EvidenceDraft[];
};
```

状态键是 `` `${vocabId}:${senseIndex}` ``。词条超过 2000 条时按 `updatedAt` 删到 1600 条。发件箱超过 400 条时删最早的已确认发送项；未发送项保留。

词条状态在三种信号下诞生：`lookup`、`stuck_confirm`、以及实词上的检索。句级疑点、跳过、完播都不诞生词条。

Neon 与本地是同一套字段：

```sql
CREATE TABLE evidence_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_event_id text NOT NULL,
  vocab_id uuid NOT NULL REFERENCES vocab_entries(id) ON DELETE CASCADE,
  sense_index integer NOT NULL DEFAULT 0 CHECK (sense_index >= 0),
  feed_item_id uuid REFERENCES feed_items(id) ON DELETE SET NULL,
  line_position integer CHECK (line_position IS NULL OR line_position >= 0),
  token_index integer CHECK (token_index IS NULL OR token_index >= 0),
  signal text NOT NULL CHECK (signal IN (
    'lookup', 'stuck_confirm', 'stuck_veto',
    'cloze_hit', 'cloze_miss',
    'dictation_hit', 'dictation_miss',
    'exposure'
  )),
  confidence numeric(4,3) NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  grade smallint CHECK (grade IS NULL OR grade BETWEEN 1 AND 4),
  carrier text CHECK (carrier IS NULL OR carrier IN ('same', 'other')),
  occurred_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, client_event_id)
);

CREATE INDEX evidence_events_user_vocab_time_idx
  ON evidence_events (user_id, vocab_id, sense_index, occurred_at DESC);

CREATE TABLE user_vocab_state (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  vocab_id uuid NOT NULL REFERENCES vocab_entries(id) ON DELETE CASCADE,
  sense_index integer NOT NULL DEFAULT 0 CHECK (sense_index >= 0),
  stability double precision CHECK (stability IS NULL OR stability >= 0),
  difficulty double precision CHECK (difficulty IS NULL OR (difficulty >= 1 AND difficulty <= 10)),
  due_at timestamptz,
  last_review_at timestamptz,
  reps integer NOT NULL DEFAULT 0 CHECK (reps >= 0),
  lapses integer NOT NULL DEFAULT 0 CHECK (lapses >= 0),
  phase text NOT NULL DEFAULT 'new' CHECK (phase IN ('new', 'learning', 'review', 'relearning')),
  suspicion double precision NOT NULL DEFAULT 0 CHECK (suspicion >= 0 AND suspicion <= 1),
  exposures integer NOT NULL DEFAULT 0 CHECK (exposures >= 0),
  lookups integer NOT NULL DEFAULT 0 CHECK (lookups >= 0),
  last_feed_item_id uuid,
  last_surface text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, vocab_id, sense_index)
);

CREATE INDEX user_vocab_state_due_idx
  ON user_vocab_state (user_id, due_at)
  WHERE due_at IS NOT NULL;
```

`grade` 非空的行只有检索。`lookup`、`stuck_confirm`、`stuck_veto`、`exposure` 的 `grade` 为空。

归约按 `occurred_at` 顺序吃证据：

- `lookup`：创建或更新。疑点设为 0.85，`lookups` +1。同一词条同一卡 30 秒内的后一次丢弃。
- `stuck_confirm`：与 `lookup` 相同，并记为确认。置信度 0.85。
- `stuck_veto`：若 4 秒内存在对应确认，把这次确认加上的疑点退回。词条若除这次确认外没有别的证据，删除该词条状态。
- `exposure`：只更新已有行。`exposures` +1，疑点减 0.05，下限 0。同一词条同一卡 12 小时内的后一次丢弃。
- 检索：见第 7 节。同一词条 20 分钟内只保留第一次评分。

## 7. 评分与换载体

评分使用 FSRS-6 默认 21 个权重，可提取性目标 0.9，同一天的复习走短期稳定度（`elapsedDays = 0`）。稳定度、难度、到期时间、`reps`、`lapses`、阶段都取调度器的下一次状态。个人权重优化不在这一层。

检索写入评分的规则：

| 检索结果 | 载体 | 评分 |
| --- | --- | --- |
| 答错 | 任意 | 重来 |
| 答对 | 同载体 | 困难 |
| 答对，且这次出题前重播过该题 | 换载体 | 困难 |
| 答对，首次作答，稳定度已 ≥ 21 天 | 换载体 | 简单 |
| 其余答对 | 换载体 | 良好 |

听写的空答不进入这张表。近音挖空的跳过不进入这张表。

答错后疑点设为 `min(1, 疑点 + 0.4)`，`lapses` 由调度器增加。答对后疑点乘 0.5。`last_feed_item_id` 与 `last_surface` 改成这次载体。

换载体发生在滚动之外。登录学习者打开到期词时，用现有的出现接口选片。未登录学习者只在已经载入的快照里出题，不另拉卡片。

选片顺序：

1. 同一 `vocab_id`、同一 `sense_index`，可见性与当前用户匹配。
2. 去掉 `last_feed_item_id`。
3. 优先 `surface` 不同于 `last_surface` 的出现。
4. 优先 `start_ms` 非空的出现。
5. 按 `published_seq` 取最新 8 条，随机 1 条。`carrier` 为 `other`。
6. 第 3 步为空时，去掉表面条件，重做第 4、5 步。
7. 仍然为空时，允许同一张卡的另一行。`carrier` 为 `same`。
8. 只剩同一行：不插入新卡。这张快照再次出现时可以出题，答对的评分封顶为困难。
9. 没有带句级时间的出现：不安排换载体。词条状态保留，等以后的快照再次包含这个义项。

第 8 步是库里没有第二张卡时的降级。复习仍用学习者已经听过的那一句，所以成功只记困难。

## 8. 落地

最小可用只改客户端，不建新表。句级疑点留在内存。确认和撤销写入 `listenfeed.vocab.v1`。现有挖空题在答案唯一对应一个实词时走同一归约。近音挖空、听写、登录同步都不在这一步。

词条同步增加第 6 节的两张表和发件箱上传。快照的 glossary 开始带 `distractors`。出题按第 5 节在本地决定。评分按第 7 节调用 FSRS-6。Feed 滚动仍然不查询数据库。

换载体按第 7 节的选片顺序，调用现有出现接口，并且只在打开到期词时调用。听写在这一步对打开了听写的学习者可用，空答丢弃。token 级时间不作为出题条件；发布管线以后若写入 token 自己的起止时间，回拖仍然先计入句级疑点，只有发布数据里真有 token 时间才用来缩小确认前的候选，且仍然不直接写评分。
