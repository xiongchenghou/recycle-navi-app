# 管理员发布与 Excel 紧急候选工作流

状态：`FROZEN`，属于 `jinwa-price-sync-v2.0.0`。

本文把 `DECISIONS.md` 中已确认的业务边界和技术锁定项展开为订单系统可实现、可测试的服务端行为。这些技术细节已随本契约冻结为实施要求；本文本身不授权修改实际工作簿、部署、生产迁移、真实外发或切源。

## 1. 权限与身份

权限边界固定如下：

- 日常内部改单价沿用订单系统现行业务权限。本专项不得为了官网发布而把所有内部改单价统一提升为 ADMIN。
- 受控 60 的全部改单价入口都必须从 JWT subject 重新读取当前 active operator，禁止 query/body 自报 `actor`、`operator` 或 `operatorName`，以保证价格审计身份可信。
- 公开价格草稿预览和确认每次都同时要求：JWT subject 对应当前 active operator、`ADMIN` role、显式 `PRICE_PUBLISH` capability。`ADMIN` 不自动蕴含该 capability；非 ADMIN 即使误配 capability 也必须拒绝。一名同时满足两项授权条件的管理员可以独立完成两步确认，不要求第二人。
- Excel 紧急模式开启、关闭和 grant 签发要求 ADMIN；Excel 本身不拥有 JWT、`PRICE_PUBLISH` 或发布权。
- 每次预览、确认、模式开关、grant、import、publication 和重放审计都保存 actor ID、登录名、显示名、角色／权限快照；不得外键引用会在 reset 中被删除的 `operators` 行。
- 9 月 1 日 reset 必须使 reset 前签发的全部 JWT 失效；旧 subject 即使被新 operator 行复用也不能通过认证。

## 2. 单管理员服务端两步确认

前端确认框不是两步确认。两步必须由服务端持久状态和事务门禁强制。

### 2.1 预览

同时具备 `ADMIN` role 和 `PRICE_PUBLISH` capability 的当前 active operator 请求预览时，服务端重新读取候选和官网 active-state，计算完整 18 项差异。候选和差异始终可以只读展示，但签发 10 分钟有效、可用于 confirm 的 `previewId` 前必须在短事务中读取／锁定 global publication head。

若 head 指向任一未终结正式状态——`RESERVED`、`APPROVED`、`DELIVERY_PENDING`、`RECEIPT_ACCEPTED`、`DELIVERY_FAILED`、`DEAD_LETTER` 或 `RECONCILIATION_REQUIRED`——不得签发可提交 previewId，返回稳定 busy 响应及当前 event ID/status。只有 head 为 `DELIVERED`，或上一事件经人工审计明确终结为 `ABANDONED`／`CANCELLED`，才可重新查询官网 active-state 并签发新 preview。草稿在 busy 期间仍可刷新，但不能发布。

`previewId` 必须绑定：

- actor ID 及当时权限快照；
- `candidateId`；
- candidate checksum 和 candidate version；
- `mappingVersion`；
- `publisherEpoch`；
- `baseRevision` 与 `baseChecksum`；
- 完整 18 项 diff 的确定性 hash；
- `issuedAt`、`expiresAt` 和未消费状态。

预览返回完整 18 项旧值、新值、变化、单位、模式、有效期和异常。不得只返回变化项，也不得在前端自行拼装最终 publication。

### 2.2 确认

确认命令只接受：

- `previewId`；
- 非空 `reason`；
- 客户端生成且全局唯一的 `commandId`。

确认命令不得再次接收价格正文、candidate 字段、base、actor 或 revision。服务端先按 `commandId` 查 reservation／publication，再执行两阶段事务：

