# 官网价格同步专项决定登记

PPS-DEC-001～014 已由大王在 2026-08-14（Asia/Tokyo）明确确认并冻结，状态统一为 `accepted`。这些决定优先于既有通用规格中的冲突默认值，只适用于本价格同步范围；未列出的旧决定仍然有效。任何变更必须创建新契约版本并重新确认，不能静默修改本冻结版本。

## PPS-DEC-001：价格主源与 Excel 边界

- 状态：accepted
- 决定：订单系统是唯一价格主系统和正式 publication revision 分配者。Excel 只作为订单系统的紧急候选输入，永远不能直接写官网。
- 影响：官网旧 Excel 公开写入口必须在切源时硬关闭；订单系统或数据库整体不可用时继续最后快照，过期显示“要相談”。

## PPS-DEC-002：单管理员两步确认

- 状态：accepted，专项替代通用规格中“编制人与审批人必须不同”的默认建议。
- 决定：当前版本由一名获准负责官网价格发布的管理员完成“预览完整 18 项差异 → 填写理由 → 再次确认”。不要求第二名审批人。
- 已确认控制：预览必须绑定基线，提交时重验基线、权限和完整快照；服务端从 JWT 取得可信身份，审计不可变，确认后的快照不可修改。
- 已确认技术细化：10 分钟 `previewId`、active operator + `ADMIN` role + 显式 `PRICE_PUBLISH` capability（ADMIN 不自动代替 capability，非 ADMIN 不能发布）、candidate/mapping/epoch/diff hash 绑定及 `previewId + reason + commandId` 幂等确认。
- 非目标：该决定不降低其他财务、库存、权限或生产部署动作的既有审批要求。

## PPS-DEC-003：Excel 紧急窗口

- 状态：accepted
- 决定：紧急模式由管理员开启并手动关闭，不设置自动关闭时间；开启期间持续显示红色警告，并每小时产生可审计提醒。
- 已确认控制：15 分钟只属于一次性上传 code，不是紧急模式的自动关闭时间。
- 已确认技术细化：模式仅限 ADMIN、状态持久化且重启保留、锁行关闭、`excelGrantEpoch`、撤销未用 grant、与 `publisherEpoch` 分离及并发先提交者决定；每小时站内提醒对所有 active ADMIN 可见并审计，外部通知失败不关闭模式。

## PPS-DEC-004：双边开发责任

- 状态：accepted
- 决定：Claude 负责订单系统和 Excel，Codex 负责跨仓契约、官网 consumer 及最终集成验收。双方不得同时修改订单系统同一分支。
- 已确认交接：大王一次启动 Claude；双方通过固定 contract commit、独立分支、提交编号和交接文件协作。
- 已确认技术细化：C0–C3 仅订单侧本地 `DONE_LOCAL`／`READY_FOR_CODEX_REVIEW`、外发默认关闭，Codex 审查后再实现 consumer；consumer 完成后的 C4a 是使用假数据、公开测试 secret 和非生产数据库的隔离双仓本地 E2E，只有测试 harness 可对 allowlisted localhost／隔离 endpoint 临时启用 publisher，属于正常实现门禁且不需另行授权。C4b 的 staging、真实 secret、生产 shadow、部署和切源分别授权。C0 对产品代码、迁移、工作簿和运行环境保持只读，但允许在 Claude 独立分支新增并提交 `docs/handoffs/price-sync/C0-preflight.md` 证据；该证据提交不算实现。

## PPS-DEC-005：生产动作分别授权

- 状态：accepted
- 决定：本地完成不自动授权合并、部署、迁移、实际工作簿写入、真实密钥配置、生产 shadow、切源或真实价格发布。
- 证据：每项状态必须分别报告，不得用“代码完成”替代“生产已生效”。

## PPS-DEC-006：唯一正式 wire 目标

- 状态：accepted
- 决定：新订单 producer 的唯一正式出站目标是 wire v2。wire v1 只用于审计当前官网接收器和验证迁移前兼容事实；订单 producer 不实现生产降级，也不得在 v2 失败后回退发送 v1。
- 顺序：订单侧 C0–C3 在外发关闭状态下完成；Codex 审查通过后实现官网 v2 consumer；随后自动执行隔离的 C4a 本地 E2E 门禁。只有 C4b 的外部环境与生产动作需要分别授权。

## PPS-DEC-007：Revision、基线与拒绝

