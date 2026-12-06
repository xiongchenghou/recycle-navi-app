# 开单轨迹・每日自我诊断（定时任务照此执行）

> 由 Mac 上的定时任务每天 **20:30 JST** 读本文件执行（任务 `pc-trace-daily-diagnosis`，2026-10-24 建；实际约 20:39 起跑，平台会加几分钟错峰延迟；App 关着就等下次打开时补跑；权限模式按 Claude Code 默认，第一次可能停下来要批准工具，建议在 App 的任务页点「Run now」先批一次）。依据：spec `docs/superpowers/specs/2026-10-22-order-entry-trace-self-diagnosis-design.md` §5.3〜§6（大王 2026-10-22 批）。
>
> 🔴 **两个目录，别混**（2026-10-24 终审 I-4：不在大家共用的检出里切分支）：
> - **数据**（台账・统计・报告数据的读、写、提交、push）一律在日更专用 worktree `W=/Users/kuma/recycle-navi/scrap-metal-system/.claude/worktrees/ux-findings-daily`（分支 `claude/ux-findings-daily`）里做。下文 `D="$W/excel/scrap-metal-system/docs/ux-findings"`。
> - **代码**（`fetch-day.sh`・`analyzeDay.mjs`・`ledger.mjs`・`renderReport.mjs`）从 `C` 跑：`$W/excel/scrap-metal-system/scripts/pc-trace/DAILY-RUN.md` 存在（＝阶段 2 已合进 main，并已在第 0 步合进 `$W`）时 `C="$W/excel/scrap-metal-system"`；否则 `C=/Users/kuma/recycle-navi/scrap-metal-system/.claude/worktrees/pc-trace-phase2/excel/scrap-metal-system`（终审 M-11：合流前手册和脚本从 phase2 读，但产出只写 `$W`，不再往待审分支提交）。
> - 绝不在 `/Users/kuma/recycle-navi/scrap-metal-system` 本体（main 检出，很多窗口在用）里 `checkout`、`merge` 或提交。

## 🔴 铁律（任何一步都不许违反）

1. **轨迹原文（`day.json` 的内容）不许写进任何文件、提交、PR、报告、聊天、memory。** 写出去的只有：单号、数字、栏位名、按钮名、版本号。
2. **大王已裁定的事不当问题提。** 判断前对照 `/Users/kuma/recycle-navi/scrap-metal-system/CLAUDE.md` 的裁定索引（相关行读同目录 `docs/RULINGS.md` 原文）、memory、`$C/docs/COUNTER-CURRENT-STATE.md`。台账里「大王不采纳」的不再提。
3. **只读生产。** 不改生产数据、不部署、不碰 main。台账与统计只提交到 `$W` 的分支 `claude/ux-findings-daily`，开 PR，由 1.0 合流窗口合。只 merge，不 rebase、不 force-push。
4. **取数失败就停**：`fetch-day.sh` 退出码 **1**（SSM / 下载 / psql）最多重试 **1 次**；还失败，只用 `mcp__ccd_session_mgmt__send_message` 给总司令发一行（日期 + 退出码 + 第一行错误），然后结束。不发第二条，不想别的办法绕过。
   - 退出码 **6 / 7** 不是取数失败：`day.json` 已经安全取到本机，但中转桶里还留着这次导出的版本（6），或确认不了有没有留（7）。**不重试**（重试只会在桶里再多留一份），照常做第 2〜6 步。桶有版本控制，**6 是每天的常态**（生命周期规则 `ExpirePcTraceExport` 约 2 天后自动删掉）：不单独发 WARN，只在第 6 步的结束消息里带一句「桶内残留 N 版（规则自动清）」。**7 才单独发一行**（stderr 里那行 `WARN pc-trace: …`，只有 key）。**不要自己去永久删除版本。**
5. **临时目录必删**：不管成败，结束前删掉本次的临时目录（`fetch-day.sh` 自己会 `s3 rm` 中转对象并核对版本）。

