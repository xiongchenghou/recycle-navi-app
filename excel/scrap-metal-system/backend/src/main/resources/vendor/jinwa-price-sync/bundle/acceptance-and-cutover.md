# 验收、影子运行与切换门禁

## 1. 阶段门禁

### 契约阶段（当前阶段）

- [ ] 大王确认业务版说明和字段所有权。
- [ ] wire v2、active-state、正式 receipt、shadow receipt、error response、public projection 的机器 schema／fixture 和 18 项清单通过离线编译、正负例、checksum 与 HMAC 测试。
- [ ] wire v1 只作为现状兼容审计；新 producer 不含生产降级开关。
- [ ] 官网 bootstrap 已定义为受保护的内部 migration/admin command，而非跨仓 API；shadowEpoch control 同样是官网内部 command。两者均无 Claude producer 实现入口。
- [ ] 契约包提交并记录固定 commit SHA。
- [ ] 除契约、测试和交接文件外，没有修改官网运行逻辑或订单系统。

### Claude C0

- [ ] 产品代码、迁移、实际工作簿和所有运行环境保持只读；唯一写入是 Claude 独立分支的 `docs/handoffs/price-sync/C0-preflight.md` 证据提交，且未被冒充为实现。
- [ ] 外层／内层仓库、HEAD、dirty files、实际 Java/Flyway 和并行窗口范围已记录。
- [ ] 实际运行 Excel 工作簿的哈希、按钮 URL 和请求形状已核实；导出 `.bas` 未被当作生产事实。现场 `.xlsm` 不可读时已标记 `WORKBOOK_INTEGRATION_PENDING`，且未阻止不依赖工作簿的基础设施。
- [ ] 当前全部商品 → 受控 60 → 固定 18 的候选范围、差异和未知项已完整列出；额外商品被保留但排除自动发布。
- [ ] mapping 已经业务确认，或尚未确认部分已明确标为 `MAPPING_REVIEW`；任何一方都没有用名称猜测、占位或当前数字 ID 自动定案。
- [ ] 所有耐久表／字段及 reset KEEP 策略已列明。
- [ ] 若 mapping 尚未确认，状态明确为 `MAPPING_REVIEW`；只关闭真实草稿／发布就绪、shadow 和切源，不阻止独立基础设施 C1/C2。
- [ ] 固定 contract bundle 的 vendor 路径、`bundle-manifest.json` include-list、`CONTRACT_LOCK` 和离线 CI 方案已记录；不依赖本机绝对路径。

### Claude C1–C2

