# 跨仓契约分发与锁定

状态：`FROZEN`，属于 `jinwa-price-sync-v2.0.0`，已经成为订单系统实施要求。

## 1. 目标

官网仓库固定 commit 下的 `docs/integrations/price-sync/` 是跨仓权威来源，但订单仓的 clean checkout、CI 和运行环境不能依赖当前电脑上的官网绝对路径。订单仓必须 vendor 该 commit 的 `bundle-manifest.json` 本身，以及 manifest include-list 明确列出的不可变核心文件，并通过 `CONTRACT_LOCK` 离线验证；不能复制几个 fixture 后各自维护，也不能把整个目录中会持续变化的 review／交接材料误锁入运行契约。

本规则只定义分发和验证，不授权提交、推送、联网下载、部署或生产外发。

## 2. 固定前提

只有同时满足以下条件，才能制作订单仓 vendor bundle：

- `bundle-manifest.json` 及其 include-list 列出的全部文件已经提交，来源与固定 commit 的字节一致。未列入的 review／交接文件即使后续变化，也不改变已冻结 bundle。
- 大王已经确认契约版本。
- 官网仓库 URL 和完整 40 位 commit SHA 已记录。
- 该 commit 可以离线读取 manifest 及全部列入文件，不使用分支名或 `latest` 代替 commit。
- schema、fixture、vector、叙述和测试所需文件已经通过契约阶段门禁。

任何占位 SHA、manifest／列入核心文件 dirty 或部分复制都必须停在 C0。仅排除项存在后续 review 变更不要求 re-vendor。

## 3. 订单仓布局

订单仓使用稳定、仓库相对路径，例如：

```text
vendor/jinwa-price-sync/
  CONTRACT_LOCK.json
  bundle/
    bundle-manifest.json
    README.md
    DECISIONS.md
    canonicalization.md
    contract-v2.schema.json
    ...manifest include-list 中的其余文件...
```

`bundle/` 的允许集合必须恰好等于 `bundle-manifest.json` 加上其 `files` include-list：不得少文件、多文件、跟随目录 glob 临时增减或只挑 producer 看起来会用到的文件。文件模式变化不进入跨系统 hash，文件内容、相对路径、UTF-8 字节和 fixture 末尾 LF 进入验证。

include-list 的不可变核心至少覆盖：

- `README.md`、`DECISIONS.md`；
- canonicalization、semantic validation、integration API 等协议 spec；
- catalog 清单；
- wire、active-state、receipt、shadow、error、public projection 等机器 schema；
- 正向请求、回执及错误响应 fixture，以及 checksum／HMAC vector；非法请求负例由机器 schema、semantic spec 和双方测试按同一规则生成，不宣称存在独立负向 fixture 文件；
- `acceptance-and-cutover.md`、`admin-and-excel-workflows.md`、`contract-distribution.md`。

具体文件名以 manifest 的显式逐项列表为准，不能用上面的类别文字或运行时 glob 代替。明确排除：

- `reviews/**`；
- `CLAUDE_ORDER_SYSTEM_TASK.md`；
- `CLAUDE_HANDOFF_TEMPLATE.md`；
- `bundle-manifest.json` 自身不列入它自己的 `files`，避免 manifest 自引用；但 manifest 文件本身必须随 bundle vendor，并由 `CONTRACT_LOCK` 单独锁 hash。

运行时代码只读订单仓内 vendor bundle 或已经编译出的等价资源。不得读取 `/Users/.../jinwa-recycle-modern/...`，也不得在缺少 sibling checkout 时联网下载契约。

## 4. CONTRACT_LOCK

`CONTRACT_LOCK.json` 至少包含：

```json
{
  "lockVersion": 1,
  "websiteRepository": "<canonical repository URL>",
  "websiteCommit": "<40 lowercase hex commit>",
  "sourcePath": "docs/integrations/price-sync",
  "contractVersion": "<README/bundle-manifest version>",
  "manifestPath": "bundle-manifest.json",
  "manifestSha256": "<64 lowercase hex>",
  "includedFileCount": 32,
  "bundleSha256": "<64 lowercase hex>"
}
```

约束：

