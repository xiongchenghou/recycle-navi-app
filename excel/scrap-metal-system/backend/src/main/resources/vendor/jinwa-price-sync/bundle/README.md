# 官网公开价格同步契约包

状态：`FROZEN`

契约包版本：`jinwa-price-sync-v2.0.0`

冻结确认：`2026-08-14`（Asia/Tokyo）

现网接收事实：`schemaVersion = 1`（仅兼容审计，不是新 producer 目标）

新订单 producer 唯一正式目标：`schemaVersion = 2`（禁止生产降级）

时区：`Asia/Tokyo`

> 本目录是订单系统与官网之间公开价格同步的唯一跨仓权威来源。本版本已经大王确认并冻结接口、金样与交接流程；这不代表订单系统或官网功能已经完成，也不代表生产环境已经部署、切源或发布价格。

## 1. 权威范围

本契约覆盖：

- 订单系统向官网发送完整 18 项公开价格快照。
- 请求签名、checksum、幂等、revision、回执和错误语义。
- Claude（订单系统）与 Codex（官网）的分工、交接和验收。
- Excel 作为订单系统的受控紧急输入，而不是官网写入者。

本契约不覆盖订单系统内部商品维护 API、Excel 文件格式、客户/传票/财务数据，也不允许这些内容进入公开载荷。

出现冲突时，权威顺序是：

1. 大王明确批准并写入本目录 `DECISIONS.md`、状态为 `accepted` 的最新决定。
2. 本目录中的 wire schema、`canonicalization.md` 和金样。
3. 本目录其他说明。
4. 既有现代化规格、项目记忆和历史实现。

`DECISIONS.md` 中 PPS-DEC-001～014 已由大王确认并统一为 `accepted`。当前版本固定为 `jinwa-price-sync-v2.0.0`／`FROZEN`；后续若改变任一列入 manifest 的核心语义、schema、fixture 或金样，必须创建新契约版本、重算 manifest、重新测试并重新取得确认，不能在本版本内静默修改。

固定本契约时必须记录 Git commit。Claude 若读取不到指定 commit，或 `bundle-manifest.json`／其 include-list 中任一核心文件与指定 commit 不一致，必须在 C0 停止并报告。明确排除的 `reviews/**` 和两份 Claude 操作文档可在冻结后继续更新，不改变 vendor bundle；但仍须记录其来源和 dirty 状态，不能让它们覆盖固定核心。

## 2. 已确认业务与技术决定

已确认业务决定、技术锁定项及其对旧通用默认值的替代关系见 `DECISIONS.md`。

### 已确认业务决定

- 订单系统是内部 60 项和公开 18 项价格的唯一主系统，也是正式 publication revision 的唯一分配者。
- 内部商品价格变化只生成公开草稿，不自动公开。
- 一名管理员可以完成“预览完整差异 → 填写理由 → 再次确认”，不要求第二名审批人；审计身份必须由服务端取得，不能由客户端自报。
- 官网只保存并显示批准后的完整 18 项不可变价格快照；任一项不合法则整批拒绝并继续显示上一批准版本。
- Excel 永远不能直接修改官网。它只可在订单系统紧急模式下上传候选数据，之后仍走同一草稿、确认、publication、Outbox 和回执流程。
- Excel 紧急上传是受控 60 的完整价格快照，不是公开 18 的单独编辑器；成功后先更新订单主数据／价格历史，再由同一版本派生完整 18 公开草稿，绝不自动批准或发布。
- Excel 紧急模式由管理员手动关闭；开启期间必须持续红色警告、每小时提醒。每次上传使用 15 分钟、一次性且不落盘的代码。
- 订单系统后端或数据库整体不可用时，Excel 不得绕过它。官网继续显示最后有效快照；价格过期后显示“要相談”。
- 回滚也是一份新的完整 publication。订单系统分配新 revision；官网不得自行抢占 revision。
- 合并、部署、写入环境密钥、生产迁移、切源和第一次真实价格发布均需大王分别授权。

### 已确认并冻结的技术锁定项