- [ ] 内部调价只生成完整公开草稿，不自动发布。
- [ ] 受控 60 调价入口从 JWT subject 重查当前 active operator，拒绝客户端自报 actor；日常内部改单价权限未被意外提升为 ADMIN。
- [ ] 公开编制／发布同时要求 active operator、ADMIN role 和显式 `PRICE_PUBLISH` capability；ADMIN 无 capability、非 ADMIN 有 capability 均拒绝。10 分钟 previewId 绑定 actor、candidate、mapping、epoch、base 和 diff hash，confirm 只收 `previewId + reason + commandId`，同 actor、事务重验、单次消费且命令可幂等重放。
- [ ] Global publication head 强制 single-flight：签发可提交 preview 和 confirm 均锁 head；任一未终结正式状态下只读展示候选／差异并返回 busy + 当前 event/status。只有 DELIVERED 或人工审计 ABANDONED/CANCELLED 后重读官网 base、重新 preview；禁止本地 pending 链式 base。
- [ ] 两管理员并发 confirm 最多一个 revision reservation；失败者无 reservation、原 preview 不可复用。crash 后 RESERVED、DELIVERY_FAILED、DEAD_LETTER 和 RECONCILIATION_REQUIRED 均继续占 head，直到按契约终结。
- [ ] publication、18 项冻结快照、Outbox、preview consumption 和 reservation→`CONSUMED` 转换在主事务中原子提交；revision 的 `RESERVED` 行已由前置短事务持久化。
- [ ] revision 使用两阶段 reservation：独立短事务锁 counter 并持久 `RESERVED`，主 publication 事务转 `CONSUMED`／关联 publication，失败或 crash 由 reconciler 转 `ABANDONED`；commandId 先查 reservation/publication，任何状态不复用。
- [ ] revision 大于 baseRevision，真实持久化 gap 不复用且有原因审计；exact base revision/checksum/epoch 用于 CAS；影子不消耗 revision。
- [ ] Rollback 只允许订单 durable 且有官网 activated/success receipt 的旧 publication，target revision 小于新 revision；18 项身份/displayMode/prices/unit/taxIncluded 与目标完全一致，仅新 publication 元数据及满足新 JST 生效日的日期改变。仍走 preview/reason/confirm/single-flight/reservation/Outbox。
- [ ] Outbox 保存不可变 raw UTF-8 bytes + body SHA-256，`available_at` 阻止 effectiveAt 前发送；JSONB 不用于重建重试 body。
- [ ] 200 先验 receipt 才进入 `RECEIPT_ACCEPTED`，projection ready 后才 `DELIVERED`；异常 200、409、422 进入 reconciliation。422 隔离失败版并暂停自动链，只有对账完成、修正且人工显式授权后，才可重新预览并创建新 event/revision。
- [ ] 正式与 shadow 发送前均持久 request/event/raw-hash attempt；首次响应丢失、本地无 prior receipt 时，匹配 attempt 的 `idempotent_replay=true` receipt 可验证后接受并持久。完全无对应 attempt 或关联不匹配的 replay receipt 作为异常 200 对账。
- [ ] `publicationReady=false` 时订单系统停止正式 preview／confirm／publication，既不发送 baseRevision 0／null checksum，也不实现或调用 bootstrap；ready 后只使用 state 返回的真实 current revision/checksum。
- [ ] 订单 producer 从 active-state／error 读取官网拥有的 `currentShadowEpoch + lastAcceptedSourceVersion`，不得自造或轮换 epoch；state 无 current epoch 时不得启动生产 shadow。
- [ ] Excel 只通过订单系统统一领域服务更新受控 60 主数据／历史并派生完整 18 草稿；不直接批准、发布或写官网。每行使用 `integrationId + canonicalCode + row version + raw cell`，禁止模糊匹配、舍入、钳零或部分接收。
- [ ] Excel payload 是当前受控模板 exact 60 完整快照，每行稳定 ID/canonical code/row version/raw cell 恰好一次；少项、多项、重复、只传变化行或公开 18 整批拒绝。
- [ ] Excel 成功 import 只走正常 Web 调价共用的服务端领域服务，在同一事务原子更新 60 当前价、逐项不可变历史、batch 审计、一次全局价格版本递增和同版完整 18 草稿；不自动批准／发布。任一步失败全回滚且 grant 不消费。
- [ ] Excel 模式仅 ADMIN、持久、无 TTL、重启保留，持续红色横幅；每小时站内提醒对所有 active ADMIN 可见并审计，外部通知失败不会关闭模式。15 分钟只属于一次性 grant。
- [ ] 模式 ON 时，受控 60 的所有正常 Web 单项／批量调价写 API 服务端返回 423；正常 Web 写事务提交前重查／锁定同一模式事实并递增 grant `baseVersion` 对应的价格版本。读取、审计查询和公开 preview／confirm 可用。
- [ ] 首次 Excel import 在同一事务锁模式、grant 和相关价格版本，重验 grant `baseVersion` 并做 CAS；冲突整批拒绝且不消费 grant。
- [ ] 关闭模式锁行、递增 `excelGrantEpoch`、撤销未用 grant；关闭／首次上传并发和精确重放已测试，且不改变 `publisherEpoch`。
- [ ] 关闭模式前已核对最后成功 import batch（若有）、当前 60 全局价格版本和 18 草稿 source version/checksum；无 import 的关闭有明确审计，漂移时拒绝关闭。
- [ ] 9 月 1 日 reset 保留稳定 ID、映射、价格审计、publication、revision reservation/gap、Outbox/attempt、回执、完成 import、已消费 grant 的最小重放绑定和模式审计；ephemeral 的未消费 grant 分表可清。
- [ ] reset 前 dispatcher 暂停且 pending/inflight 为 0；reset 后旧 JWT 失效，actor 快照无 operators FK，revision/checksum 可恢复。
- [ ] C2/C3 的 Excel 完成声明仅覆盖 API、grant、exact-60 parser、校验器和模拟 adapter。实际 `.xlsm` 不是 exact 60、不能可靠映射稳定身份／版本，或未完成备份副本改造、真实按钮验收和现场替换时，状态为 `WORKBOOK_INTEGRATION_PENDING`，不得声称 Excel 救场 ready。