- 状态：accepted
- 决定：正式 `revision` 必须大于 `baseRevision`，允许不可复用、可审计的 gap；不再要求等于 `baseRevision + 1`。官网以精确 `baseRevision + baseChecksum + publisherEpoch` 做 compare-and-swap。
- 分配：revision 使用两步 reservation。confirm 必须先按 `commandId` 查已有 reservation/publication；不存在时，独立短事务锁定 counter、分配 revision 并持久化 `RESERVED`（绑定 actor、candidate、commandId 和时间）；主 publication 事务成功后关联 publication 并转为 `CONSUMED`。失败或 crash 后由 reconciler 把遗留 `RESERVED` 转为 `ABANDONED` 并记录原因，任何状态均不得复用。
- Single-flight：正式 publication 使用全局 publication head 串行化。签发可提交 previewId 和 confirm 都必须读取／锁定 head；存在任一未终结正式状态（`RESERVED`、`APPROVED`、`DELIVERY_PENDING`、`RECEIPT_ACCEPTED`、`DELIVERY_FAILED`、`DEAD_LETTER`、`RECONCILIATION_REQUIRED`）时，只允许查看候选／差异，不得签发新的可提交 preview 或 confirm，并返回当前 event/status。只有 `DELIVERED`，或经人工审计终结为 `ABANDONED`／`CANCELLED` 后，才能重新读取官网 base 并重新 preview；禁止基于本地 pending publication 链式构造 base。
- 控制：HTTP 422 表示 producer/contract 违约；隔离失败版本、暂停自动发布链并进入 reconciliation。只有对账完成、修正且获得人工显式授权后，才可用新 event 和新 revision 重试；允许形成 gap，但不得自动用下一版掩盖错误。
- Rollback：只能选择订单 durable 历史中已被官网 activated 且有匹配成功 receipt 的 publication，且 target revision 必须小于新 revision。新 rollback 完整复制目标 18 项的身份和价格核心；只有新 event/candidate/base/epoch/revision、发布／生效时间、按新生效日重新合法化的日期和 checksum 等元数据可变化。仍走同一 preview/reason/confirm/single-flight/Outbox；官网 consumer 必须独立用本地 applied 历史验证 target 存在、已成功且内容一致。不存在、未成功、自指／未来 target 或内容不等均拒绝。

## PPS-DEC-008：Publisher epoch 与生效时间

- 状态：accepted
- 决定：`publisherEpoch` 是官网拥有的跨系统 fencing token，只能由官网在正式主源 writer 激活或撤销时原子递增；订单系统只能读取和携带，不能自行递增。
- 生效：订单 Outbox 以 `available_at` 阻止提前发送，只有到达 `effectiveAt` 才可投递；官网 consumer 必须拒绝未来 `effectiveAt`，不得提前激活。
- 日期：正式 publication 的 18 项 `effectiveDate` 必须全部等于 `effectiveAt` 在 `Asia/Tokyo` 的业务日期，且 `validUntil` 不得早于该日。Shadow 的 18 项 `effectiveDate` 必须全部等于 `generatedAt` 的 JST 业务日期且在生成当日尚未过期；未来／已过期候选不得计入 readiness。公开 snapshot 的 `observedAt` 不得早于生效日，只有处于日期区间内才是 active，超过 `validUntil` 才是 expired，尚未生效的 snapshot 整体非法。
- Shadow epoch：`shadowEpoch` 同样由官网拥有。只有 Codex 侧受保护内部 control command 可由 active ADMIN + 显式 `PRICE_SOURCE_CONTROL` capability + 明确确认创建／轮换；它不是跨仓 API，Claude 不实现。轮换原子生成新 epoch、将 `lastAcceptedSourceVersion` 重置为 `0`（表示本观察窗尚未接收候选）并重启连续 14 天，active-state／需对账 error 返回当前 epoch/version；订单只能读取，不能自造。生产启动／轮换属于 C4b，需大王单独授权；C4a 可用 fixture／fake control。

## PPS-DEC-009：Outbox、回执与公开投影

- 状态：accepted
- 决定：Outbox 权威正文保存为不可变原始 UTF-8 bytes（PostgreSQL `BYTEA`，或能证明字节不变的 `TEXT`）及 body SHA-256；JSONB 只可作查询投影，重试不得重新序列化正文。
- 回执：HTTP 200 只有在回执 schema、event、epoch、revision 和 checksum 全部验证成功后才可记为 `RECEIPT_ACCEPTED`；只有官网确认 exact 18 的同版公开 projection 已 ready，订单 publication 才可记为 `DELIVERED`。

## PPS-DEC-010：认证、审计与 reset

- 状态：accepted
- 决定：受控 60 的所有调价入口均从 JWT subject 重新读取当前 active operator，以保证审计身份可信并拒绝客户端自报 actor/operator；日常内部改单价权限保持现行业务规则，不在本专项中统一提升为 ADMIN。官网价格编制／发布同时要求 active operator、`ADMIN` role 和显式 `PRICE_PUBLISH` capability；`ADMIN` 不自动蕴含 capability，非 ADMIN 即使误配 capability 也不能发布。Excel 模式开关和 grant 管理只要求 ADMIN。审计保存 actor ID、登录名、名称、角色／权限快照，不建立到可重置 `operators` 的外键。
- Reset：9 月 1 日 reset 必须使旧 JWT 失效；稳定 ID、映射、价格审计、publication、revision reservation／gap、Outbox、投递尝试、回执、已完成 import 审计和模式审计进入 KEEP。reset 前暂停 dispatcher 并确认无 pending/inflight；未用 grant 独立存放，可撤销或清理。