- 新 producer 只实现 wire v2，wire v1 只做现状兼容审计，禁止生产降级。
- 公开编制／发布同时要求 active operator、`ADMIN` role 和显式 `PRICE_PUBLISH` capability；`ADMIN` 不自动代替 capability。服务端以 10 分钟 `previewId` 强制同一满足两项条件的管理员完成两步确认，并从 JWT subject 重查身份、角色和权限。
- revision 允许不可复用、可审计的 gap；官网以 exact `publisherEpoch + baseRevision + baseChecksum` 做 CAS。
- `publisherEpoch` 由官网拥有，与订单本地 `excelGrantEpoch` 分离；Outbox 保存原始字节，按 `effectiveAt` 到点投递，严格验证 receipt 后才推进状态。
- `shadowEpoch` 也由官网拥有；订单只能从 active-state／error 读取 current epoch 和 last accepted source version，不能自行创建或轮换观察窗。
- Excel 模式、423 双写门禁、grant/CAS、行身份、reset、实际工作簿门禁、契约 vendor 和官网切源硬门禁按 PPS-DEC-006～014 及两份专项流程文档执行。
- Claude 的 C0–C3 只交付订单侧本地 `DONE_LOCAL`／`READY_FOR_CODEX_REVIEW`，所有跨系统外发默认关闭。Codex 审查后才实现官网 v2 consumer；之后使用假数据、公开测试 secret 和非生产数据库的隔离双仓 C4a 本地 E2E 是正常实现验证，不需另行授权，测试 harness 只可对 allowlisted localhost／隔离 endpoint 临时启用 publisher。C4b 的 staging、真实 secret、生产 shadow、部署和切源分别授权。
- C0 对产品代码、迁移、实际工作簿和运行环境严格只读；唯一允许的写入是在 Claude 独立分支新增并提交 `docs/handoffs/price-sync/C0-preflight.md` 审计证据，该文档提交不属于功能实现。

## 3. 系统责任边界

| 责任 | Claude／订单系统 | Codex／官网 |
|---|---|---|
| 内部商品 | 维护受控商品、稳定 integration ID、价格历史 | 不接收内部细价 |
| 60→18 | 人工确认稳定映射，生成公开草稿 | 校验固定 18 个公开 slug |
| 正式发布 | 审批、分配 revision、冻结快照、写 Outbox | 验签、验 checksum、幂等接收、原子激活 |
| revision／回滚 | 唯一分配者；回滚生成新 publication | 只消费，不自行生成正式 revision |
| Excel | 紧急候选 API/grant/parser/adapter、双写封锁、工作簿接入状态 | 切源后旧直写入口永久拒绝 |
| 网站内容 | 不发送名称、图片、SEO、重点和排序 | 独占名称、说明、图片、SEO、`featured`、`sortOrder` |
| 交付 | 独立订单分支；C0–C3 本地完成且外发关闭 | 审查订单交付后实现 v2 consumer；C4a 隔离本地 E2E，C4b 外部／生产门禁 |

订单系统拥有并发送的字段只有公开项目身份和价格展示事实：`publicItemId`（wire v2 引入）、`slug`、`displayMode`、`priceLow`、`priceHigh`、`unit`、`taxIncluded`、`effectiveDate`、`validUntil`。

现有 wire v1 为兼容审计仍包含 `featured`、`active`、`sortOrder`。它只用于证明现网接收器事实和迁移差异，不是新订单 producer 的生产发送格式。新 producer 只实现 wire v2，不发送这三个内容字段，也不得在 v2 失败后降级发送 v1；`active` 的语义由是否存在于固定 18 项及价格状态表达。

## 4. 数据流与状态

```mermaid
flowchart LR
  A["订单系统正常Web调价"] --> M["受控60当前价＋不可变历史"]
  X["Excel exact60紧急导入"] --> M
  M --> B["同一版本生成完整18项公开草稿"]
  B --> C["10分钟 previewId＋理由＋同人再次确认"]
  C --> R["短事务预留revision（RESERVED）"]
  R --> D["不可变publication＋Outbox（主事务）"]
  D --> E["HMAC签名完整快照"]
  E --> F["官网验签、验版本、整批原子激活"]
  F --> G["持久回执"]
  G --> H["订单系统更新投递状态"]
```

正式 publication 的最小状态：

```text
DRAFT → READY_FOR_REVIEW → APPROVED → DELIVERY_PENDING
       → RECEIPT_ACCEPTED → DELIVERED（官网 projection ready）
       → DELIVERY_FAILED／DEAD_LETTER（可见、可审计、可安全重放）
       → RECONCILIATION_REQUIRED（409／422／异常200）
```

