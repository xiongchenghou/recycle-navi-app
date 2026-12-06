# Wire v2 集成 API 精确规范

## 1. 端点

| 端点 | 请求 schema | 200 响应 schema | 可用模式 |
|---|---|---|---|
| `POST /api/site/v2/integrations/internal/catalog-state` | `active-state-query-v2.schema.json` | `active-state-response-v2.schema.json` | 全部模式 |
| `POST /api/site/v2/integrations/internal/catalog-candidates` | `shadow-candidate-v2.schema.json` | `shadow-receipt-v2.schema.json` | `web_order_shadow`、`web_order_active` |
| `POST /api/site/v2/integrations/internal/catalog-publications` | `contract-v2.schema.json` | `receipt-v2.schema.json` | 仅 `web_order_active` 且 `publicationReady=true` |

所有请求按 `canonicalization.md` 使用相同四段 HMAC。所有非 200 响应使用 `error-v2.schema.json`，不得返回另一个临时形状。

## 2. Active state 与 epoch

- 官网持久 `publisherEpoch` 初值为 1。
- 从非正式 writer 状态切到 `web_order_active` 时，必须在同一控制事务中先递增 epoch，再启用 writer；因此首次 active writer 使用 epoch 2，而不是初值 1。
- 显式撤销正式 writer 时，同一事务递增 epoch 并退出 `web_order_active`；旧 epoch 的迟到 publication 随后固定返回 `publisher_epoch_mismatch`。
- Excel 候选导入、Excel 紧急模式开关及 `legacy_excel_transition` 内部操作都不得改变 epoch。
- `publicationReady=true` 当且仅当 current revision/checksum 都非 null；否则两者都必须为 null。
- shadow 只在 `web_order_shadow|web_order_active` 接收，因此 `shadowAccepted` 当且仅当 sourceMode 为这两种值。`shadowAccepted=true` 时 `currentShadowEpoch` 必须为官网当前观察窗 UUID、`lastAcceptedSourceVersion` 必须为 0 以上 safe integer；否则二者必须同时为 null。首次开窗的 accepted version 为 0。
- 正式 publication 只在 `web_order_active` 接收。即使模式正确，bootstrap 未准备也返回 409 `catalog_bootstrap_required`。

bootstrap 是独立、受审计、具备专用权限的官网 admin/migration internal command：它以同一事务写入完整 18 项 frozen snapshot、active revision/checksum、审计和幂等 command result。它不是 cross-wire endpoint，不接受订单 producer 请求，不允许 `baseRevision=0` 或 null checksum 来隐式创建 bootstrap，也不得修改或绕过 publisherEpoch 激活规则。

`currentShadowEpoch` 只由官网专用 internal control command 创建或轮换。命令必须鉴权、授权、审计、幂等并原子写入新 UUID 与 `lastAcceptedSourceVersion=0`；每次轮换立即重启连续 14 天观察窗。订单 producer 只能查询和携带该值，不能自行开窗或推进官网 accepted version。

## 3. Publication 接收顺序

consumer 按以下顺序 fail closed：

1. 保留 raw bytes，验证 HMAC 与 header/body event ID；鉴权失败不得查询或泄露 event index。
2. 计算 rawBodySha256，并查询 durable event index。已有同 event+同 hash 时立即返回首次稳定 receipt 并标记 replay，不再执行 base/epoch CAS；已有同 event+不同 hash 返回 409 `event_replay_conflict`。
3. 只有新 event 才离线验证 `contract-v2.schema.json`、共享 exact-18 schema、checksum 和 `semantic-validation.md`。
4. 锁定 active state，重新核对 sourceMode、publisherEpoch、baseRevision 和 baseChecksum。
5. 要求 `revision > baseRevision`；revision 可以跳号，不能要求 `base+1`。
6. 在一个事务中保存不可变 publication、激活 18 项、保存 stable receipt、建立 durable projection job，并写入 eventId→rawBodySha256/receipt 索引。
7. 提交后返回 receipt。projection 异步完成；订单系统按 receipt 状态推进。

订单 producer 必须 single-flight 正式发布：上一冻结 publication 尚未得到可验证终态前不得并发发送下一版。consumer 不信任该约束，仍以 publisherEpoch + baseRevision + baseChecksum CAS 拒绝并发。响应丢失时必须重放原 bytes，不能创建新 revision 猜测结果；本地尚无 prior receipt 时收到 replay receipt，只要已持久存在该冻结 request 的 prior delivery attempt 且关联字段完全匹配，也必须作为首份本地 receipt 接受。active-state query 是 live 查询例外：query eventId 只作 correlation，不写 event index，可用同 event 重查最新状态。