### Claude C3：订单侧本地出口

- [ ] 订单侧完整门禁和故障测试通过，vendor bundle／`CONTRACT_LOCK` 离线校验通过。
- [ ] Publisher 默认 disabled，未向任何真实官网外发。
- [ ] 交接状态仅为 `DONE_LOCAL`／`READY_FOR_CODEX_REVIEW`；不声称 E2E、staging、shadow 或 cutover ready。
- [ ] C4a 隔离本地 E2E 计划、未完成的 `MAPPING_REVIEW` 和 `WORKBOOK_INTEGRATION_PENDING` 已列明。

### Codex consumer（C3 后）

- [ ] 官网 bootstrap 是仅内部可达的 migration/admin command，不挂在跨仓 HMAC API；只有 `publicationReady=false`、active ADMIN、显式 `PRICE_BOOTSTRAP` capability、唯一 commandId、非空 reason 和当前公开快照 digest 明确确认时可执行。
- [ ] Bootstrap 从当前已批准且实际支撑公开 GET 的快照做同一一致性读取，严格验证 exact 18、ID/slug 和价格／日期语义；不得接收价格正文、读取源码 fallback、补缺、猜值或改变价格。
- [ ] Bootstrap 事务锁定状态和迁移初始化为 0 的官网内部 counter，首次唯一成功分配 revision 1；原子创建 immutable publication + items、checksum、publisherEpoch/audit 和同版 public projection。既存 publication、非零／冲突 counter 或不一致历史必须拒绝并人工对账。
- [ ] Bootstrap `commandId` 同绑定重放返回原结果，不同输入冲突；任何失败完整回滚。成功后 active-state 为 ready 并返回真实 revision/checksum，后续正式 revision 仍只由订单分配且大于该 base。
- [ ] 若已有 legacy price items 但无 publication，管理员已先人工比对实际公开 API exact 18 与一致性读取结果，再确认 digest；迁移没有静默包裹已有 items。
- [ ] 官网 shadowEpoch 只能由受保护内部 control command 创建／轮换；每次要求 active ADMIN + 显式 `PRICE_SOURCE_CONTROL` capability + 唯一 commandId + reason + 明确确认，并保存不可变审计。它不是跨仓 API，Claude 不实现。
- [ ] Shadow control 同 command/binding 重放返回原结果，不同输入冲突；轮换原子生成新 epoch、将 `lastAcceptedSourceVersion` 重置为 `0`（本观察窗尚未接收候选）并重新开始连续 14 天计时。active-state 和需对账 error 返回 currentShadowEpoch + lastAcceptedSourceVersion。
- [ ] 官网实现 wire v2 consumer；wire v1 只保留迁移审计，不作为订单 producer 的生产降级路径。
- [ ] active-state、正式 receipt、shadow receipt、error response 和 public projection 按固定机器 schema 实现。
- [ ] 固定 18 slug 每个恰好一次；未知、重复、缺失均整批拒绝。
- [ ] v2 strict 拒绝额外字段，checksum 覆盖的所有字段都真实原子落库。
- [ ] 同 event/hash 幂等返回原 receipt；同 event/不同 hash 冲突。
- [ ] revision 可有审计 gap；exact baseRevision/baseChecksum/publisherEpoch CAS、乱序和 stale 语义完整。
- [ ] `publisherEpoch` 只在官网正式 writer 激活／撤销事务中递增；Excel 关闭不会影响它。
- [ ] consumer 拒绝未来 `effectiveAt`。
- [ ] 正式 publication 的 18 项 effectiveDate 全等于 effectiveAt 的 JST 业务日，validUntil 不早于该日；shadow 的 18 项 effectiveDate 全等于 generatedAt JST 日且生成当日未过期，未来／过期候选不计 readiness。
- [ ] Public snapshot observedAt 不早于生效日；仅日期区间内为 active，超过 validUntil 才 expired，尚未生效 snapshot 整体拒绝。UTC/JST 跨日边界无少一天／提前一天。
- [ ] 旧 Excel 公开 commit 在订单主源切换时永久拒绝（明确 410 或等价硬门禁）。
- [ ] 官网后台逐项价格写 API/UI 在订单主源切换时永久拒绝或只读；不能绕过完整 publication。
- [ ] 官网本地回滚不再分配正式 revision，只能请求／消费订单系统的新 publication。
- [ ] Consumer 对 rollback 独立查询官网本地 applied 历史，拒绝不存在、未成功、不小于新 revision（自指／未来）或 18 项价格核心不等；不能只信 producer 标记。
- [ ] 公开 GET 从同一冻结 publication 返回 exact 18 + 同版 revision/checksum；Next 保留并验证 version，不静默回退源码价格，失败时继续最后批准快照，过期显示“要相談”。
- [ ] receipt 只有在 exact 18 public projection ready 后才能让订单标记 `DELIVERED`；缓存刷新失败有可靠、持久重试闭环。
- [ ] Shadow consumer 从同一 active publication + candidate 自算完整差异和 `differenceDigest`；运营解释只能追加／绑定该 digest，不能修改差异或计数、不能直接清零。新 candidate／digest 使旧解释失效，并重算 unexplained 状态。
- [ ] shadow 记录连续心跳、新鲜度和上述逐项差异／解释证据，不能靠把计数改成 0 通过。