1. 从 JWT subject 重查 operator 为 active，同时仍有 `ADMIN` role 和显式 `PRICE_PUBLISH` capability。
2. 若 `commandId` 已存在：绑定不一致则冲突；`CONSUMED` 返回原 publication；`RESERVED` 继续同一 reservation 的完成／查询流程，不分配第二个 revision；`ABANDONED` 返回原失败结果并要求重新预览、使用新 command。
3. 若不存在，开启独立短事务：锁定 preview、global publication head 和全局 revision counter，再次确认 head 没有任何未终结正式事件且 preview 尚无其他 reservation。不得把本地 pending publication 当作 base；必须重验 preview 绑定的官网 active base。随后分配一个大于 `baseRevision` 的 revision，持久化 `RESERVED`（至少绑定 revision、preview、actor、candidate、commandId、base 和时间）并让 head 指向该 reservation。该短事务先提交，因此后续主事务回滚也不会抹掉 reservation。
4. 开启主 publication 事务，锁定 preview 和 reservation，要求 reservation 仍为 `RESERVED`；校验 preview 未过 10 分钟、未消费且 actor 相同。
5. 重读 candidate，校验 ID、version、checksum 和 diff hash 未变化。
6. 重读 mapping，校验 `mappingVersion` 未变化且不处于未决 `MAPPING_REVIEW`。
7. 重读官网 active-state，校验 `publisherEpoch + baseRevision + baseChecksum` 与预览完全相同。
8. 使用已预留 revision 冻结完整 18 项 wire v2 publication，生成唯一 event 和 checksum。
9. 保存不可变 raw UTF-8 body、body SHA-256、Outbox 行和 actor 审计，消费 preview，把 reservation 转为 `CONSUMED` 并关联 publication。

第 4～9 步必须同一主事务提交。主事务失败时 publication、Outbox 和 preview consumption 一起回滚，reservation 保持 `RESERVED`；已知失败由独立 reconciler 转为 `ABANDONED` 并记录原因，进程 crash 遗留的超时 `RESERVED` 也必须对账后转为 `ABANDONED`。任何 `RESERVED`／`CONSUMED`／`ABANDONED` revision 均不得复用。不得在 reservation 与 publication 同一事务整体回滚后声称留下了审计 gap。

相同 `commandId` 重放只返回原 publication、原 pending 状态或原失败结果；不同 actor、不同绑定或同一 preview 的第二个新 command 必须冲突，不得分配第二个 revision。

两个管理员并发 confirm 时，global head 锁保证最多一个创建 `RESERVED`；第二个返回 busy／当前 event，不产生 reservation，且原 preview 不可在当前事件终结后继续使用，必须重新查询官网 base 并重新 preview。crash 遗留的 `RESERVED` 持续占用 single-flight，直到 reconciler 审计转为 `ABANDONED`；`DELIVERY_FAILED`／`DEAD_LETTER` 也不释放 head，因为它们仍可对同一 event 重试或需要人工终结。

以下情况都必须拒绝并要求重新预览：preview 不存在／过期／已消费、actor 不同、权限撤销、candidate 变化、mapping 变化、publisher epoch 变化、base revision/checksum 变化或 diff hash 不同。

## 3. Revision、投递和回执

- `revision > baseRevision`，不要求连续。已分配 revision 永不复用；gap 必须保留原因和 actor／系统快照。
- 官网以 exact `publisherEpoch + baseRevision + baseChecksum` 做 compare-and-swap。订单系统不得自行增加 `publisherEpoch`。
- `effectiveAt` 到达前，Outbox `available_at` 不允许 worker 领取；官网 consumer 也必须拒绝未来 `effectiveAt`。
- Outbox 的权威正文是不可变 raw UTF-8 bytes，优先使用 PostgreSQL `BYTEA`；若使用 `TEXT`，必须用跨重启和 clean-room 测试证明编码、换行和字节不变。JSONB 只能用于查询，不能重建重试 body。
- 网络错误、超时、429 和 5xx 使用同一 event/body 重试，只更新签名 timestamp。
- HTTP 200 不等于成功。只有 receipt schema、event、epoch、applied revision/checksum 全部匹配，才进入 `RECEIPT_ACCEPTED`。
- 每次实际发送前必须先持久化 delivery attempt，绑定 request、event、不可变 raw-body hash 和尝试序号。若首次 HTTP 响应丢失，重放相同 event/raw bytes 后收到 `idempotent_replay=true`，即使本地尚无 prior receipt，只要该持久 attempt 存在且 request/event/hash/epoch/revision/checksum 全部关联匹配，就必须接受并持久化 receipt；不得错误要求“本地已有 receipt”才接受 replay。
- 若本地从未持久化任何对应 attempt，却收到 `idempotent_replay=true`，或 attempt 的 request/event/raw hash 不匹配，这是异常 200，进入 reconciliation，不能据此推进状态。Shadow candidate/receipt 使用相同规则：持久 shadow attempt 可以支撑响应丢失后的 replay acceptance，无对应 attempt 的 replay 必须拒绝。
- 只有官网确认 exact 18 的公开 projection 已准备好，且 revision/checksum 与 receipt 同版，才进入 `DELIVERED`。
- 异常 200、409 和 422 进入 `RECONCILIATION_REQUIRED`。422 是 producer／contract 违约：隔离失败 publication 并暂停后续自动正式发布链。只有 reconciliation 完成、缺陷修正且获得人工显式授权后，才可从重新预览开始创建新 event 和新 revision；允许留下 gap，但不得自动用下一版掩盖错误。