`origin=rollback` 时，consumer 必须从官网 durable applied-publication history 独立确认 `rollbackOfRevision` 为正整数、严格小于新 revision、目标存在且曾成功 activated。逐项只比较 `publicItemId`、`slug`、`displayMode`、`priceLow`、`priceHigh`、`unit`、`taxIncluded`，必须与目标 frozen snapshot 完全相等；wire v2 不含也不比较 `active`。历史目标的 `effectiveDate/validUntil` 不复制、不参与 target equality；新 rollback 的日期必须按新 effectiveAt 日本业务日重新生成并独立满足正式 publication 日期规则。找不到、未激活、自指/未来目标或任一身份/价格核心字段不同均返回 422 `rollback_target_invalid`；不能相信订单侧声称的目标。非 rollback origin 必须为 null。

## 4. Shadow 序列

- `shadowEpoch` 是一次 14 天观察窗的 UUID；改变它立即重置连续观察计时。
- `sourceVersion` 来自订单系统 durable KEEP sequence，跨进程、部署和 9 月 reset 持久保存；每个新候选严格递增，允许跳号，不占用 formal revision。
- candidate 永不激活公开价格，也不能包含 revision/base/origin/rollback 字段。
- 新 event 必须匹配官网 currentShadowEpoch 且 `sourceVersion > lastAcceptedSourceVersion`；首次开窗从 0 开始。首次接收与 receipt/event index 同事务把 last accepted 推进到 candidate version。
- 官网在同一次一致性读取中读取 active snapshot、candidate 与官网受控解释记录，按固定 18 项顺序、再按 `displayMode,priceLow,priceHigh,unit,taxIncluded,effectiveDate,validUntil` 顺序自行重算完整 `expectedDifferences`。receipt differences 必须与其语义完全相等；缺项、多项、错误 active/candidate 值或伪造空数组均非法，explanationStatus 也不得信任 producer。随后才计算 count、unexplained count 和 digest；直接把计数改为 0 不是解释。
- shadow 与 publication 共用“鉴权/header → durable event index → 新 event 才做 schema/checksum/epoch/sourceVersion CAS”的顺序。相同 event/raw hash 即使 last accepted 已推进也返回原 receipt，不得先报 stale；不同 raw hash 返回冲突。重放仅改变 `respondedAt` 和 `idempotentReplay`。本地首份响应也可为 replay，但必须存在绑定同一冻结 candidate 的 prior delivery attempt；从未发送则拒绝。
- shadow 18 项 `effectiveDate` 必须全部等于 generatedAt 的日本业务日期，且该日不得晚于 validUntil；未来候选或到达时已过期候选不能计入 readiness。

## 5. 错误矩阵

`currentState` 对需要对账的错误必须非 null；身份验证、JSON/schema 和暂时故障可为 null。`catalog_incomplete` 只允许 HTTP 422。

| HTTP | errorCode | retryable | reconciliationRequired |
|---:|---|:---:|:---:|
| 400 | `invalid_json` | false | false |
| 401 | `invalid_catalog_signature` | false | false |
| 403 | `forbidden` | false | false |
| 409 | `event_replay_conflict` | false | true |
| 409 | `source_mode_not_active` | false | true |
| 409 | `publisher_epoch_mismatch` | false | true |
| 409 | `catalog_bootstrap_required` | false | true |
| 409 | `base_revision_mismatch` | false | true |
| 409 | `base_checksum_mismatch` | false | true |
| 409 | `shadow_epoch_stale` | false | true |
| 409 | `source_version_stale` | false | true |
| 422 | `unsupported_wire_version` | false | true |
| 422 | `catalog_invalid_payload` | false | true |
| 422 | `catalog_incomplete` | false | true |
| 422 | `catalog_item_identity_mismatch` | false | true |
| 422 | `catalog_price_rule_invalid` | false | true |
| 422 | `catalog_date_invalid` | false | true |
| 422 | `catalog_future_effective_at` | false | true |
| 422 | `catalog_event_id_mismatch` | false | true |
| 422 | `catalog_checksum_mismatch` | false | true |
| 422 | `revision_not_greater_than_base` | false | true |
| 422 | `rollback_target_invalid` | false | true |
| 429 | `rate_limited` | true | false |
| 503 | `catalog_integration_not_configured` | true | false |
| 503 | `catalog_publication_failed` | true | false |
| 503 | `projection_enqueue_failed` | true | false |

producer 对 409 停止自动推进并查询 active state；对 422 隔离失败版本、进入 `RECONCILIATION_REQUIRED` 并暂停自动链，只有完成对账且管理员显式确认后才可创建纠正的新 event/revision（允许跳号，禁止自动向后掩盖）；对 429/503/网络超时重试相同 raw body；对 401/403 停止快速重试并告警。

## 6. 公开快照

公开 API 的成功正文必须符合 `public-price-snapshot-v2.schema.json`：exact 18、同一 committed publication 的 epoch/revision/checksum/effectiveAt，以及每项 `priceState`。`observedAt` 的日本日期不得早于任一 item effectiveDate；`active` 当且仅当 `effectiveDate <= observedDate <= validUntil`，`expired` 当且仅当 observedDate 晚于 validUntil，未生效 snapshot 整体非法且不增加 scheduled 状态。页面必须消费并保留 version，不得只取非空 items。`expired` 项保留冻结价格用于对账，但客户界面必须显示“要相談”，不得展示数字。