### C4a：无需另行授权的隔离双仓本地 E2E

- [ ] Codex 已接受 Claude C3 交接，订单 publisher 的默认／生产配置仍 disabled。
- [ ] 官网 consumer 已完成后，测试 harness 只对 allowlisted localhost／隔离 endpoint 临时启用 publisher，使用假数据、契约公开测试 secret、非生产数据库自动运行双仓 E2E；没有连接 staging、生产或真实外部 endpoint。
- [ ] C4a 全部门禁通过；失败只返回实现阶段修复，不自动进入任何外部环境。
- [ ] Bootstrap 与 shadowEpoch 使用 fixture／fake internal control 覆盖，不暴露生产入口；fake shadow 轮换会把 lastAcceptedSourceVersion 重置为 `0` 并重启测试观察窗。

### C4b：分别授权的外部／生产阶段

- [ ] staging、真实 secret、生产 bootstrap、启动／轮换生产 shadowEpoch、生产 shadow 和部署分别获得授权。
- [ ] 连续 14 天生产 shadow、Go/No-Go、切源和首个真实 publication 各自有独立证据与授权。

## 2. 自动测试矩阵

| 场景 | Java producer | Node consumer | 集成/E2E |
|---|---:|---:|---:|
| vendor manifest／CONTRACT_LOCK 离线验证 | 必须 | 不适用 | C4a 必须 |
| wire v2 正向 fixture 的 raw bytes/checksum/HMAC | 必须 | 必须 | C4a 必须 |
| 18 个真实 slug 恰好一次 | 必须 | 必须 | 必须 |
| 少项、重复、未知 slug、错误 ID/slug 配对、额外字段 | 必须 | 必须 | 必须 |
| quote／range／正整数／负数／小数 | 必须 | 必须 | 必须 |
| 日期有效性、JST 不少一天、future effectiveAt、过期转要相談 | 必须 | 必须 | 必须 |
| 正式 effectiveAt JST 日与 18 effectiveDate 全等、validUntil 下界 | 必须 | 必须 | C4a 必须 |
| shadow generatedAt JST 日与 18 effectiveDate 全等、未来／过期不计 readiness | 必须 | 必须 | C4a 必须 |
| public observedAt 尚未生效拒绝、区间内 active、过期 expired、JST 跨日 | 不适用 | 必须 | C4a 必须 |
| preview 过期／跨 actor／候选或 base 变化／同 command 重放 | 必须 | 不适用 | C4a 必须 |
| single-flight 未终结 busy／双管理员 confirm／终结后重读官网 base | 必须 | 不适用 | C4a 必须 |
| revision reservation 后、publication 前 crash；超时 RESERVED 对账 | 必须 | 不适用 | C4a 必须 |
| bootstrap 空状态／已有 legacy items、非 18／未知项、权限组合 | 不实现 | 必须 | C4a 必须 |
| bootstrap 并发、command 重放／冲突、事务回滚、成功 state/projection | 不实现 | 必须 | C4a 必须 |
| shadowEpoch control 权限、command 重放／冲突、轮换清 version／重启 14 天 | 只读 state | 必须 | C4a 必须 |
| 同 event 同 hash 重放 | 必须 | 必须 | 必须 |
| 同 event 不同 hash | 必须 | 必须 | 必须 |
| stale、审计 gap、gap 不复用、base/epoch mismatch、并发发布 | 必须 | 必须 | 必须 |
| 响应提交后丢失再重放 | 必须 | 必须 | 必须 |
| 无 prior receipt、有持久 attempt 的匹配 replay 接受；无 attempt replay 拒绝 | 必须 | 必须 | C4a 必须 |
| 200 receipt 错配、409、422、429／5xx 策略 | 必须 | 必须 | 必须 |
| shadow 差异由 consumer 自算、解释绑定 digest、新候选使旧解释失效 | 不适用 | 必须 | C4a 必须 |
| Outbox raw bytes、available_at、网络中断、退避、死信 | 必须 | 回执 | 必须 |
| Excel 模式重启／全 active ADMIN 提醒／外部提醒失败／并发关闭 | 必须 | 不适用 | C4a 必须 |
| 模式 ON 时正常 Web 调价写 API 423，读取／公开发布可用 | 必须 | 不适用 | C4a 必须 |
| Excel import 锁与 baseVersion CAS／grant 不误消费 | 必须 | 不适用 | C4a 必须 |
| Excel exact 60 + row version；60/history/batch/global-version/18-draft 原子性 | 必须 | 不适用 | C4a 必须 |
| Excel 关闭前 batch／60 version／18 draft source 对账 | 必须 | 不适用 | C4a 必须 |
| Excel grant 过期／精确重放／不同 payload／旧 epoch | 必须 | 不适用 | C4a 必须 |
| Excel raw cell 小数／负数／超界／模糊名拒绝 | 必须 | 不适用 | C4a 必须 |
| JWT active、ADMIN／PRICE_PUBLISH 四种组合、客户端伪造 actor | 必须 | 必须 | 必须 |
| rollback durable success target、新 revision、核心完全复制、非法 target/content 拒绝 | 必须 | 必须 | C4a 必须 |
| reset KEEP、dispatcher pause、旧 JWT 失效、clean-room Flyway | 必须 | 迁移测试 | C4a 演练 |