## 步骤

### 0. 准备日更 worktree ＋ 补跑检查
```bash
R=/Users/kuma/recycle-navi/scrap-metal-system
W="$R/.claude/worktrees/ux-findings-daily"; B=claude/ux-findings-daily
P=claude/pc-trace-phase2-20261023
# 上次中途崩掉（被打断・Mac 睡眠）留下的本机临时目录（含原样数据）：超过 1 小时的先删（终审 M-1）
find "${TMPDIR:-/tmp}" -maxdepth 1 -type d -name 'pc-trace.*' -mmin +60 -exec rm -rf {} + 2>/dev/null || true
git -C "$R" fetch -q origin
if [ ! -d "$W" ]; then
  if git -C "$R" show-ref -q --verify "refs/heads/$B"; then git -C "$R" worktree add "$W" "$B"
  elif git -C "$R" show-ref -q --verify "refs/remotes/origin/$B"; then git -C "$R" worktree add -b "$B" "$W" "origin/$B"
  else git -C "$R" worktree add -b "$B" "$W" origin/main
  fi
fi
git -C "$W" status --porcelain      # 有输出 → 不丢弃、不 stash，给总司令发一行后结束
git -C "$R" show-ref -q --verify "refs/remotes/origin/$B" && git -C "$W" merge -q --no-edit "origin/$B"
git -C "$W" merge -q --no-edit origin/main   # 只 merge；冲突 → git -C "$W" merge --abort，给总司令发一行后结束
```
- **阶段 2 合进 main 之前，每次都把阶段 2 分支 merge 进来**（终审复审 N-1：用 merge 共享历史，不用 `checkout -- 路径` 复制，否则两边各自改台账，合进 main 时 add/add 冲突、第 0 步每天卡住）：
  ```bash
  git -C "$R" merge-base --is-ancestor "origin/$P" origin/main \
    || git -C "$W" merge -q --no-edit "origin/$P"   # 冲突 → merge --abort，给总司令发一行后结束
  ```
  首跑（10-24）的台账・统计・报告数据和 UX-003 裁定都在 `$P` 上，这样接过来，编号接着 UX-003 往后排。代价：阶段 2 合进 main 之前，日更 PR 的 diff 里也会带着阶段 2 的代码 —— **日更 PR 不得先于阶段 2 PR 合并**（PR 正文写明）；阶段 2 合进 main 后 diff 自动只剩数据。
- 定 `C`（见文首）和 `D="$W/excel/scrap-metal-system/docs/ux-findings"`。**下面所有的读和写都对 `$D`，而且都在上面的 merge 之后。**
- 补跑：看 `$D/stats/` 里有没有**前一天**的 `YYYY-MM-DD.json`。没有，而且那天是营业日 → 先对前一天跑一遍 1〜6，再跑今天。最多补 1 天（更早的缺口只在报告里写一句「X 日无数据」）。前一天的 PR 还没被合进 main 也没关系：`$W` 的分支自己带着前一天的提交。

### 1. 取数据
```bash
T="$(mktemp -d -t pc-trace)"      # 临时目录（$TMPDIR/pc-trace.XXXXXXXX）；本次结束一定 rm -rf "$T"
bash "$C/scripts/pc-trace/fetch-day.sh" "$DAY" "$T"   # 成功 → "$T/day.json"
```
- 退出码（定义在 `fetch-day.sh` 文件头）：**0** 成功・**1** SSM／下载／psql 失败（不留 `day.json`，见铁律 4）・**2** 参数不对・**6** 取到了，但桶里还留着这次导出的版本・**7** 取到了，但确认不了有没有留版本（6/7 见铁律 4）。

