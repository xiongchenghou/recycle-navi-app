# Claude Code × Codex 直接协作 —— 实测备忘录（2026-09-06）

> 写给大王，也写给以后接手的任何窗口（Claude 或 Codex）。
> 全部数字和结论都是 2026-09-06 19:05〜20:00 在大王这台 Mac 上**亲手实测**的，不是抄文档。
> 环境：codex-cli **0.153.4**（19:05 时还是 0.146.0，19:07 升级）/ Claude Code CLI **2.1.263**（Claude 桌面版托管的窗口跑 2.1.260）/
> 大王的 Codex 窗口 = ChatGPT.app 内置的 app-server（不是终端 TUI）。

## 1. 一句话结论

**两个方向今天都通了，不再需要大王当传话筒。**
Claude → Codex：派活、拿结果、续线程（官方插件已装好、已在本仓库跑通）。
Codex → Claude：把消息直接投进正在开着的 Claude 窗口（今天另一个 Claude 窗口已经收到过 Codex 的消息）。
做不到的两件事：让 Codex「替 Claude 想」（经 MCP 的 Agent 工具是坏的）；从 Claude 往**ChatGPT.app 里正在跑的** Codex 会话塞话（`codex queue` 找不到那些会话）。

## 2. 实测通道矩阵

| 方向 | 通道 | 实测结果 | 备注 |
|---|---|---|---|
| Claude→Codex | **官方插件 `codex@openai-codex` 1.0.6**（19:08 装，user scope） | `/codex:review --wait` 在本 worktree **37 秒**完成，Codex 自己起线程、跑 `git diff`、给出结论 | 走 app-server 协议，每个 Claude 会话一个共享 Codex 运行时（unix socket broker）。命令：`/codex:review`、`/codex:adversarial-review`、`/codex:rescue`（派活，默认可写）、`/codex:transfer`（把 Claude 会话交给 Codex 续做）、`/codex:status` `/codex:result` `/codex:cancel`、`/codex:setup --enable-review-gate`（Claude 每轮改完先过 Codex 审才许停，默认关） |
| Claude→Codex | `codex exec --json -o <file> -s <sandbox> "<任务>" </dev/null` | PONG 8 秒；`-s workspace-write -c approval_policy="never"` 无人值守写文件 15 秒、零审批；在本仓库查 Flyway 最高版 18 秒，答案（V79 / 75 个文件）与人工一致 | **stdin 必须关（`</dev/null`）**，否则 Codex 停在 "Reading additional input from stdin..." 永远不返回。`--full-auto` 已不存在，用 `-s` + `approval_policy` 或 `--approve-for-me` |
| Claude→Codex | `codex mcp-server`（MCP 工具 `codex` / `codex-reply`） | 握手即时；PONG 8 秒；有 `codex/event` 进度流；返回 `threadId` 可续 | 0.153.4 打印 **deprecated、将移除**，别押注 |
| Claude→Codex | `codex app-server`（stdio JSON-RPC） | `thread/list` 能列出 ChatGPT.app 的历史线程，`thread/read` 能读全文；协议里有 `turn/start`、`turn/steer` | 往**活着的**桌面会话注入需要它挂在本地 daemon 上；本机 remoteControl=disabled，未验证 |
| Claude→Codex 活窗口 | `codex queue --thread <名或UUID> --message <文>` | 对桌面版会话返回 **No active session found** | 只认「shared local app-server daemon」上的会话；ChatGPT.app 的会话不在上面 |
| Codex→Claude | Codex 挂 `claude mcp serve` 当 MCP 服务器 | Codex 列出 **26 个 `mcp__claude__*` 工具**（17 秒）；`SendMessage` **真实投递成功**（本窗口收到，from=`uds:/tmp/cc-socks/<pid>.sock`）；`ListAgents` 能列活窗口 | `Agent` 工具经此调用返回 "Available agents: none"，**不能**让 Claude 替 Codex 推理。serve 端不弹权限，Bash/Edit/Write 全裸，靠 Codex 侧 `enabled_tools` 限制（未验证） |
| Codex→Claude | Codex 在自己沙箱里跑 `claude -p` | **失败**：沙箱内 DNS 都解析不了（`curl api.anthropic.com` → could not resolve），`claude -p` 返回 api_error | 沙箱外 `claude -p` 6 秒返回；一次 PONG 也要 **$0.27**（整套 CLAUDE.md 上下文）。Codex 拉起的 MCP 服务器进程**不受沙箱限制**，这就是 `claude mcp serve` 能通的原因 |

## 3. 唯一的拦路石（已修，未提交）

