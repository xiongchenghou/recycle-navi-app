# Checksum、HMAC 与持久回执规范

## 1. 适用版本

新订单系统 producer 唯一允许发送的出站版本是 wire v2。wire v1 文件只证明既有官网接收器的历史兼容字节，不是新 producer 的实现目标。

v2 的三个请求都使用相同签名协议：

- `POST /api/site/v2/integrations/internal/catalog-publications`
- `POST /api/site/v2/integrations/internal/catalog-candidates`
- `POST /api/site/v2/integrations/internal/catalog-state`

## 2. V2 canonical JSON 与 checksum

publication 与 shadow candidate 的 `checksum` 按以下算法计算：

1. 深复制完整对象，删除顶层 `checksum`。
2. 将顶层 `items` 的副本按 ASCII `publicItemId` 升序排列。收到的 wire 自身仍必须符合共享 schema 规定的固定 18 项顺序；排序只属于 checksum 算法，不能让乱序载荷通过 schema。
3. 所有对象键按 Unicode UTF-16 code unit 升序排列。本契约键均为 ASCII，因此等同字节字典序。
4. 除第 2 步的 `items` 外，其他数组保持原顺序。
5. 字符串使用 RFC 8259 JSON escaping，不转义普通非 ASCII 字符。
6. 只允许 schema 范围内的整数，使用无前导零十进制；拒绝浮点数、`NaN`、Infinity、`-0` 和超过 `9007199254740991` 的整数。
7. `true`、`false`、`null` 使用对应 JSON 字面量。
8. 对无空格、无换行的 canonical UTF-8 JSON 计算 SHA-256，并加 `sha256:` 前缀。

checksum 覆盖 event、candidate、来源、epoch、revision/base、origin、mapping、时间及完整 18 项。修改 `eventId`、`candidateId` 或任一业务值都必须产生新 checksum；已批准 publication 不得修改后重新使用原 event。

影子回执的 `differenceDigest` 不删除字段，也不重排数组，直接对按固定“公开项目顺序，再按 field 枚举顺序”排列的 `differences` 数组做同一 canonical JSON 序列化和 SHA-256。官网必须在同一次一致性读取中取得 active snapshot 与 candidate，自行逐项逐字段重算完整 `expectedDifferences`；回执数组必须与该结果一一对应，不能相信 producer 提供的差异、计数或值。

## 3. HMAC-SHA256

每个 v2 请求包含：

```http
Content-Type: application/json
X-Jinwa-Event-Id: <与 body.eventId 完全相同>
X-Jinwa-Timestamp: <Unix 秒整数>
X-Jinwa-Key-Id: <环境配置 key ID>
X-Jinwa-Signature: v1=<64 位小写 hex>
```

HMAC preimage 是以下四段用单个 LF 连接，末尾不另加 LF：

```text
eventId
timestamp
keyId
rawRequestBodyUtf8
```

```text
signature = "v1=" + lowercase_hex(HMAC-SHA256(secret, preimage_utf8))
```

验证要求：

- header event ID 与正文完全相同。
- timestamp 为 Unix 秒整数，与官网时钟绝对偏差不超过 60 秒。
- key ID 与当前环境配置完全相同。
- 签名必须为 `v1=` 加 64 位小写 hex，并使用定时安全比较。
- HMAC 必须基于收到的原始 bytes；JSON 重排、空格或末尾换行变化都必须重新签名。
- 生产 secret 只存在 Secret Manager／环境变量，不能进入正文、数据库业务记录、Git、Excel、日志或交接文件。

## 4. Outbox 原始 bytes

订单系统在批准事务中冻结 compact UTF-8 body，并把原始 bytes、body SHA-256、event ID、checksum 和 revision 与 Outbox 同事务持久化。重试必须复用完全相同的 body bytes；仅允许刷新 timestamp 并针对相同 body 重新计算 HMAC。不得重新序列化数据库对象冒充重试。

查询请求也按 fixture 的原始 bytes 签名，但不需要业务 checksum。publication 和 shadow candidate 必须同时通过 schema、checksum 和语义校验。

publication 与 shadow candidate 在 HMAC 及 header/body event ID 通过后，先用 `eventId` 查询 durable event index。索引保存首次收到的 `rawBodySha256` 和稳定 receipt，并与首次业务提交在同一事务落库：同 event、同 raw hash 直接返回原 receipt 并标记 replay，不再重新执行 schema/checksum、base CAS 或 sourceVersion 检查；同 event、不同 raw hash 返回 `event_replay_conflict`。鉴权前绝不能查询或泄露 event 是否存在。active-state query 是 live 查询例外；其 event ID 只作关联追踪，不进入幂等 event index，同 event 可重复查询并返回最新状态。