- 草稿可以重建，`APPROVED` 后的 18 项快照、event ID、revision、checksum 和正文不可修改。
- 正式发布全局 single-flight：`RESERVED`、`APPROVED`、`DELIVERY_PENDING`、`RECEIPT_ACCEPTED`、`DELIVERY_FAILED`、`DEAD_LETTER` 或 `RECONCILIATION_REQUIRED` 任一存在时，候选／差异仍可只读展示，但不得签发新可提交 previewId 或接受新 confirm；响应必须给出 busy 和当前 event/status。只有 `DELIVERED`，或人工审计终结的 `ABANDONED`／`CANCELLED` 后，才重新查询官网 base 并重新预览。
- Outbox 保存不可变的原始 UTF-8 bytes 和 body SHA-256；JSONB 只能作查询投影。网络、超时、429、5xx 重试同一个 event 和相同原始 body，禁止重新序列化。
- HTTP 200 必须先校验 receipt schema、event、epoch、revision 和 checksum 才进入 `RECEIPT_ACCEPTED`；官网确认同版 exact 18 projection ready 后才进入 `DELIVERED`。
- 401/403 停止快速重试并告警；409 进入对账。422 是 producer／contract 违约：隔离失败版本、暂停自动发布链并进入 `RECONCILIATION_REQUIRED`；只有对账完成、修正且人工显式授权后，才可创建新 event／revision，不能自动用下一版掩盖错误。
- HTTP 响应丢失时重放相同 event，官网返回原处理结果。
- `effectiveAt` 到达前 Outbox 以 `available_at` 阻止发送；官网拒绝未来 `effectiveAt`，双方均不得提前激活。

## 5. Revision、影子与回滚

- `revision` 是订单系统分配的正式发布序列，必须大于 `baseRevision`。分配采用两步 reservation：独立短事务锁 counter 并持久化 `RESERVED`（actor、candidate、commandId、时间），主 publication 事务成功后关联并转 `CONSUMED`；失败或 crash 遗留项由 reconciler 转 `ABANDONED` 并记录原因。不得把与 reservation 同事务回滚的数字声称为 gap，也不得回填或复用任何已预留 revision。
- Preview 签发与 confirm 都读取／锁定同一个 global publication head。两个管理员可同时只读查看差异，但 confirm 竞态最多一个事务创建 reservation；失败者不得获得第二个 reservation，必须等待当前 event 终结、重新读取官网 active base 并重新 preview。不得使用本地未投递／未确认 publication 作为下一版 base。
- `baseRevision + baseChecksum + publisherEpoch` 来自官网持久回执或受保护的 active-state 查询，并由官网执行精确 compare-and-swap；任一值变化时旧预览提交必须冲突并重新预览。
- 影子期不得消耗正式 revision。影子候选使用独立的 `candidateId`／`sourceVersion`。
- 切源时以官网当时实际 `activeRevision + checksum` 为基线，订单系统重新冻结第一份正式 publication。
- 正常发布、Excel 紧急发布和回滚共用同一个 revision 分配器。
- `publisherEpoch` 是官网拥有的跨系统 fencing token，只能由官网在正式 writer 激活或撤销时原子递增；订单系统只能读取和携带。它与订单本地 `excelGrantEpoch` 无关。
- 新 producer 唯一实现 wire v2。C0–C3 的外发默认关闭；Codex 审查并完成 consumer 后，自动执行隔离 C4a 本地 E2E，仅由测试 harness 对 allowlisted localhost／隔离 endpoint 临时启用 publisher。C4b 的 staging、真实 secret、生产 shadow、部署和切源必须分别授权。任何环境均禁止自动降级发送 wire v1。

### 5.1 官网内部 bootstrap

Bootstrap 仅用于把官网切源前“已经批准并正在公开展示的 exact 18 快照”纳入不可变 publication 历史。它是 Codex 负责的官网内部 migration/admin command，不是跨仓 API，不接受订单系统 HMAC 请求，Claude 不实现、调用或模拟生产 bootstrap。

命令必须同时满足：