active-state、正式 receipt、shadow receipt 和 error response 的具体机器 schema 由对应契约文件约束；本文件不另造第二套字段定义。

官网 bootstrap 与 shadowEpoch control 均由 Codex 在官网侧以受保护内部 command 实现，不属于订单系统管理 API。订单管理员页面不得伪装提供这两个 control：`publicationReady=false` 时只显示 bootstrap dependency 并阻止正式 preview／confirm；shadow 只展示官网 state 返回的 `currentShadowEpoch + lastAcceptedSourceVersion`。Claude 不分配 bootstrap revision、不创建或轮换 shadowEpoch。

### 3.1 Rollback 也是新 publication

- Rollback picker 只列出订单 durable 历史中拥有匹配官网 activated/success receipt 的旧 publication，不列 pending、failed-only、abandoned、cancelled 或未确认历史。
- 选择目标后生成新 candidate；preview 必须展示 target revision 和完整 18 项。目标 18 项固定身份、displayMode、价格、unit、taxIncluded 与历史冻结值完全一致；只有新 publication 元数据及满足当前 JST 生效日所需的日期字段变化。
- confirm 仍受同 actor、reason、commandId、global single-flight、官网 active base 和两阶段 revision reservation 约束；`rollbackOfRevision < revision`。
- consumer 独立用官网本地 applied 历史核验目标存在、已激活、严格小于新 revision 及价格核心相等，不能只信 producer 的 `rollbackOfRevision`。不存在、未成功、自指／未来目标或内容不等均拒绝。

## 4. Excel 紧急模式

### 4.1 能救与不能救

Excel 只用于正常价格录入页或批量录入页发生问题，而以下能力仍然正常的情况：

- 订单 backend；
- 订单 PostgreSQL；
- 认证和 ADMIN 管理入口；
- 独立公开价格发布页及 `PRICE_PUBLISH` 确认流程。

若整个前端、backend 或数据库不可用，Excel 不能救场，不能绕过订单系统直写官网。官网继续上一批准快照，过期后显示“要相談”，优先恢复订单系统。

### 4.2 模式状态

- 仅 ADMIN 可开启或关闭。
- 模式状态持久化、无自动 TTL，服务重启后仍保持原状态。
- 15 分钟只属于单个 grant，不属于模式。
- 开启期间所有相关后台页持续显示红色横幅；每小时提醒必须在站内对所有当前 active ADMIN 可见，并记录生成、可见范围和处理审计。外部邮件／消息通知可以附加，但不是正确性依赖；外部通知失败只记录并告警，不得自动关闭模式。不得靠进程内 timer 作为唯一事实源。
- `excelGrantEpoch` 是订单本地整数，只用于使旧 grant 失效；它与官网拥有的 `publisherEpoch` 完全独立。
- 模式为 ON 时，除专用 Excel import 外，受控 60 的所有正常 Web 单项／批量调价写 API 必须由服务端返回 HTTP 423。每个正常 Web 写事务须在提交前重查并锁定同一模式事实、递增与 grant `baseVersion` 对应的价格版本；页面隐藏或禁用按钮不能代替后端门禁。读取、审计查询以及公开价格 preview／confirm 继续可用。

关闭事务必须锁定唯一模式行，确认当前状态，递增 `excelGrantEpoch`，关闭模式并撤销全部未用 grant。关闭与首次上传并发时，双方都必须锁同一模式行，以先提交的事务决定结果：

- 上传先提交：import 已成功创建，之后相同 request/hash 只能只读重放原 receipt；关闭不能删除其审计。
- 关闭先提交：旧 epoch grant 即使尚未过 15 分钟也不能首次使用。

关闭前还必须在锁内核对：若窗口内存在成功 import，最后成功 batch 的 resulting global price version 必须等于当前受控 60 全局价格版本，且完整 18 草稿的 source version/checksum 必须由该同一版本生成；任何缺失或漂移都拒绝关闭并要求对账。若窗口内没有成功 import，可以关闭，但必须审计“无导入关闭”。

## 5. 一次性 grant

明文 code 至少含 128 bit 随机熵，只显示一次，不写数据库明文、不写日志、不写 Excel、不写隐藏 sheet。数据库仅保存带独立 salt/pepper 策略的 verifier/hash 和元数据。