双方各自还必须运行仓库完整门禁。官网至少：

```bash
npm run lint
npm test
git diff --check
```

订单系统必须按当前 Java 21 项目说明运行完整 Maven、前端、Flyway clean-room、secret scan 和 reset rehearsal；精确命令由 Claude C0 依据当前仓库确定并记录，不能沿用过时测试数量。

## 3. C4b 的 14 天生产影子证据

14 天生产影子属于 C4b，不能由 C4a 自动启动。开始计时前必须按顺序完成：

1. 读取官网 active-state；若 `publicationReady=false`，先获得大王对生产 bootstrap 的单独授权，由 Codex 执行官网内部 bootstrap command，并重新验证 ready/current revision/checksum 与同版 exact 18 公开 API。
2. 获得大王对启动／轮换生产 shadowEpoch 的单独授权，由 Codex 执行官网内部 shadow control command；记录新 epoch、`lastAcceptedSourceVersion=0`（本观察窗尚未接收候选）和不可变审计。
3. 订单系统从 active-state 读取该 epoch/version 后才开始发送候选；从 control command 成功时点重新计算完整连续 14 天。

影子运行只接收候选并比较，不影响真实官网价格，也不消耗正式 publication revision。每日证据至少包含：

- contract commit、producer commit、consumer commit 和环境。
- candidate ID/sourceVersion、18 项数量和 checksum。
- 官网拥有的 currentShadowEpoch、lastAcceptedSourceVersion、接收时间、最后心跳，以及 consumer 从同一 active + candidate 自算的逐项差异／digest。
- 每个差异的字段、绑定 differenceDigest 的追加解释、解释人、时间和状态；解释不得修改差异或计数，禁止直接清零。新 candidate／digest 到达后旧解释自动失效。
- 当日断连、重试、死信、告警和恢复结果。
- 实际公开 API/页面仍读取原 active revision 的证明。

