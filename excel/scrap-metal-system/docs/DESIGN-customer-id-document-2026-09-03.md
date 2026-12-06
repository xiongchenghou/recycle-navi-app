# 设计书：客户身份证件复印追踪・复合机扫描代理・OCR 回填（V74/V75）

2026-09-03 制定。大王当日裁定：一次做完（含本地代理）、复合机 EPSON PX-M791FT、图片仅 ADMIN 可见、未复印只提示不拦、OCR 走 Claude API、扫描同时打印纸质件、代理用 Node.js/TypeScript 跑在办公室 Windows 电脑上、OCR 出的姓名/住所等经确认写入客户资料。

> 本文用中文写（大王要求中文交流与记录）。画面名、字段名、UI 文案保留日文原文，便于与代码对照。
> 实现分支 `claude/customer-id-copy-tracking-c2588e`。Flyway 取号 **V74**（复印件追踪）+ **V75**（证件番号进主档）。
>
> ⚠️ **改番の記録**：最初は V73 として書いた（2026-09-03 に三面实测 —— 全部远程/本地分支、36 个 worktree、磁盘均无 V73+、生产 V71 —— で空いていた）。
> だが**同じ日に別窓が `V73__slip_photos.sql` を main へ合流させて先に本番適用**したため、当窓は V74/V75 へ改番した。
> 三面実測しても、**測ってから合流されるまでの窓は塞げない** —— 番号は全体で 1 本の資源で、取ったら即座に周知するしかない。
> 生产は 2026-09-03 14:0x 時点で **V73 = 伝票の写真**（別窓 SSM 実測）。本設計の V74/V75 は未部署。

---

## 0. 这东西到底解决什么

金属くず営業条例／古物営業法要求对卖方做**本人確認**并留存记录。现状是员工手动复印驾照放进档案夹，系统里没有任何字段能回答「这位客户我们复印过没有」——`古物`/`身分証`/`免許証` 在客户侧代码零命中。唯一的先例在员工侧：V50 `operator_profiles` 已有「証件種別 + 証件写し画像 + 番号伏せ字」，本设计把它搬到客户侧，并补上三样东西：伝票入力页的即时提示、复合机联动、OCR 回填。

## 1. 已拍板的决定

| 项 | 裁定 | 含义 |
|---|---|---|
| 范围 | 一次做完 | 标记 + 显示 + 手动上传 + 本地扫描代理 + OCR，同一分支交付；部署分「前后端」和「代理现场安装」两步 |
| 复合机 | EPSON PX-M791FT | 官网只写 AirPrint 印刷、TWAIN 扫描；eSCL/WSD 未知 → 现场探测决定扫描协议 |
| 图片权限 | 仅 ADMIN 可见 | `GET …/image` 与 `DELETE` 双门（`@RequireRole` + `CurrentActorService.requireAdmin`），且只在 `/customers`（PIN 门内）的详情弹窗提供入口 |
| 审计 | 查看也记 | `customer_id_document_audit`，**先写审计再取图、同事务**（V22 `cash_audit_log` 极性：写不进审计就不给看） |
| 未复印时 | 醒目提示 + 一键登记 | 不拦保存/印刷，印刷后不追加弹窗 |
| OCR | Claude API（`claude-opus-5`，型号可配） | 后端异步调用；提取不到就 FAILED/SKIPPED，业务不受影响 |
| 纸质件 | 扫描 + 打印一张 | 代理通过同一台 Epson 打印；打印失败不影响存档 |
| 代理 | Node.js/TypeScript，办公室 Windows 电脑 | 只出站 HTTPS，共享键 `X-Scanner-Key` |

## 2. 架构