### 2. 统计（确定性脚本）
```bash
node --input-type=module -e '
const [code, docPath, statsDir, day, tmpDir] = process.argv.slice(1);
const { analyzeDay } = await import(`${code}/frontend/scripts/pc-trace/analyzeDay.mjs`);
const fs = await import("node:fs");
const history = fs.readdirSync(statsDir).filter(f => /^\d{4}-\d{2}-\d{2}\.json$/.test(f) && f < day + ".json")
  .sort().slice(-7).map(f => JSON.parse(fs.readFileSync(`${statsDir}/${f}`, "utf8")));
const stats = analyzeDay(JSON.parse(fs.readFileSync(docPath, "utf8")), { history });
// 提交用：错误文是自由文本，可能夹带客人资料 → 只留件数，不留文
const safe = { ...stats, errors: (stats.errors ?? []).map(({ message, ...rest }) => rest) };
fs.writeFileSync(`${statsDir}/${day}.json`, JSON.stringify(safe, null, 2) + "\n");
fs.writeFileSync(`${tmpDir}/stats-full.json`, JSON.stringify(stats));
' "$C" "$T/day.json" "$D/stats" "$DAY" "$T"
```
- `$D/stats/$DAY.json` 可以提交（只有数字和名字）。带错误原文的 `stats-full.json` 只留在 `$T`，随临时目录删除。
- 统计里已经有 `eventCount`・`firstAt`・`lastAt`（JST HH:MM，测试受付除外），报告页脚直接用，**不要再从 `day.json` 自己数**。
- `steps[].name` 是按**实际时间先后**相邻两个节点组成的「前→后」（例：先选品目、OCR 回来后才选客户的单，记成 `TRACE_START→PRODUCT_PICKED`、`PRODUCT_PICKED→CUSTOMER_PICKED`、`CUSTOMER_PICKED→SAVED`）。配中文 label 时照字面翻（「开单到选好品目」「选品目到选客户」），不要写成「没先选客户」之类的推测。
- 提交前用眼睛扫一遍统计文件：出现人名、电话、地址样的字串 → 不提交，给总司令发一行。
- **操作的读法在 `behavior`**（`behavior.mjs`・大王 2026-11-20 问答卡「无感监控」第 1 步）。第 3 步挑问题先看这里，它是为了找操作员「说不出来的不好用」：
  - `traceCount`・秒数・`steps`・`slowest` 已经**剔掉不算 1 单的轨迹**：印刷后回到同一标签产生的无单号轨迹（并进前一单，见 `behavior.postPrint.orphanTracesMerged`）和只开着标签没动手的轨迹（`behavior.idleTraceCount`）。死点击、报错等事件仍按全部轨迹数。
  - `slowest[].activeSeconds`・`medianActiveSecondsPerSlip`：两个事件间隔超过 30 秒按 30 秒算（＝扣掉离开座位的时间）。`slowest` 按它排。挑「慢」的单看这个，不看 `seconds`。
  - `behavior.pauses`：停顿（间隔 >30 秒）停在哪两个节点之间、几次、中位多久。
  - `behavior.fieldOrders`（各单先填哪几栏的顺序，前 4 栏）・`behavior.backtracks`（改了别的栏又回头改前面那栏的次数）。
  - `behavior.byOperator`・`byBrowser`（`pc-` 加浏览器编号前 8 位换成字母＝哪台电脑，同一台电脑天天是同一个札）・`byCustomerKind`：按人、按电脑、按新客老客分开的每单中位秒数。
  - `behavior.interactions`（KEY・SCROLL・TAB_SWITCH・DIALOG_OPEN・PAGE_HIDE・IDLE 的次数和涉及单数）・`keys`（按了哪些键）・`dialogs`（哪个弹窗开了几次、中位停多久）。
  - 平板：`behavior.tabletSessions`（受付数・新客 new／老客 old／无证件 noDoc・认人结果・取消原因）・`behavior.tablet.pages`（每页停留中位，新老客分开）・`behavior.tablet.trouble`（BACK・CALL_STAFF・TIMEOUT 等出在哪页）。新老客口径：本次受付前已经存过这位客人的证件＝老客（大王 11-20「按证件分」）。
  - `behavior.customerJourney`：一位客人一条线，平板（受付开始→送信）、PC（活动时间）、全程（受付开始→印刷完成）的中位秒数，按新老客分。
  - `behavior.postPrint`：印后重印・印刷失败・印后作废・印后又改的单数（从 `print_logs`・`slip_audit_log` 接回原单；监查表时间列 UTC/JST 混存，所以按 id 顺序判断「首次印刷之后」）。
  - 这些只有数字、栏位名、按钮名、单号。挑出的问题照旧写进台账和报告，不另开页面。