`ISSUED` 时绑定：

- purpose；
- reason；
- issuer actor snapshot；
- `baseVersion`；
- `templateVersion`；
- 当前 `excelGrantEpoch`；
- `issuedAt` 与 15 分钟 `expiresAt`。

签发时不绑定尚未产生的 `requestId` 或 `payloadHash`。上传 payload 必须是受控模板的完整 60 项快照，而不是只含公开 18 或变化行。每个当前受控商品必须按 `integrationId + canonicalCode` 恰好一次，并携带原始单元格值和被编辑的商品／价格版本。

首次有效上传在一个数据库事务内：

1. 锁定模式行、grant 和 grant `baseVersion` 对应的相关受控价格版本／价格聚合版本。
2. 校验模式开启、epoch 相同、grant 为 `ISSUED` 且未过期。
3. 验证 payload 的身份集合与当前受控 60 exact 相等，所有稳定 ID／canonical code／行版本匹配，无缺失、重复、额外或未知项；整批验证 raw cell 与拟议价格均为允许范围内的整数语义。
4. 重验全局价格版本与 grant 的 `baseVersion`，以及每行当前版本与上传版本完全相同；CAS 冲突时整批拒绝，不消费 grant、不改任何价格、历史或草稿。
5. 只能调用与正常 Web 调价相同的服务端领域服务，以一次批次在同一事务更新 60 项当前价，为每项追加不可变价格历史，保存 import batch／actor／原始输入审计，并只递增一次全局价格版本。禁止 VBA、controller 或 repository 旁路直接写表。
6. 从新的全局价格版本和已确认 mapping 生成／刷新完整 18 项公开草稿，保存其 source version/checksum；只形成草稿，不得自动 preview、批准、发布或写官网。
7. 全部成功后才绑定 `requestId + payloadHash`，将 grant 转为 `CONSUMED` 并保存成功 import receipt。任一步失败均使上述事务全部回滚，grant 保持 `ISSUED`（若仍未过期），不得留下部分价格、历史、batch 或草稿。

响应丢失后，相同 code、`requestId` 和 `payloadHash` 只能返回原 import receipt，不再执行导入；相同 code 携带不同 request/hash 必须冲突。这个只读重放检查使用 durable 的已消费绑定，即使模式随后关闭或 epoch 增加也返回原结果，但绝不能再次执行导入。明文 code 验证材料只用于这一逻辑命令，不得变成长效凭据。

## 6. Excel exact 60 快照、每行数据与整批拒绝

模板必须覆盖当前受控 60，每个商品恰好一行。每行至少携带：

- immutable `integrationId`；
- `canonicalCode`；
- 原始行号；
- 原始单元格字符串／类型；
- 拟议价格；
- 被编辑的商品／价格版本；
- `templateVersion`。

服务端以 `integrationId + canonicalCode` 的固定配对识别商品。名称只可用于人工显示，不参与身份判断。禁止：

- 模糊名称匹配或自动猜测；
- 未知名称自动建商品；
- `CDbl → CLng` 等浮点转整数；
- 小数舍入、负数／异常零价钳零；
- 未知、重复或歧义行的部分接收；
- 缺行、额外行、只上传变化行或只上传公开 18；
- 把 Excel 备注、客户、传票、财务或内部利润字段带入公开 candidate。

任一行失败时整批失败，并返回稳定错误码、原始行号和不含秘密／客户信息的原因。成功导入更新的是订单系统受控 60 主数据及历史，并由同一全局版本刷新完整 18 公开草稿；草稿仍须经过同一个 preview、reason、confirm、publication、Outbox 和 receipt 流程。Excel 永远不能直接维护一份独立 18 项价格或成为第二主系统。

## 7. 实际工作簿接入门禁

- C2/C3 可以完成并证明订单侧 Excel API、grant、parser、校验器和模拟 adapter，但这不等于现场工作簿已经接入。
- 若 C0 无法读取现场 `.xlsm`、现场表不是可验证的 exact 60 受控模板、不能可靠携带 `integrationId + canonicalCode + version`，或实际 `.xlsm` 的备份副本改造、真实按钮到订单 API 的验收、原文件备份／恢复演练和现场替换尚未获得授权并完成，状态必须为 `WORKBOOK_INTEGRATION_PENDING`。
- `WORKBOOK_INTEGRATION_PENDING` 不阻止与实际文件无关的 C1/C2 基础设施，也不降低其测试结论；但任何报告不得声称“Excel 救场 ready”、现场按钮可用或工作簿已替换。
- 实际工作簿操作必须使用备份副本、记录原始哈希和改后哈希、证明没有长期保存 code／secret，并由大王单独授权现场替换。