```
浏览器(伝票入力/顧客管理) ──JWT──▶ Spring Boot(EC2) ◀──X-Scanner-Key(只出站)── scanner-agent(办公室 Windows PC)
   │ 1.5s 轮询 scan-job                 │ BYTEA 存图 / 审计 / 派单                     │ eSCL 或 WIA 扫描 ─▶ Epson
   │ OCR 确认后 apply                   │ afterCommit → Claude OCR(异步)                │ IPP 打印复印件  ─▶ Epson
```

三条上传路径共用同一存储与 OCR：复合机扫描（SCANNER）/ 浏览器选文件（UPLOAD）/ 「紙のみ」标记（无图，只写 customers 三列）。云端与代理之间只靠轮询（仓库没有 WebSocket/SSE，沿用现有 `setInterval` + `@Scheduled` 风格）。

## 3. 数据模型（V74 `V74__customer_id_document.sql` + V75 `V75__customer_id_document_no.sql`）

| 表/列 | 要点 |
|---|---|
| `customers` +5 列 | `id_document_copied_at TIMESTAMP`（唯一真值源，NULL=未复印，**不设布尔列**）、`id_document_copied_by VARCHAR(100)`（操作员名快照）、`id_document_type VARCHAR(30)`、`address VARCHAR(200)`（与 `region`＝车牌地名、`features`＝自由备注都不同）、`birth_date DATE`。不加索引（8,985 行全表扫更便宜） |
| `customer_id_documents` | 表/裏各一张：`UNIQUE(customer_id, side)`；`mime` 仅 jpeg/png（JDK ImageIO 读不了 webp，OCR 前要缩图）；`byte_size ≤ 3MB`；`sha256`；`image_bytes BYTEA`；`source` SCANNER/UPLOAD；`scan_job_id BIGINT` **无外键**（reset 脚本有「KEEP 表不得引用非 KEEP 表」方向门）；`doc_no` 全号入库、API 永远只回 `●●●●1234`；`expires_on`；`ocr_status` PENDING/DONE/FAILED/SKIPPED + `ocr_json/ocr_error/ocr_extracted_at`；`created_by_*` 三元组；`created_at NOT NULL` **无 DB DEFAULT**（RDS now() 是 UTC，应用写 JST） |
| `customer_id_scan_jobs` | 派单队列：status REQUESTED/CLAIMED/SCANNING/DONE/FAILED/CANCELLED/EXPIRED，`requested_by_*`、`agent_id`、`claimed_at`、`document_id`、`printed/print_error`、`expires_at`（3 分钟）。**INTENTIONALLY_EPHEMERAL** |
| `customer_id_document_audit` | action MARK/UNMARK/UPLOAD/SCAN/VIEW/DELETE/OCR_APPLY（VARCHAR(40)，V43 教训），`actor_*` 四元组，`document_id` ON DELETE SET NULL（删了图也留删除记录）。**KEEP** |
| `scanner_agent_heartbeat` | 单行（CHECK id=1），照 V14 `vba_channel_heartbeat`。ephemeral |

`schema.sql` 镜像插在 V70 注释之后、`-- V60: THREE-ACCOUNT CASH CLOSING` 之前（`V60CashClosingSqlContractTest` 锁死文件尾）。客户合并：三张表 repoint（图片同 side 冲突时留在 source 不删，计入 `movedCounts`），target 无标记而 source 有则搬三列并审计 `MARK merge:from=`。

## 4. API 契约

基路径 `/api`。⚠️ Jackson `default-property-inclusion=non_null`：null 字段在响应里消失，前端类型全可选；`/scanner-agent/poll` 响应 `@JsonInclude(ALWAYS)`。