### 3. 读统计，挑单看完整轨迹
- 先读统计，按「多花的秒数 × 影响单数」挑最异常的，**最多 10 单**（通常 5 单）。只在 `$T/day.json` 里按 traceId 抽出这几单来读，不读整份。
- 每个可疑点要写清：**哪里**（画面/栏位/按钮）、**什么问题**（排版/交互/流程/性能/报错）、**多严重**（几单、多花几秒）、**依据**（数字 + 2〜3 个单号）、**建议怎么改**、**要不要大王拍板**（不涉及口径的明显缺陷标「可以直接修」）。
- 对照铁律 2，已裁定的划掉。

### 3b. 每 3 天的使用汇总（并进本线・2026-11-20 起）
- 原来单独的定时任务 `usage-3day-optimization`（`USAGE-3DAY-RUN.md`）11-10・13・16・19 四次都没产出：每次分析做完，停在「新建清单页」那一步等人批准（新建 Artifact 要批准，带 `url` 覆盖不用；清单页网址一直没填，所以每次都是「新建」），约 50 分钟后被中断。
- 改为在本线做：`$D/stats/` 里最近一次带 `usage3day` 标记的日子距今天 ≥3 天（或从没有过）时，照 `USAGE-3DAY-RUN.md` 第 1〜4 步取数和找问题，结果**不另发页面**，直接作为当天的 `findings`（`key` 前缀 `使用|`）进第 4 步的台账、第 5 步的报告；在 `$D/stats/$DAY.json` 顶层加 `"usage3day": true`。

- 用 `$C/frontend/scripts/pc-trace/ledger.mjs`：`parseLedger(读 $D/LEDGER.md)` → `mergeFindings(entries, findings, { day, appVersion })` → `renderLedger(...)` 写回 `$D/LEDGER.md`。
  - `findings[].key` = `类别|哪里`；`evidenceSlipIds` 只放单号（或无单号时 traceId 前 8 位），最多 3 个。
  - `title`・`where`・`category` 和报告走同一道客人资料门（电话样式、10 位以上连续数字、邮箱、超过 200 字，NFKC 后判断），不合格 `mergeFindings` 会 throw。throw 了就改文字，不要绕过。
  - `appVersion` 取统计里当天最多的版本号。
- 「已修好」的问题：拿今天的数字核对是不是真的变好了；`mergeFindings` 会把再次出现的改成「反复」。
- 在 `$W`（第 0 步已追上 `origin/main`）提交 `$D/LEDGER.md`、`$D/stats/$DAY.json` 与 `$D/reports/$DAY.json`（第 5 步组出的报告数据；三者同一个 commit），消息 `docs(ux-findings): $DAY 开单自我诊断`；`git -C "$W" push -u origin claude/ux-findings-daily`（不 force）。`gh pr list --head claude/ux-findings-daily --state open` 有开着的 PR 就只 push（PR 自动更新），没有就 `gh pr create --base main` 开一个（阶段 2 还没合进 main 时，正文第一行写「🔴 阶段 2 PR 合并之前不得合并本 PR」）。