## PPS-DEC-011：Excel 救场范围与行身份

- 状态：accepted
- 决定：Excel 只处理正常价格录入页或批量页不可用的场景；订单 backend、数据库和独立发布页仍必须可用。它不处理整个前端、backend 或数据库故障，也永远不能直接批准、发布或写官网。
- 数据：每行必须携带不可变 `integrationId + canonicalCode` 和原始单元格值；禁止按名称模糊匹配、自动建商品、浮点转整数、舍入、钳零或部分接收。
- 主数据语义：Excel emergency import 必须使用受控模板提交受控 60 的完整快照，不是只修改公开 18 草稿。首次导入事务内验证 exact 60 的稳定 ID／canonical code／当前行版本和整数价格语义；CAS 成功后只通过与正常 Web 调价相同的服务端领域服务，原子更新 60 当前价、逐项不可变价格历史和批次审计，递增全局价格版本，并从该新版本生成／刷新完整 18 公开草稿。不得自动批准或发布，任一失败整批回滚且 grant 不消费。
- 双写门禁：Excel emergency 为 ON 时，受控 60 的所有正常 Web 调价写 API 必须在服务端返回 423；读取及公开 preview／confirm 继续可用。首次 Excel import 在同一事务锁定模式行和相关价格版本，重验 grant 的 `baseVersion` 并做 CAS；冲突整批拒绝。
- 关闭核对：关闭模式前必须核对最后成功 import batch（若有）、当前受控 60 全局版本与完整 18 草稿的 source version/checksum 一致；无导入的关闭也必须审计。核对失败不得静默关闭。
- 工作簿门禁：C2/C3 最多证明订单侧 Excel API、grant、parser 和模拟 adapter 完成。实际 `.xlsm` 不是 exact 60 受控模板、不能可靠携带稳定身份／版本，或尚未完成备份副本改造、真实按钮验收和现场替换时标记 `WORKBOOK_INTEGRATION_PENDING`；它不阻止独立基础设施，但阻止声称 Excel 救场 ready。不得退化成只改 18、名称推断或第二价格主系统。

## PPS-DEC-012：契约分发与运行时边界

- 状态：accepted
- 决定：订单仓 vendor 官网固定 commit 下的 `bundle-manifest.json` 本身和其 include-list 列出的不可变核心文件，并保存机器可读 `CONTRACT_LOCK`，记录官网仓库 URL、commit、manifest/hash。CI 离线验证每个列入字节；若存在同级官网 checkout，再额外比较，但不得依赖它。
- 排除：`bundle-manifest.json` 不把自身列入 `files`，避免自引用；`reviews/**`、`CLAUDE_ORDER_SYSTEM_TASK.md` 和 `CLAUDE_HANDOFF_TEMPLATE.md` 不进入不可变 bundle。后续 review 或交接文字不触发 re-vendor；任何已列核心契约变化都必须更新 manifest 并整体 re-vendor。
- 边界：订单服务的构建、测试和运行不得依赖当前电脑上的官网绝对路径，也不得各自维护一份内容相似但无法证明同源的 fixture。

## PPS-DEC-013：官网切源硬门禁

- 状态：accepted
- 决定：切源前必须同时封堵官网旧 Excel 直写、后台逐项价格 API/UI 和官网本地 rollback；价格只能由完整 v2 publication 改变。
- 读取：公开 GET 必须从同一冻结 publication 返回 exact 18 项及同版 revision/checksum；Next 必须保留并验证 version，失败时继续最后批准快照，禁止静默使用源码价格。
- 兼容限制：现有 wire v1 的非 strict 解析、`featured` 假成功、回执歧义和缓存刷新缺口均为切源阻断，不得以“v1 目前能收”视为可生产降级。
- Bootstrap：由 Codex 在官网侧实现一次性的受保护内部 migration/admin command，不是跨仓 API，Claude 不实现。它只在 `publicationReady=false` 时，以 active ADMIN + 独立 bootstrap capability + 明确确认，从当前已批准 exact 18 公开快照做一致性读取和语义校验，并原子建立不可变 bootstrap publication/items、官网本地 bootstrap revision、checksum、epoch/audit 和公开 projection；生产执行需大王单独授权。
- Shadow 解释：完整差异只能由 consumer 依据 active publication 与 candidate 计算；运营解释只能追加并绑定当次 `differenceDigest`，不得修改差异、计数或直接清零。新 candidate／digest 使旧解释失效。

## PPS-DEC-014：Mapping 未决不阻断独立基础设施

- 状态：accepted
- 决定：现有商品 → 受控 60 → 固定 18 的人工 mapping 若尚未获得业务确认，记录为 `MAPPING_REVIEW` 并交大王决定；它只阻止真实草稿、发布就绪、shadow 和切源声明。
- 允许继续：不依赖最终 mapping 内容的稳定 ID、追加迁移、权限、预览命令框架、Outbox、签名、回执、Excel grant、reset 保护和相应测试可继续完成 C1/C2。不得用占位或名称猜测伪装已确认 mapping。