- active-state 为 `publicationReady=false`，且 current revision/checksum 都为 null；已有 active publication 时一律拒绝。
- 当前 JWT operator 仍 active，同时具有 `ADMIN` role 和独立 `PRICE_BOOTSTRAP` capability；ADMIN 不自动获得该 capability。
- 操作者提交唯一 `commandId`、非空 reason、对当前公开快照 digest 的明确确认；不得提交价格正文。
- 官网从当前已批准、实际支撑公开 GET 的数据做同一一致性读取，要求 exact 18、固定 ID/slug、整数价格、日期和全部语义规则通过。不得读取源码 fallback、猜价格、补缺项或顺便改价。

官网在一个事务中锁定 bootstrap 状态和内部 counter。counter 由迁移初始化为 0，首次且唯一成功命令分配官网本地 bootstrap revision 1；若发现任何既存 publication、非零／冲突 counter 或不一致历史，必须停止并人工对账，不得猜 revision。事务原子创建 immutable bootstrap publication + 18 items，按固定规则计算 checksum，将尚不存在的官网持久 `publisherEpoch` 初始化为 1（已存在则验证并沿用，bootstrap 本身不递增 writer epoch），保存 actor/reason/command 审计，并建立同版 public projection。失败必须完整回滚。

相同 `commandId` 与相同确认 digest 重放返回原结果；相同 command 绑定不同输入必须冲突。成功后 active-state 返回 `publicationReady=true` 及真实 current revision/checksum。后续正式 revision 仍只由订单系统分配，并必须严格大于该 bootstrap base；官网不得继续分配正式 revision。

若迁移现场已经存在公开 price items 但没有 publication，仍不能由迁移脚本静默包裹。管理员必须先人工比对实际公开 API 的 exact 18 与命令一致性读取结果，确认 digest 后才执行 bootstrap。任何生产 bootstrap 都需要大王单独授权。

### 5.2 官网内部 shadow 观察窗控制

`shadowEpoch` 是官网拥有的观察窗 fencing token。创建或轮换只能通过 Codex 实现的官网受保护内部 control command；它不是跨仓 HMAC API，Claude 不实现或调用。每次要求当前 active operator 同时具备 `ADMIN` role 和显式 `PRICE_SOURCE_CONTROL` capability，并提交唯一 `commandId`、非空 reason 和明确确认。

命令必须幂等且原子：相同 command 和相同绑定返回原结果，不同绑定冲突；成功时生成新 `currentShadowEpoch`，把 `lastAcceptedSourceVersion` 重置为 `0`（表示本观察窗尚未接收候选），保存 actor/reason/command 审计，并从该时点重新开始连续 14 天观察。active-state 及所有携带 current state 的 reconciliation error 都返回 `currentShadowEpoch + lastAcceptedSourceVersion`。订单 producer 只能读取这些值并发送对应候选，不能自造 epoch 或沿用轮换前 version。

启动或轮换生产 shadowEpoch 属于 C4b，必须取得大王单独授权；C4a 隔离本地 E2E 可用 fixture／fake internal control，但不得暴露生产入口。

## 6. 公开项目和价格规则