### 5. 出报告
- 🔴 版式以 D 草稿（大王 2026-10-23 点头）为准，由 `$C/frontend/scripts/pc-trace/renderReport.mjs` 生成；同一个 Artifact 网址每天覆盖。
- **报告网址：https://claude.ai/artifact/LuKK6hgJbrJhCPjkizFrkF**（2026-10-24 首次发布・声明 `db`+`user`；之后每天带这个 `url` 覆盖）
- 步骤：
  1. 组 model（形状见 `renderReport.mjs` 的字段白名单与同目录 `fixtures/report-model.json`）：`stats` 取 `analyzeDay` 的「可提交版」并给每个 `steps[].label` 配中文步骤名；`issues` 按「多花总秒数」排好，每条带上台账里的 `days`（天数）和 `first`（首次）——页面靠它在「新」后面显示「第 N 天」，KPI「新发现的问题」只数 `first` 是今天的；`slips` 每项只放单号（或 traceId 前 8 位），最多 3 个；**只写单号、数字、栏位名，不写客人姓名、住址、电话、邮箱**（`validateReportModel` 会拒绝并 throw，throw 了就改文字，不要绕过）。
  2. 把 model 存成 `$D/reports/$DAY.json`（提交在第 4 步的同一个 commit 里，所以第 4 步的提交要等 model 组好后再做）。
  3. 读 `$D/reports/` 里最近 8 份（按日期升序，最后一份是今天），调 `renderReport(models, { now: new Date() })`，把结果写到 `$T/report.html`。
  4. 用 Artifact 工具发布 `$T/report.html`：第一次发布时 `capabilities: {db:{}, user:{}}`，发布后把网址填进上面「报告网址」；之后每天都带 `url` 覆盖。
- 采纳/不采纳：报告页的选择存在 Artifact 共享库的集合 `decisions`（文档 id = 问题编号，内容 `{value:'yes'|'no', day, at, by}`；大王 2026-10-23 问答卡定，不动生产库、不加云费）；次日先用 `ArtifactData` 读回，改台账状态。
  - 2026-10-23 在普通会话里实测过：对声明了 `db` 能力的探针页，`set`、`list`（含 `as_level: view`）、`delete` 都通。报告页发布时必须声明 `capabilities: {db:{}, user:{}}`，D 草稿本身没有声明，读它会报 `does not declare the database capability`。
  - 2026-10-24 对正式报告页实测：`set` → `list` → `delete`（带 `if_version`）都通，测试文档已删。
  - 页面上 `user` 和 `db` 并行取；`db` 15 秒没来就显示「这里不能保存」（不会一直「连接中…」）。`by` 是当时取到的用户 id，没取到为 null。
  - 定时任务（无人值守）里能不能调用，在 Task 7 实测后补写到这里。

### 6. 收尾
- `rm -rf "$T"`。
- 中转桶开着版本控制（2026-10-24 实测），`s3 ls` 看不到非当前版本，**不能用 `s3 ls` 判断删干净了**。改用下面这条，只看件数（不下载、不打印内容）：
  ```bash
  aws s3api list-object-versions --bucket jinwa-site-backup-<infra.env:AWS_ACCOUNT_ID>-ap-northeast-1 \
    --prefix pc-trace-export/ --query 'length(Versions || `[]`)' --output text
  ```
  今天这次的 key 已由 `fetch-day.sh` 自己核对过（退出码 6/7）。这里的件数在生命周期规则建好之前会包含以前各天留下的版本（见「已知的限制」）；把件数写进给总司令的结束消息即可，**不要自己永久删除版本**。
- 报告页脚写本次用量（读了几单轨迹、大致 token）。跑满一周后若用量偏大，改成只读统计、不读完整轨迹。