门禁：

- 连续 14×24 小时，无无法解释的断档。
- 最后候选足够新鲜（默认不超过约定发送周期的 2 倍；C4b 计划写明具体周期）。
- 受控商品稳定 ID 完整、固定 18 项完整、零未解释差异。
- 人工验证发生在最后一份候选之后；新候选到达后若出现差异，旧验证失效。

若目标是 2026-09-01 切源，14 天观察原则上最迟 2026-08-18 开始。若未获得连续证据，订单业务可按计划启用，但官网价格继续上一批准版本，不因日期强切。

## 4. 切换前 Go／No-Go

以下任一项不满足即 No-Go：

- [ ] 两仓固定到明确 commit，工作区无不明修改。
- [ ] CONTRACT_LOCK、wire v2 共享 fixture、机器 schema 和全部负例通过；producer 无 v1 生产降级。
- [ ] 生产迁移已在隔离副本 clean-room／升级演练，恢复演练通过。
- [ ] 订单系统 durable 表已加入 reset KEEP，dispatcher reset 门禁通过，revision/gap 和最后 receipt 可恢复，旧 JWT 已失效。
- [ ] 60 项稳定身份及 18 项 mapping 经业务签字。
- [ ] `WORKBOOK_INTEGRATION_PENDING` 已关闭，实际 `.xlsm` 备份副本改造、真实按钮验收、恢复演练和现场替换证据齐全；否则不得把 Excel 救场列为 ready。
- [ ] 连续 14 天 shadow、最后心跳新鲜、零未解释差异。
- [ ] 官网旧 Excel 直写、后台逐项价格 API/UI、官网本地 rollback 三条绕过路径均已硬封堵并有负向证据。
- [ ] 官网 active-state/bootstrap 已建立真实 active revision/checksum 和 publisherEpoch，订单没有自行递增 epoch。
- [ ] 当前生产 shadowEpoch 由官网内部 control command 建立且有独立授权／审计；订单使用 state 返回的 epoch/version，没有自造 epoch。最近一次轮换后的连续 14 天重新完整计算。
- [ ] 公开 GET 从同一冻结 publication 返回 exact 18 + 同版 revision/checksum，Next 保留 version 且无源码价格 fallback。
- [ ] 重复、乱序、响应丢失、网络中断、死信、回滚和 Excel 应急演练通过。
- [ ] P0/P1 为 0，告警和 Runbook 可用。
- [ ] 环境密钥轮换与写入获得单独授权，Git/日志/工作簿不含 secret。
- [ ] 大王分别批准两仓合并、部署、迁移、切源和首个真实 publication。