- 固定 18 项详见 `catalog-items.json`，每个 `publicItemId + slug` 必须恰好出现一次。准确值包括 `va-wire` 和 `stainless-steel`。
- `publicItemId` 是已经冻结的 UUIDv5；生成规则见 `canonicalization.md`。wire v1 只传 slug，wire v2 同时传 ID 和 slug 并校验固定配对。
- 该文件记录的是跨系统公开项目身份与兼容字段，不是生产数据库实时价格证明；真实切换前必须对照公开 API 的 active revision/checksum。
- 公开价格是税込整数日元。负数、小数和异常零价不得静默舍入、钳零或发布。
- `quote`：`priceLow = null` 且 `priceHigh = null`。
- `reference`／`highest`：两个价格都必须是相同的正整数。
- `range`：两个价格都是正整数且 `priceLow <= priceHigh`。
- `taxIncluded` 永远为 `true`。
- 正式 publication 的 18 项 `effectiveDate` 必须全部等于 `effectiveAt` 转换到 `Asia/Tokyo` 后的业务日期；每项 `validUntil` 不得早于该日。日期按日本业务日处理，不得先截 UTC 日期造成少一天。
- Shadow candidate 的 18 项 `effectiveDate` 必须全部等于 `generatedAt` 的 JST 业务日期，且 `validUntil` 在该业务日尚未过期。未来生效、生成时已过期或 JST 边界错日的候选必须拒绝，不能计入 shadow readiness／连续 14 天。
- Public snapshot 的 `observedAt` 不得早于 publication 生效日。每项仅在 `effectiveDate <= observed JST date <= validUntil` 时为 `active`，只在 observed JST date 晚于 `validUntil` 时为 `expired`；任何尚未生效项使整个 snapshot 非法，不能提前公开。
- 当前订单数据库实际可能多于 60 项。C0 必须先人工确认“现有全部商品 → 受控 60”，额外商品可保留，但不得自动进入公开发布。受控 60 中只有显式成员子集映射到 18 项，禁止按名称自动猜测。
- 若人工 mapping 尚未确认，记录为 `MAPPING_REVIEW`：它阻止真实草稿／发布就绪、shadow 和切源，但不阻止与 mapping 内容无关的稳定 ID、迁移、权限、Outbox、回执、Excel grant 和 reset 基础设施实现。
- 若 C0 无法读取现场 `.xlsm`，或尚未完成备份副本改造、真实按钮验收和现场替换，记录 `WORKBOOK_INTEGRATION_PENDING`。它不阻止订单侧 Excel API、grant、parser、模拟 adapter 或其他独立基础设施完成，但阻止声称 Excel 救场 ready。
- Excel emergency 为 ON 时，受控 60 的正常 Web 调价写 API 必须服务端返回 423；读取和公开 preview／confirm 保持可用。首次 Excel import 必须在同一事务锁模式行与相关价格版本，重验 grant `baseVersion` 并执行 CAS，冲突整批拒绝。
- Excel import payload 必须是受控模板的 exact 60：每个受控商品按稳定 ID／canonical code 恰好一次，并携带被编辑版本和 raw cell。服务端整批验证整数价格语义后，通过与正常 Web 调价相同的领域服务，在一个事务中更新 60 当前价、写入逐项不可变价格历史／import batch 审计、递增全局价格版本，并以该版本生成／刷新完整 18 草稿；任一失败全回滚、grant 保持未消费。Excel 不得直接写 18 草稿或形成另一套主数据。
- 关闭 emergency mode 前必须核对最后成功 import batch（若存在）、当前 60 全局价格版本和 18 草稿 source version/checksum 一致；无导入时记录明确关闭审计。现场工作簿不是 exact 60 或不能可靠映射稳定身份／版本时，必须保持 `WORKBOOK_INTEGRATION_PENDING`。
- Shadow consumer 必须从同一 active publication 和 candidate 自行计算完整逐字段差异及 `differenceDigest`。运营只能追加并绑定该 digest 的解释，不能修改差异、覆盖计数或直接清零；任何新 candidate／digest 都使旧解释失效并要求重新解释。

## 6.1 Rollback 边界

- 管理员只能从订单系统 durable 历史中选择官网已实际 activated、且订单保存匹配成功 receipt 的旧 publication；`rollbackOfRevision` 必须存在并严格小于将分配的新 revision。
- 新 rollback publication 对目标 18 项的固定身份、`displayMode`、`priceLow`、`priceHigh`、`unit` 和 `taxIncluded` 必须逐项完全一致，不允许顺便改单价。新 event/candidate/base/epoch/revision、published/effective times、为满足新 JST 生效日而重新生成的 `effectiveDate`／合法 `validUntil`、checksum 等元数据按新 publication 计算。
- Rollback 仍经过完整 preview、reason、同人 confirm、global single-flight、revision reservation、Outbox 和 receipt；不能直接复制数据库行后激活。
- 官网 consumer 必须独立查询本地已 applied publication 历史，验证 target revision 存在、曾成功激活、严格小于新 revision，且 18 项价格核心与新请求完全一致。target 不存在、未成功、自指／未来，或任一核心字段不同，整批拒绝并对账。
- 管理员确认和 Excel 紧急导入的完整状态机见 `admin-and-excel-workflows.md`；契约 vendor、锁文件和离线 CI 规则见 `contract-distribution.md`。

## 7. 安全与禁止字段