### 4.1 客户侧 `/customers/{id}/id-document`（JWT；标注处 ADMIN）
| 端点 | 权限 | 审计 | 说明 |
|---|---|---|---|
| `GET` | JWT | — | 状态 DTO（copied/copiedAt/copiedBy/docType/sides[]/address/birthDate），SQL 不选 `image_bytes` |
| `PUT /mark {copied, docType?}` | JWT | MARK/UNMARK | UpdateWrapper 一次写/清三列 |
| `PUT /{side} {mime, imageBase64, docType?}` | JWT | UPLOAD | upsert；顺手标记；afterCommit 触发 OCR |
| `GET /{side}/image` | **ADMIN 双门** | **VIEW（先审计后取图）** | `{mime, imageBase64}` |
| `DELETE /{side}` | **ADMIN 双门** | DELETE | 不清标记 |
| `GET /{side}/ocr` | JWT | — | 字段 + 遮蔽后的番号，不回 raw json |
| `POST /{side}/ocr/apply {name?, address?, birthDate?}` | JWT | OCR_APPLY | 走 `CustomerService.update`（拼音/かな重算） |
| `POST /scan-jobs {side, mode}` | JWT | SCAN | mode ∈ SCAN_AND_COPY/SCAN_ONLY/COPY_ONLY（V76）；未知 mode → 400；不传 mode 时读旧的 `printCopy`。取消前单；心跳 >30s 或 ERROR → 409 带原因 |
| `GET /scan-jobs/{jobId}` | JWT | — | 含 mode/printCopy/printed/printError/ocrStatus；懒过期 |
| `POST /scan-jobs/{jobId}/cancel` | JWT | — | |
| `GET /scanner-agent/status` | JWT | — | online = last_seen < 30s |
| `GET /customers/search?idDocumentCopied=` | JWT | — | 照 `isSalesPartner` 过滤器 |

`CustomerDTO`/`CustomerDetailDTO` 增只读 `idDocumentCopiedAt`+`idDocumentCopied`、可写 `address`/`birthDate`（清空要带意图标记 `profileFieldsUpdate=true`，照 `paymentTermsUpdate`）。`PUT /customers/{id}` 收到 `idDocument*` 一律忽略。

### 4.1b 複合机的三种用法（V76）

| mode | 存图 | 出纸 | 完成回报 | 用途 |
|---|---|---|---|---|
| `SCAN_AND_COPY` | ● | ● | `/result` → DONE | 最常用（默认、主按钮） |
| `SCAN_ONLY` | ● | × | `/result` → DONE | 只要留档，不给客户纸 |
| `COPY_ONLY` | × | ● | **`/print-result`** → DONE | 只要给客户/存档一张纸，图像不留痕 |

「都不要」不在这里 —— 那是不动複合机的「コピー済にする（紙のみ）」，根本不建作业行；
DB 的 `ck_customer_id_scan_jobs_outcome CHECK (print_copy OR store_image)` 说的是同一件事。

**为什么不加 `mode` 列**：「出不出纸」`print_copy` 已经在存了，再加一列等于同一个事实
两处存放，哪天不一致就没人说得清谁对（本仓库在出纳账口径、作廃防护上反复栽过）。
所以 DB 只存两个正交布尔，线上和画面说的那一个词由 `ScanJobMode.of()` 一处导出。

**为什么不是「先上传再删」**：这个选项卖的就是「图像不旅行」。上传过一次就已经落在
服务端的内存、日志、可能的中间层里了，删掉也不改变它曾经出门这件事。
所以代理靠 poll 响应里的 `mode` 决定不上传，服务端再在 `/result` 上 409 兜底 ——
两层都拦，任何人（旧代理、手工 curl）都不可能让这张图入库。

### 4.2 代理通道（`X-Scanner-Key`，env `SCANNER_AGENT_KEY`，空则 403 fail-closed；与 VBA 键分离）
`JwtAuthFilter` 精确匹配 `/scanner-agent/poll`、前缀匹配 `/scanner-agent/jobs/`；`/scanner-agent/status` 故意落到 JWT。命中后 `scannerAgentChannel=TRUE`，`RoleAuthInterceptor` 放行。