嵌套仓库根 `.codex/config.toml`（2026-06-02 随「Enhance region picker」提交带入）里 `[mcp_servers.context7] url = ...`
与大王全局 `~/.codex/config.toml` 同名的 stdio 条目合并冲突 → `url is not supported for stdio`，
**cwd 在本仓库（含全部 worktree）里的 Codex 全部加载不了配置**：`codex exec` / `mcp list` 直接退出，官方插件 setup 报 `ready:false`
（错误文本塞在 auth.detail 里，看着像没登录）。CLI `-c` 覆盖救不了（bootstrap 阶段就炸）。
Codex 自己的窗口没事，是因为它们 cwd 在外层 `/Users/kuma/recycle-navi`。

大王 2026-09-06 裁定：**只删 context7 那两行**，其余（含 `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS` 环境变量）保留。
已在本 worktree 删除并验证：`codex mcp list` 正常、插件 `ready:true`、review 跑通。
⚠️ **其它 worktree 在这条改动合流前仍然是坏的**（文件随 git 分发，每个 worktree 一份）。

## 4. 推荐

1. **日常主通道 = 官方插件。** 第二双眼睛用 `/codex:review --base main`（只读、零风险）；整段委派用 `/codex:rescue --background <任务>` 然后 `/codex:status` / `/codex:result`；要把 Claude 的上下文搬去 Codex 用 `/codex:transfer`。
2. **Codex 通知 Claude 窗口 = SendMessage。** 干完了、卡住了、要裁定，直接喊到对方窗口，不再经大王。Codex 侧把 `claude mcp serve` 挂上即可（今天 Codex 那边已经做了）。
3. **写脚本时用 `codex exec`**，别用 `codex mcp-server`。
4. **暂时别碰**：`codex queue`（桌面会话够不到）、任何走 `codex mcp-server` 的社区包装、Stop 时的互审门（两边互审烧额度）。

### 协作约定（建议写进 CLAUDE.md「並行窓口の作法」与 AGENTS.md）

- 每个任务只有**一个执行者、一个 worktree**；派给对方的活必须开独立 worktree，不许两边改同一文件（8/8 双修事故的形态）。
- 评审一律只读（`/codex:review`、`/codex:adversarial-review`），评审方不改代码。
- 一轮「评审→修复」最多两次，第三次找大王。
- Flyway 号只准提议登记，取号归大王；合流和部署仍由一个窗口统一做。
- 不许让对方替自己做被拒绝的操作（权限洗白）。
- 跨窗口消息（SendMessage / 交接文件）里写清：任务、分支、worktree 路径、是否已 push、还没看过的部分。

## 5. 今天留下的脚印（已清 / 请知悉）

- 我的 `codex exec` 写测试让 Codex 往 `~/.codex/config.toml` 加了一条 scratchpad 路径的 `trust_level = "trusted"`，**已删**。
- 官方插件为本 Claude 会话起了一个共享 Codex 运行时（`app-server-broker.mjs` → `codex app-server`），会话结束时插件的 SessionEnd 钩子会收掉。
- 观察到 ChatGPT.app 的 Codex app-server（pid 90576，已跑 1 天 10 小时）名下挂着约 30 个 `npm exec @upstash/context7-mcp` / `@playwright/mcp` 帮手进程（每个会话、每个子代理各起一套，会话结束不回收）。**不是我的探针留下的**（我的都已按 PID 收掉），没有动。

## 6. 还没验证的（各 10 分钟内可测清）

- 把 Codex 会话挂到本地 daemon（`codex app-server daemon start` + `--remote`）后，`codex queue` 能否投进去；ChatGPT.app 能否改走 daemon。
- Codex 侧 `enabled_tools` 只放 ListAgents/SendMessage/Read 是否生效；Codex 对 `mcp__claude__*` 工具是否逐次审批。
- `/codex:rescue --write` 在本仓库的真实派活（今天只跑了 review 和只读 exec）。
- 多个 Claude 窗口同时用插件会不会互撞（调研代理指出上游 issue codex-plugin-cc#382，未复现）。
- Codex 侧的反向插件 `sendbird/cc-plugin-codex`（`$cc:review` / `$cc:rescue`，社区，8/31 更新）是否能在沙箱限制下工作。
- 插件 1.0.6（7 月发布）与 codex 0.153.4 的长期兼容。

## 7. 参考

- 官方插件仓库（已装）：https://github.com/openai/codex-plugin-cc
- Codex 官方文档入口：https://developers.openai.com/codex
- Claude Code 官方文档：https://code.claude.com/docs（MCP、headless、cross-session messaging 三页与本文相关）
- 本机证据：探针输出在本会话 scratchpad（`codex-mcp-*.json`、`claude-mcp-*.json`、`codex-exec-*.jsonl`、`plugin-review-out.txt`、`appserver-*.jsonl`）；联网调研全文在 workflow `wf_1049869f-ef2` 的 journal。