- manifest 的 `files` 按相对路径的 UTF-8 字节字典序排列。
- `includedFileCount` 必须精确等于 `bundle-manifest.json` 的 `files.length`；本冻结版本固定为 32。
- manifest 路径使用 `/`，不得含绝对路径、`..`、符号链接或 bundle 外引用。
- 每个列入普通文件恰好出现一次；vendor 目录的允许集合是 manifest 自身加 include-list。磁盘上多文件、少文件、路径大小写变化、字节数或 SHA 不一致均失败。
- 不写 clone 时间、本机用户名或绝对路径，保证相同 commit 可生成相同 lock。
- `websiteRepository` 只存公开的仓库定位信息，不得包含用户名、Token 或带凭据 URL。

`bundleSha256` 的输入固定为按 manifest `files` 顺序拼接的 UTF-8 文本，每项一行：

```text
<path>\0<decimal byte count>\0<lowercase sha256>\n
```

然后对完整字节串计算 SHA-256。路径和 hash 均不得 trim 或做 Unicode 正规化。manifest 自身不进入这段 `bundleSha256` 输入，而由 `manifestSha256` 单独保护；`CONTRACT_LOCK.json` 不进入任何自引用 hash。

## 5. 制作与更新

制作或升级必须是显式动作：

1. 从已经核实的官网 commit 读取 `bundle-manifest.json`，验证版本、排序、路径和逐项 hash。
2. 拒绝 symlink、目录逃逸和非普通文件。
3. 逐字节复制 manifest 本身及 include-list 列出的文件到临时位置；不复制任何排除项或未知文件。
4. 从目标字节重算逐文件 hash、`manifestSha256` 和 `bundleSha256`。
5. 原子替换订单仓的 `bundle/` 与 `CONTRACT_LOCK.json`。
6. 离线重新扫描目标目录，验证允许集合恰好为 manifest + include-list，并从目标字节独立重算 lock。
7. 记录官网 commit、订单 commit、contract version、manifest hash、变更文件和验证结果。

不得人工改 vendor 文件后只更新 hash。任何 include-list、列入核心文件或契约版本变化都要先在官网仓库更新 manifest 并提交，然后整体重新 vendor；订单仓评审必须能看见旧 lock 到新 lock 的差异。`reviews/**` 或两份排除的 Claude 操作文档发生后续变化，不触发 re-vendor，也不得借机改变冻结核心。

## 6. CI 与本地验证

订单仓 CI 首先执行完全离线验证：

- 解析 lock 和 manifest，检查版本、路径、排序与排除规则；
- 枚举 bundle 的全部普通文件，验证允许集合恰好为 manifest + include-list；
- 验证 `manifestSha256`、列入文件字节数／逐文件 SHA 和 `bundleSha256`；
- 编译／注册 bundle 中的本地 schema，不允许通过 HTTP `$ref` 取远程文件；
- 从 bundle 读取 wire v2 fixture/vector，验证 raw bytes、checksum 和 HMAC；
- Java producer 生成的 wire v2 与 bundle 金样比较。

如果开发机或 CI 额外提供同级官网 checkout，可从 lock 指定 commit 读取 manifest 和 include-list 文件，与 vendor bundle 做逐字节比较；这是加强验证，不是构建前提。checkout 不在指定 commit、列入文件 dirty 或不存在时，不能悄悄改用其 working tree。排除的 review／交接文件不参与比较。

## 7. 运行与外发边界

- C0–C3 的 publisher 默认 disabled。vendor bundle 和测试通过不代表允许外发。
- 生产运行不需要官网 Git 仓库、GitHub 凭据或网络 schema 访问。
- HMAC 生产 secret、Excel code、JWT、Cookie 和数据库凭据不得进入 bundle 或 lock。
- manifest 可把 wire v1 审计文件列入 bundle 用于现状兼容审计，但新 producer 只能选择 wire v2；运行时不得根据失败自动回退 v1。
- 若 runtime bundle hash 与构建时 lock 不一致，启动或 publisher readiness 必须失败关闭，不能警告后继续。

## 8. 交接证据

Claude C3 交接必须记录：

- 官网仓库 URL、固定 commit 和 contract version；
- 订单仓 vendor 路径、`manifestSha256`、`bundleSha256` 和列入文件数；
- 离线验证命令和精确结果；
- sibling checkout 比较是否执行；未执行不冒充已验证；
- producer 默认 disabled 的测试证据；
- 未提交、未推送、未部署、未配置生产密钥和未外发的明确声明。