签名和 checksum 的精确算法见 `canonicalization.md`。测试 secret 只可使用金样中明确标注的非生产值。

公开 payload、回执、日志、测试 fixture 和交接报告均不得包含：

- 内部 60 项细价、ダスト率、扣率、回收率、加工费或利润。
- Excel 备注、客户、传票、财务或操作者个人资料。
- 密码、Bearer token、HMAC 生产 secret、Cookie、数据库连接或验证码。

## 8. 过渡兼容与明确替代

本方案明确替代以下历史口径：

- Excel 通过官网 `/integrations/excel/public-prices` 直接发布或部分更新公开价。
- 官网后台逐项价格 API/UI 直接修改公开价。
- 官网后台自行分配正式回滚 revision。
- 影子快照消耗正式 revision。
- 通过商品名称模糊匹配自动建立 60→18 映射。
- 将 D1 描述为当前 active price store；当前官网价格接收事实以 AWS Fastify/PostgreSQL 实现为准。

这些旧能力在本契约阶段尚未被代码删除；因此“契约完成”不等于“绕过路径已封堵”。

## 9. 当前已知实施缺口

- 官网现有接收器只支持 wire v1，尚不理解 `baseRevision`、`publisherEpoch`、`origin`、`candidateId` 和更明确的回执。
- wire v1 解析目前不是 strict，且没有完整执行目标价格语义；不得作为新 producer 的生产降级路径。
- v1 checksum 包含 `featured`，现有活动激活和官网回滚却没有真正更新它，存在回执成功但字段未落库的风险。
- v1 回执会把历史 event revision 误表述为当前 active revision，缓存刷新失败也没有文档声称的可靠重试闭环。
- 旧 Excel 公开价格入口不检查活动主源，可能绕过完整 publication。
- 官网后台逐项价格 API/UI 仍可绕过完整 publication、revision 和 checksum。
- 官网现有回滚自行生成 revision，会与订单系统唯一 revision 分配者冲突。
- 公开 GET 尚未保证 exact 18 项与 revision/checksum 来自同一冻结 publication；Next 还可能丢弃 version 或静默回退源码价格。
- 现有 shadow readiness 没有证明连续 14 天、最后心跳新鲜和逐项差异已解释。
- 现有测试使用过错误 slug，没有锁定真实固定 18 项。
- 源码日期 helper 存在 JST 转 UTC 后少一天的风险。
- 订单系统当前没有公开 18 项领域、Outbox、签名、官网回执或受控 Excel 应急入口。

上述缺口均在 `acceptance-and-cutover.md` 中作为上线阻断项，不得用本契约文件掩盖。

## 10. 本阶段交付

- `contract.schema.json`：当前 wire v1 的兼容机器约束。
- `contract-v2.schema.json`：目标正式 publication 机器约束。
- `shadow-candidate-v2.schema.json`：不消耗正式 revision 的影子候选约束。
- `receipt-v2.schema.json`：持久、可重放的目标回执约束。
- `catalog-items.json`：固定 18 项公开身份及 v1 兼容字段。
- `canonicalization.md`：checksum、HMAC 和回执语义。
- `fixtures/catalog-publication-v1.json`：可执行正向金样。
- `fixtures/catalog-publication-v1.vector.json`：固定哈希、签名和头字段。
- `fixtures/catalog-publication-v2.json` 与 vector：consumer-first 升级后的目标跨语言金样。
- `CLAUDE_ORDER_SYSTEM_TASK.md`：大王一次复制给 Claude 的启动任务。
- `CLAUDE_HANDOFF_TEMPLATE.md`：C0–C3 交接格式。
- `acceptance-and-cutover.md`：验收、影子和切换门禁。
- `reviews/README.md`：Codex 向 Claude 留下返工意见的固定位置。
- `DECISIONS.md`：已确认业务决定、待确认技术锁定项及其 supersede／生效关系。
- `admin-and-excel-workflows.md`：服务端两步确认、JWT、Excel 模式、grant、并发和救场边界。
- `contract-distribution.md`：订单仓 vendor bundle、`CONTRACT_LOCK` 和离线 CI 校验。
- `bundle-manifest.json`：不可变核心契约的 include-list 和逐文件 hash；自身不列入 `files`。

本阶段不修改订单系统或官网运行逻辑，不部署，不发布真实价格。