## 8. Durable 与 ephemeral 数据

建议物理分离：

- Durable／reset KEEP：稳定商品 ID、受控范围、mapping 版本、candidate、preview／command 审计、publication、冻结项、revision reservation／gap、Outbox raw body、delivery attempt、receipt、reconciliation、完成的 Excel import receipt、已消费 grant 的最小 verifier fingerprint／`requestId + payloadHash` 重放绑定、模式变更和每小时提醒审计。
- Ephemeral：`ISSUED`、过期或已撤销的未消费 grant verifier。它可以在关闭窗口或 reset 中清理，但不能级联删除 durable import、已消费重放绑定或审计。

Reset 前必须暂停 dispatcher，证明 pending/inflight 为 0，并建立恢复点；reset 后验证 JWT 全部失效、稳定 ID／mapping／revision／最后 receipt/checksum 可恢复，再显式恢复 dispatcher。不得用到 `operators` 的外键阻止 reset 或让审计失真。

## 9. Mapping review

若现有全部商品 → 受控 60 → 固定 18 的人工 mapping 尚未确认：

- 状态记为 `MAPPING_REVIEW`，交大王确认；
- 禁止真实完整草稿、`READY_FOR_REVIEW`／发布就绪、shadow 和切源声明；
- 不得用名称、排序或当前数据库数字 ID 自动填补；
- 不依赖 mapping 内容的稳定 ID、追加迁移、权限、preview 命令框架、Outbox、签名、receipt、grant、reset 保护和相应测试可以继续 C1/C2。

## 10. 必测场景

- 无 preview、过期、跨 actor、权限撤销、candidate／mapping／base 变化、同 preview 第二 command。
- 未终结 publication 下候选可读但不签发可提交 preview；两个管理员并发 confirm 只有一个 reservation，第二个 busy 且必须重新 preview；禁止以本地 pending publication 链式 base。
- 同 `commandId` 响应丢失重放只产生一个 publication 和一个 revision。
- reservation 提交后、publication 主事务前 crash；超时 `RESERVED` 被对账为 `ABANDONED` 且 revision 不复用。
- revision gap 不复用；409／422 不自动向后投递。
- Rollback 目标不存在／无成功 receipt／未 applied、自指或未来 revision、18 项价格核心不等均拒绝；合法 rollback 仍经 preview/reason/confirm/single-flight/Outbox，且官网独立核验本地 applied 历史。
- Outbox 重启／重试仍为相同 raw bytes；未来 `effectiveAt` 不提前发送。
- 正式／shadow 首次响应丢失、本地无 receipt 但有持久 attempt 时接受匹配 replay；完全无对应 attempt 或 hash 不匹配的 replay receipt 进入 reconciliation。
- 伪造 actor/operator 被拒绝，同时日常内部改单价权限未被意外提升为 ADMIN。
- 模式跨重启保持、每小时提醒、关闭撤销、关闭与首次上传的两种并发顺序。
- 模式 ON 时所有受控 60 正常 Web 调价写 API 返回 423，但读取和公开 preview／confirm 可用；不能用直调 API 绕过页面禁用。
- Excel 首次 import 锁模式／grant／相关价格版本，`baseVersion` 变化时 CAS 整批失败且 grant 不消费。
- exact 60 少项／多项／重复／仅公开 18／仅变化行均整批拒绝；成功批次通过正常领域服务原子更新 60 当前价和逐项历史，只递增一次全局版本，并从同版生成完整 18 草稿且不自动发布。
- 领域服务、历史写入、batch 审计或 18 草稿任一步注入失败时全部回滚，grant 不消费；关闭模式前 last batch／60 version／18 draft source version/checksum 核对失败时拒绝关闭。
- grant 过期、复用、同 request/hash 重放、不同 payload 冲突。
- 原始 `1.5`、负数、零、空白、货币符号、逗号、超界值、重复 ID、未知 ID、错误 canonical code 和旧 template 整批拒绝。
- reset 后旧 JWT 失败，durable 审计保留，ephemeral grant 清理，dispatcher 受控恢复。
- active ADMIN 均可见每小时站内提醒；外部提醒失败不会关闭 emergency mode。