## 5. 切换顺序

1. 冻结价格操作窗口，记录订单系统与官网部署版本。
2. 通过受保护 active-state 读取并保存官网当前 publisherEpoch、active revision/checksum、currentShadowEpoch、lastAcceptedSourceVersion、同版 exact 18 API 和页面证据。
3. 要求 `publicationReady=true`，并确认 current revision/checksum 与 C4b shadow 使用的 bootstrap/active 基线一致。若为 false 或不一致，本次切源立即 No-Go；不得在切源窗口临时 bootstrap，必须回到另行授权的 C4b 初始化并重新取得连续证据。
4. 要求 currentShadowEpoch 与已验收的完整 14 天证据相同，lastAcceptedSourceVersion 与最后候选一致。缺失或发生轮换时本次切源立即 No-Go，并从新 epoch 重新观察 14 天；不得让订单自造 epoch 或沿用旧解释。
5. 确认 Outbox 无未知积压，备份与恢复点可用。
6. 同一切源门禁中永久关闭官网旧 Excel 公开写、后台逐项价格 API/UI 和本地 rollback；验证三者明确拒绝。
7. 官网在正式 writer 激活事务中原子递增 publisherEpoch；订单系统只读取该 epoch，并以官网当前 revision/checksum 冻结第一份正式 publication。
8. 到达 publication `effectiveAt` 后，订单 Outbox 才允许发送完整 18 项；官网拒绝任何未来生效时间。
9. 官网返回已校验 receipt 并准备同版 exact 18 public projection；订单依次进入 RECEIPT_ACCEPTED、DELIVERED。
10. 核对订单回执、官网冻结 publication、公开 API、Next version、缓存和实际页面的 revision/checksum/价格。
11. 进入 72 小时加强观察；监控 Outbox、签名拒绝、审计 gap、reconciliation、死信、页面过期和 checksum 漂移。

## 6. 故障和回切

- 官网接收／缓存暂时故障：订单 publication 保持 `DELIVERY_PENDING` 并重试，官网显示上一批准版本。
- 正常价格录入页／批量页故障，但订单 backend、数据库、ADMIN 管理入口和独立发布页正常：可开启 Excel 紧急候选模式，仍走同一 `PRICE_PUBLISH` 预览／确认／发布。
- Excel emergency 为 ON：所有受控 60 正常 Web 调价写 API 服务端 423，避免 Web 与 Excel 双写；读取和公开发布流程继续可用。
- 整个订单前端故障：Excel 不能绕过独立发布页完成批准或发布；先恢复前端／独立发布能力。
- 订单后端／数据库完全故障：不允许 Excel 直写官网；官网继续最后版本，过期“要相談”，优先恢复订单系统。
- 错误价格已发布：订单系统复制历史快照，分配新 revision 并发布 rollback；不删除历史。
- 回切正常模式：关闭 Excel 紧急入口、撤销未用 code、核对官网 active revision/checksum、生成完整影子候选并逐项解释差异后恢复。

## 7. 分别授权的外部动作

本地完成不授权以下任何动作：

- 订单系统合并／后端部署／前端部署／Flyway 生产迁移。
- 实际 `.xlsm` 写入、分发或现场替换。
- 官网合并／后端部署／前端部署。
- 真实 HMAC／Excel 凭据轮换和 Secret Manager 写入。
- C4b staging、生产 bootstrap、启动／轮换生产 shadowEpoch、启动生产 shadow、关闭旧接口、部署、切换主源、发布或回滚真实价格。使用假数据、公开测试 secret、非生产数据库和本地 endpoint 的 C4a 隔离双仓 E2E／fake control 不在此授权清单内。
- 正式域名、旧 WordPress、DNS、Google Ads 或外部账号变更。