## 5. 生效时点

`effectiveAt` 是“不得早于此刻激活”的门禁，不是展示标签。producer 的 `available_at` 到达后才允许发送；`publishedAt`、`effectiveAt` 和首次 HMAC timestamp 可以相同。consumer 必须拒绝晚于已验证请求 timestamp 的 `effectiveAt`，不得先提交再等待。shadow 的 `generatedAt` 同样不得晚于请求 timestamp。

正式 publication 的 18 项 `effectiveDate` 必须全部等于 `effectiveAt` 的 `Asia/Tokyo` 业务日期，并且 `validUntil` 不得早于该日。shadow 的 18 项 `effectiveDate` 同样必须全部等于 `generatedAt` 的日本业务日期，且该日不得晚于 `validUntil`。公开 snapshot 的 `observedAt` 日本日期不得早于 item effectiveDate；只允许已生效的 `active|expired`，不引入 scheduled 状态。

Rollback checksum 仍覆盖整份新 publication，但 target equality 只投影比较固定 `publicItemId/slug` 与 `displayMode/priceLow/priceHigh/unit/taxIncluded`。历史 target 日期不参与相等比较；新 rollback 的 effectiveDate/validUntil 必须按新 effectiveAt 的日本业务日独立合法化。Wire v2 不包含 `active` 字段。

## 6. 持久 receipt 与公开投影

正式 publication 的数据库激活、不可变 success receipt 记录和 durable public-projection job 必须同一事务提交。无法建立 projection job 时整笔回滚并返回 `projection_enqueue_failed`，不能返回 committed。

首次 receipt 中以下字段永久稳定：`receiptId`、`eventId`、`candidateId`、`publisherEpoch`、`receivedRevision`、`appliedRevision`、`appliedChecksum`、`dataCommitStatus`、`publicProjection.jobId`、`firstReceivedAt`。相同 event/body 重放返回这些原值；允许更新 `respondedAt`、`currentActiveRevision/currentActiveChecksum` 和 projection 状态，并把 `activation` 改为 `idempotent_replay`。

影子 receipt 对相同 event/body 重放时，除 `respondedAt` 和 `idempotentReplay` 外全部字段保持首次值；尤其 `receiptId`、`firstReceivedAt`、当时的 active revision/checksum、shadow epoch/version、完整 differences/counts/digest 不得重新比较或改写。

订单系统核对 event、revision、checksum 和 committed 后进入 `RECEIPT_ACCEPTED`。只有 `publicProjection.status=ready` 后才进入 `DELIVERED`；`pending|retrying` 保持等待，`dead_letter` 告警并进入人工恢复。重放同一原始 publication 是取得最新 projection 状态的安全方式。

订单系统必须在每次发送前持久记录与冻结 request 绑定的 delivery attempt。若首次 HTTP 响应丢失，本地尚无 prior receipt，第二次同 bytes 可能收到 `idempotentReplay=true`；只要存在 prior attempt 且 receipt 与冻结 event/candidate/epoch/revision/checksum 完全匹配，就把它作为本地首份 receipt 接受并进入 `RECEIPT_ACCEPTED`。从未发送该冻结请求却收到 replay receipt 必须拒绝。shadow receipt 使用相同规则。

## 7. Wire v1 兼容证据

v1 checksum 仍使用现有 Node 行为：删除 checksum、按 `slug.localeCompare()` 排序 items、递归按 `localeCompare()` 排对象键，再做 compact JSON SHA-256。v1 fixture 仅用于证明当前接收器可解析和验签。

已知现有 v1 接收器不是严格实现：未知字段会被 Zod 静默剥离，`featured` 进入 checksum 却未在 active UPDATE 中落库，历史重放 receipt 不稳定，缓存失败也没有该路由的 durable retry job。因此 v1 成功不能作为新 producer 切源或字段完整落库的证据。

## 8. 固定金样

所有 signed request fixture 文件末尾包含单个 LF，属于 raw body。对应 vector 固定 raw byte 数、body SHA-256、业务 checksum（如适用）、公开测试 timestamp、key ID、明确标注的非生产测试 secret 和 HMAC。Java 与 Node 必须读取相同 vendor bytes；禁止 trim、pretty-print 或维护“看起来相同”的副本。