| 端点 | 说明 |
|---|---|
| `POST /scanner-agent/poll` | 心跳 upsert；**仅 scannerStatus=READY 才派单**；原子认领最老 REQUESTED（`FOR UPDATE SKIP LOCKED`） |
| `POST /scanner-agent/jobs/{id}/progress` | `{status:'SCANNING'}` |
| `POST /scanner-agent/jobs/{id}/result` | `{mime, imageBase64}` → 存图（created_by 取 requester）、标记、DONE、OCR。EXPIRED 迟到结果照收（200 `late:true`）；CANCELLED → 410 |
| `POST /scanner-agent/jobs/{id}/print-result` | `{printed, printError?}` |
| `POST /scanner-agent/jobs/{id}/fail` | `{error}` → FAILED |

## 5. 画面

- **伝票入力（SlipForm）**：状态 hook 键在 `tab.customerId`（选择/车号改动/姓名改动/新規/保存时自动登记/内联登録/切 tab 七个进出口全走这一处，**不动 `selectCustomer`**）。徽章在顧客名 label 里請求書 chip 之后：绿「免許証 ✓ 9/3」或红「免許証 未コピー」（红色 token 登记为配色宪法例外）。锁定后父卡 `pointer-events-none`，徽章加 `pointer-events-auto`（复印是客户主档义务）。弹窗捕获打开时的 customerId/customerName（扫描中打车号会脱开客户）。三按钮：複合機でスキャン＋コピー / ファイルを選ぶ（无 `capture`）/ コピー済にする（紙のみ）。OCR 确认面板：当前值为空 → 勾选；不同 → 并排显示不勾；相同 → 不勾；**只有空值才默认勾**。打印状态凭 `printError != null` 判失败。不碰 `performSave`/`handlePrint`/印刷确认链。
- **顧客管理**：列「免許証」済/未、筛选「免許証 未コピーのみ」、编辑弹窗「免許証コピー」段 + 住所/生年月日、详情弹窗第五个 tab「免許証」（ADMIN 且 `allowIdDocumentImages` 双门才显示缩略图；取图只取一次并缓存，因为每次取图都被审计）。`TransactionHistory`/`ReceivablesPage` 打开的详情弹窗只看状态。
- 判断全部在 `utils/idDocument.ts` 纯函数；SlipForm 接线用 `?raw` 源码守卫钉住。

## 6. OCR

`IdDocumentOcrService`：afterCommit → 独立 executor（core 1）→ ImageIO 缩到 ≤1568px → `AnthropicIdDocumentOcrClient`（Java SDK `anthropic-java`，structured output record `OcrFields(name, address, birthDate, docNo, expiresOn, docType, isReadable, notes)`）→ 落库。提示词要求和暦→ISO、12 位番号、读不到就 null、**不推测补全**。refusal/异常/`isReadable=false` → FAILED；key 为空 → SKIPPED。日志只记 id/side/status/耗时/token，**不记 PII**。费用每张约 ¥2–3，型号 `ID_DOC_OCR_MODEL` 可调。

### 6.1 实现时的核实结果（2026-09-03）
- `anthropic-java:2.34.0` 可解析；`javap` 确认 `outputConfig(Class)`、`ContentBlockParam.ofImage/ofText`、`Base64ImageSource.MediaType`、`StopReason.REFUSAL`、`timeout(Duration)`，structured output **不需要 beta 头**。
- **refusal fallbacks 在 v1 没有加**：2.34.0 的 jar 里没有任何 fallback 相关类。拒答直接走 FAILED（大王已接受「分析不出来也没有办法」）。SDK 升级后若出现 `fallbacks` builder 再补。
- `PUT /mark` 用 JdbcTemplate 一条 UPDATE 写/清三列（与 UpdateWrapper 语义相同；本服务约定 JdbcTemplate-only）。
- 文档里的「现存表数」按重新实测写成 128（旧文档里 97/98/99 是三份互相矛盾的陈旧快照）。

## 7. 扫描代理（`scanner-agent/`）

