# 使用跟踪・每 3 天优化清单（定时任务照此执行）

> 依据：大王 2026-11-09 问答卡（1.0 窗口）三问全选推荐——
> ① 跟踪范围＝开单＋大秤＋秤历史；② 每 3 天一份清单；③ 大王挑中的「挑了就改，照常门禁上线」，画面大改先出草稿，金额/流程口径照旧单独问。
> 每日的开单自我诊断（`DAILY-RUN.md`，20:30）照旧，本任务只做 3 天汇总＋优化建议。

## 🔴 铁律

1. **只读生产**，只用 `~/recycle-navi/docs/claude-coordination/handoff/1.0-tools/ro-sql.sh`（只读事务）。不改数据、不部署、不碰 main。
2. **只出计数、秒数、种类名**。不出车号、伝票号、客人名字、重量值。`usage-3day.sql` 已经只 SELECT 这些，不要另写 SELECT value_before/value_after。
3. 大王已裁定的事不当问题提（对照裁定表、memory、`docs/COUNTER-CURRENT-STATE.md`、`docs/ux-findings/LEDGER.md` 里「大王不采纳」）。
4. 读文件用 Bash（cat/sed），不用 Read 工具（无人值守时会卡权限确认，11-01〜11-08 每日诊断因此断档）。

## 步骤

1. 跑 `bash ~/recycle-navi/docs/claude-coordination/handoff/1.0-tools/ro-sql.sh <本仓>/excel/scrap-metal-system/scripts/pc-trace/usage-3day.sql`，再把 `\set days 3` 改成 6 跑一次当对照（前 3 天）。结果只留在临时目录，用完删。
2. 读最近 3 天的每日诊断数据：`/Users/kuma/recycle-navi/scrap-metal-system/.claude/worktrees/ux-findings-daily/excel/scrap-metal-system/docs/ux-findings/stats/*.json`（手上时长等）。
3. 找问题，每条要有**证据（次数/秒数/比例）**，例如：
   - 秤读数手打比例高（`typed_gross` 对 `scale_take_ok`）→ 秤为什么没用上（断线？没稳定？按键不顺手？）
   - 取数被拒的理由排行（第 3 段）→ 哪条提示最常挡人
   - 预约等待太久或常被取消（第 5 段）
   - 秤历史打开后多久才第一次操作、开了就走的比例、最常用的查询方式、常在哪个时段回查（第 6〜9 段）
   - F8/F9 与点击条/卡片的比例（第 2 段 via）→ 快捷键是否被用上
4. 每条写：现象（数字）→ 原因推测（标明是推断）→ 改法 → 预计每单省几秒 → 风险。最多 7 条，按「每天省的总秒数」排序。和上一期比：上期改了的，用同一口径写改前改后。
5. 🔴 **不新建页面**（2026-11-20 起）。结果作为当天每日诊断的 `findings`（`key` 前缀 `使用|`）进台账和日报页，做法见 `DAILY-RUN.md` 第 3b 步。
   - 原因：11-10・13・16・19 四次都停在「首次用 Artifact 新建清单页」等人批准（无人值守时新建要批准、带 url 覆盖不用；网址一直没填回本文件，所以每次都是新建），约 50 分钟后被中断，分析做完了却没有产出。
6. 不另发消息（无人值守时 `send_message` 要批准，发不出去）。大王在日报页上点采纳／不采纳，次日的每日诊断读回。

## 清单页

不再单独发布。看日报页（网址在 `DAILY-RUN.md` 第 5 步）。
