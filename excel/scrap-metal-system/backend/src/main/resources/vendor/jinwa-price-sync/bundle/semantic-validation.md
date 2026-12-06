# Wire v2 语义校验与错误码

JSON Schema 负责形状、固定身份顺序、整数边界和真实日期格式；以下跨字段、当前状态和哈希规则必须由 producer 与 consumer 的语义 validator 执行。`tests/price-sync-contract.test.mjs` 是 Node 可执行参考。

publication 与 shadow 的共同前置顺序是：先验证 HMAC 与 header/body event ID，失败时不得查询或泄露 event 状态；通过后计算 rawBodySha256 并查询 durable event index。同 event+同 hash 直接返回首次 stable receipt 并标 replay，不再进入下面的新 event 规则；同 event+不同 hash 返回 `event_replay_conflict`。只有 event index 未命中才执行 schema、checksum、业务语义和 CAS。active-state query 不使用该索引，同 eventId 可以返回新的 live state。

## 1. Publication

| 规则 | 错误码 |
|---|---|
| header event ID 必须等于 body event ID | `catalog_event_id_mismatch` |
| checksum 必须等于 v2 canonical checksum | `catalog_checksum_mismatch` |
| sourceMode 必须为 `web_order_active` | `source_mode_not_active` |
| publicationReady 必须为 true | `catalog_bootstrap_required` |
| publisherEpoch 必须等于当前 epoch | `publisher_epoch_mismatch` |
| baseRevision 必须等于当前 active revision | `base_revision_mismatch` |
| baseChecksum 必须等于当前 active checksum | `base_checksum_mismatch` |
| revision 必须严格大于 baseRevision，跳号允许 | `revision_not_greater_than_base` |
| `effectiveAt` 不得晚于已验证 HMAC timestamp | `catalog_future_effective_at` |
| `publishedAt` 不得晚于已验证 HMAC timestamp | `catalog_date_invalid` |
| `reference|highest` 的两个价格必须相等正整数 | `catalog_price_rule_invalid` |
| `range` 必须为正整数且 low <= high | `catalog_price_rule_invalid` |
| `quote` 两价必须 null，其他模式两价必须有值 | `catalog_price_rule_invalid` |
| validUntil 不得早于 effectiveDate | `catalog_date_invalid` |
| 18 项 effectiveDate 必须全部等于 effectiveAt 的 Asia/Tokyo 业务日期，validUntil 不得早于该日 | `catalog_date_invalid` |
| rollback target 必须是较早且曾 activated 的官网历史；18 项仅比较 `publicItemId,slug,displayMode,priceLow,priceHigh,unit,taxIncluded`，必须与目标 frozen snapshot 完全相等 | `rollback_target_invalid` |

固定 18 个 ID/slug、顺序、未知字段、日期真实性、rollback 条件和数值上限由 schema 拒绝，统一转为最具体的 422 code；exact-18 数量错误只能使用 `catalog_incomplete`。

Rollback 跨日时不得复制目标历史日期：`effectiveDate/validUntil` 不属于 rollback price core，必须按新 publication 的 effectiveAt 日本业务日重新生成并独立通过本节日期规则。Wire v2 不包含 `active`；是否 active 由固定 18 项成员身份和公开 snapshot 状态表达，因此 rollback core 不比较或接收 `active` 字段。

## 2. Shadow

- checksum、价格和日期规则与正式 publication 相同。
- `generatedAt` 不得晚于已验证 HMAC timestamp。
- 请求出现 `revision`、`baseRevision`、`baseChecksum`、`publisherEpoch`、`origin` 或 rollback 字段时 schema 拒绝。
- sourceMode 只允许 `web_order_shadow|web_order_active`。
- shadowEpoch 必须等于官网 `currentShadowEpoch`；新 event 的 sourceVersion 必须大于 `lastAcceptedSourceVersion`（首次开窗为 0）。观察 epoch 只能由官网鉴权 internal control command 创建或轮换，轮换立即重启 14 天；旧 epoch 的迟到请求返回 `shadow_epoch_stale` 并携带 current state。
- 18 项 effectiveDate 必须全部等于 generatedAt 的 Asia/Tokyo 业务日期，且该日不得晚于 validUntil；未来或已过期候选拒绝。

consumer 必须在同一次一致性读取中从 active snapshot 与 candidate 自行按固定 18 项、固定字段顺序重算 `expectedDifferences`。shadow receipt 的 differences 去除 explanationStatus 后必须与 expected 语义完全相等：不允许缺项、多项、重复项、错误 active/candidate value 或伪造空差异；每个 `publicItemId + slug` 必须为固定配对。explanationStatus 只能来自官网同一一致性读取中的受控解释记录，不能信任 producer。之后再要求 `differenceCount === differences.length`、`unexplainedCount` 等于 unexplained 数量、`differenceDigest` 等于 canonical differences digest；不允许出现 `appliedRevision`。回执的 `currentShadowEpoch/lastAcceptedSourceVersion` 必须确认本次 accepted 进度。幂等重放只更新 `respondedAt` 与 `idempotentReplay`，其余字段均保持首次 receipt 值。

## 3. State 与 receipt

- active-state response 的 `publicationReady` 与 current revision/checksum 非空严格等价。
- `shadowAccepted` 当且仅当 sourceMode 为 `web_order_shadow|web_order_active`；为 true 时 currentShadowEpoch 必须为 UUID 且 lastAcceptedSourceVersion 为 0 以上 safe integer，否则二者都必须 null。error currentState 使用同一配对。
- publication success receipt 的 `receivedRevision === appliedRevision`，`appliedChecksum` 等于请求 checksum，current active revision 不得小于 applied revision。
- 官网首次处理只能生成 `activation=activated/idempotentReplay=false`；durable event replay 返回 `idempotent_replay/true`。订单本地没有 prior receipt 不等于官网首次：只要已经持久记录同一冻结 request 的 prior delivery attempt，首次收到 replay receipt 也可接受；从未发送却收到 replay 必须拒绝。shadow 同理。
- 重放不得改变稳定字段或 projection jobId；允许 projection status 前进及 live current state 更新。
- `firstReceivedAt <= respondedAt`。

bootstrap 只能由官网受权限、审计、幂等保护的 admin/migration internal command 原子创建 frozen 18 项基线；它不是 cross-wire schema，不允许 baseRevision=0/null checksum，也不得绕过 publisherEpoch 从初值 1 切入 active 时必须递增的规则。

## 4. Error

每个 error 的 HTTP、retryable 和 reconciliationRequired 必须精确匹配 `integration-api.md` 矩阵。全部 422 都是 producer/contract breach：隔离失败版本、暂停自动链并进入 `RECONCILIATION_REQUIRED`；只有完成对账且管理员显式确认后才可创建纠正的新 event/revision。`reconciliationRequired=true` 时 `currentState` 必须非 null，作为对账基线证据；其 publicationReady/null 配对与 active-state response 相同。

## 5. Public snapshot

- epoch、revision、checksum、effectiveAt 和 18 项核心价格字段必须来自同一个 committed publication。
- observedAt 的日本日期不得早于任一 effectiveDate；`priceState=active` 当且仅当 effectiveDate <= observedDate <= validUntil，`expired` 当且仅当 observedDate 晚于 validUntil；不允许 scheduled。`quote` 仍可为 active，不能把 quote 当过期。
- public response 可以派生 priceState，但不能改写冻结价格后继续宣称同 checksum。
- 客户页面必须验证并消费 snapshot version；API 故障不能静默回退到源码价格。