- Node 22 LTS + TypeScript（CommonJS，`__dirname` 定位 `.ps1`），运行时依赖只 `fast-xml-parser`、`pdf-lib`；自写 `.env` 解析（剥 BOM/CRLF）、自写 IPP 编解码（npm `ipp` 是 Proprietary license 且停更）。
- `ScannerBackend`：eSCL（HTTP+XML，元素顺序照 sane-airscan，`Location` 只取 path）与 WIA（PowerShell `wia-scan.ps1`，**先设 DPI 再设区域**，最后一行 JSON 契约）。`PrinterBackend`：IPP（jpeg → pdf → Windows 打印回退）。
- Job 状态机：claim → progress → scan（预算 110s）→ VALIDATE（JPEG 魔数 + 尺寸 ±20%）→ **先上传** → 打印（25s，永不使 job 失败）→ print-result → 清临时文件。忙时 5s 间隔继续 poll 报 BUSY。`OFFLINE` 永不主动发。
- **现场探测是硬门**：`npm run probe` 试 eSCL（80/443/8080）、IPP 格式、WIA 设备；`--calibrate` 定原点角与 `SCAN_REGION_MM`；`--scan-test`/`--print-test` 目视验收；再决定用哪个后端与打包方式（eSCL → NSSM 服务；WIA → 登录态计划任务，因每用户注册的网络扫描仪在 Session 0 不可见）。步骤见 `docs/RUNBOOK-scanner-agent-setup.md`。

## 8. 跨层裁定
1. 代理键路径精确 `/poll` + 前缀 `/jobs/`；`status` 走 JWT。2. Jackson non_null → 前端全可选、poll 响应 ALWAYS。3. 先上传后打印，打印结果单独回报。4. 只向 READY 派单；创建时离线/ERROR → 409。5. EXPIRED 迟到结果照收，CANCELLED 才 410。6. 住所/生年月日清空走 `profileFieldsUpdate`；`idDocument*` 永不经 `PUT /customers/{id}`。7. 锁定伝票徽章仍可点。8. 未コピー用红。9. 图片入口仅 `/customers` 详情弹窗 + ADMIN 双门。10. 一键固定 FRONT + SCAN_AND_COPY。13.（V76）複合机三选一：**COPY_ONLY 的图像不上传也不落库** —— 后端 `/result` 对该单 409（不是「先上传再删」），`/print-result` 成为它唯一的完成回报（printed=true → DONE + 标记已复印 + 审计 PAPER_ONLY；printed=false → FAILED，不标记，因为纸和图都不存在）。DB 只存两个正交布尔（`print_copy` × `store_image`），mode 由 `ScanJobMode.of()` 单点导出，不另建列。11. `customer_events` 保持休眠（reset 会清空它）。12. OCR 用 opus-5，可配。

## 9. 验证与部署
- 后端 `mvn -B verify` + **本地 Docker 跑 `FlywayUpgradePathIntegrationTest`**（CI 无 Docker，V74/V75 语法错只有这里能抓）；前端/代理各自 lint+typecheck+test+build；本地隔离库 curl 全链路 + 审计逐行核对；浏览器实测伝票页/顧客管理/OPERATOR 看不到图/375px。
- 部署：EC2 `.env` 加 `SCANNER_AGENT_KEY`、`ANTHROPIC_API_KEY` → `DEPLOY_WITH_MIGRATION=1 ./scripts/deploy-backend.sh` → SSM 实测 flyway_max=73 → `vercel --prod`（先确认 projectName=scrap-metal-frontend）→ 域名 grep 固有文案 → 代理现场探测/安装 → 真机全链路 + 故意制造缺纸/开盖/休眠/断网。

## 10. 不做
印刷后追问弹窗；拦保存/印刷；mDNS 自动发现；URF/PWG 光栅；第二个扫描后端（探测后再说）；CSV 导入住所/生年月日；有效期到期提醒；OCR 姓名自动覆盖。