## 已知的限制
- 🔴 **中转桶有版本控制，`s3 rm` 删不掉原样导出**：它只加一个删除标记，原来的对象（含客人资料）留作非当前版本。2026-10-24 大王批准给 `pc-trace-export/` 加生命周期规则 `ExpirePcTraceExport`（当前对象 1 天过期・非当前版本 1 天删），所以残留最多约 2 天。`fetch-day.sh` 每次照旧核对并以退出码 6 报出来，但不自己永久删除。改规则前的配置全文（回滚点）在 `docs/ux-findings/ops/s3-lifecycle-before-20261024.json`。
- 统计里的点击目标、栏位名经 `safeIdent` 过滤；英文字母的名字仍可能形如标识符而漏过（Task 2 复审记录）。看到可疑字串照铁律 1 处理。
- `fieldsEditedMany`（同一栏改了很多次）不分行：FIELD 事件没有行号，多行明细各改一次也会被数成「同一栏改很多次」（例：总重量）。看到这一项先读轨迹确认是不是同一行，再提。
- 外场共享作业的长轮询 `/shared-work/wait`（每次约 26 秒才回）不算慢接口，`analyzeDay` 已排除。
- 平板接口（V220・2026-11-20 无感监控第 4 步）：统计里的 `tabletApis` 是 OCR 平板每个接口的件数・p90・1 秒以上件数・失败件数（无应答＝0 或 5xx）・服务器占比，按 p90 慢的排；平板全部的便都记（PC 的 `slowApis` 只记 1 秒以上）。长轮询 `poll`/`session`、统计自己的 `ux-events`、录像 `screen` 不记。报告页「参考」里的「最慢的接口」表各取前 5。平板新代码只在夜里（20 点后）换版才生效（裁定 136），上线当天白天没有数是正常的。
- 轨迹归哪一天看浏览器时钟 `client_ts`（PC 时钟偏了会归错日子）；导出 SQL 先用服务器写的 `occurred_at` 在前后 1 天的窗里挑候选，时钟偏 1 天以上的轨迹拿不到。
- 首跑（2026-10-24）的台账・统计・报告数据提交在 `claude/pc-trace-phase2-20261023`；从下一次起只提交到 `$W`（第 0 步 merge 阶段 2 分支，把首跑的三样接过来）。阶段 2 合进 main 之前，手册和脚本仍从 phase2 worktree 读（`C`）。
- 首跑的 `stats/2026-10-24.json` 是旧口径：每单秒数算到最后一个事件（现在印刷过的单算到 PRINT_END）、中位数没取整、工序按固定顺序算、没有 `eventCount`/`firstAt`/`lastAt`。原始数据已删，不重算；前 7 天对比里那一天会略偏。
- 台账里的裁定：UX-003（现金补充面板点记录行）大王 2026-10-24 裁定不改（金种明细已常显）。再有人反复点同一行，报总司令，去问当事的操作员想做什么。UX-001/002 状态先留「新」，即「观察中」：等记录器补记点击相对位置与超出画面的边・px 后，在日报里定位再决定修不修（大王・总司令 10-24），不按猜测改。记录器已补（`CLICK.meta.rx/ry`＝在名字所指元素里按下的位置 %，`LAYOUT.meta.overflow`＝出界的区块・边・px，只有数字和区块名）；统计里看 `deadClicks[].zones`（3×3 区 TL…BR 的次数）和 `layoutClipped[].sides`（每条边的回合数・最大 px）。**要等补记的前端上线后才有数**：之前的轨迹没有这两项，没数就照写「还没有位置数据」，不要推测。
- 定时任务在 Mac 关机时的实际行为、`ArtifactData` 能否在定时任务里调用：Task 7 实测后补写本节。
- 2026-11-09 定时任务（无人值守）实测：`ArtifactData` 的 `list`、`Artifact` 的 `read`／带 `url` 覆盖 `publish` 都能调用；`mcp__ccd_session_mgmt__send_message` 不行（要人批准，没人点就被拒），结束消息发不到总司令，只能写在本次运行的结束回复里。另：日报页 10-25〜10-31 实际没被覆盖过（11-09 读回时还是 10-24 版），11-01〜11-08 定时任务停在 Read 的权限确认上没有产出。
