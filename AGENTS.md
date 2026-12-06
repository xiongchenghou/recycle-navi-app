# AGENTS.md — 给 Codex（及任何自动读本文件的工具）的指路牌

> **2026-09-05 重写・2026-09-16 合流。** 旧版（2026-06-02）复制了大量架构细节，三个月后几乎全部过时
> （Java 17 → 实为 21、SSH 部署 → 已关只走 SSM 等），而且没人维护——因为同样的内容在别处已经在维护。
> 本版**只指路、不复制**。内容在下面指向的文件里，那些文件由测试守卫或每一便部署更新。
>
> ⚠️ **这里不再写件数**。上一版在这句话里写了「Controller 39 个・页面 35 个」，11 天后实测已是
> **48 / 37**（2026-09-16）——连「举例说明别人过时」的那句话自己也会过时。要件数就当场数，别抄。

## 先读什么（按这个顺序）

1. **`excel/scrap-metal-system/docs/requirements/README.md`** — システム要件定義書（現状版）总览，中文导读在最上面。
   整个系统「现在是什么样」的正本：画面地图、本番快照、§6 横断的未决一览。再按 00 → 10 → … → 18 逐章读。
2. **`excel/scrap-metal-system/docs/requirements/ONBOARDING-PROMPT-codex.md`** — 新窗口入门提示词：
   阅读顺序、必须默写的不变量、这家的规矩、理解证明。**第一次接手先按它走一遍，交完理解证明再接活。**
3. **三份 CLAUDE.md**（文件名是 CLAUDE，Codex 同样要读）：
   `CLAUDE.md`（本目录）/ `excel/scrap-metal-system/CLAUDE.md`（最详细：启动命令、API 表、Flyway 一览、
   並行窓口の作法、作廃防护、部署门 4 道、每便部署的实测记录）/ `/Users/kuma/recycle-navi/CLAUDE.md`（外层）。
4. **`PROJECT-JOURNAL.md`**（决策日志）与 **`excel/scrap-metal-system/docs/DECISIONS-pending-*.md`**（裁定板）。
5. **`excel/scrap-metal-system/skills/SKILL-*.md`** — 分领域手册（frontend / backend-api / database / testing / deployment / app）。
   部署具体步骤在 `SKILL-deployment.md` 与 `excel/scrap-metal-system/DEPLOY.md`。

## 三条不能违反的（详细版在上面的文件里）

- **和大王用中文**；需要他拍板就列出选项（每项写清后果与代价，推荐放第一个），不写一段话问「要不要」。
- **秘密不写进任何文件**（key / token / password / webhook 只写 env 名）；生产库只 SELECT；
  commit / push 只在大王要求时；共享 worktree 禁止裸 `git stash`、禁止 `pkill -f`。
- **版本号、件数、jar 名、前端 hash 一律当场实测**，不抄文档。本仓库因为抄写而把生产版号写错过 4 次；
  Flyway 迁移号在合进 main 的那一刻才定（main 最大号 +1，大王 2026-09-25 裁定「规则 A」）；
  合入前分支上的号都是临时号，不占号、不卡别的分支，细则见 `.claude/rules/migrations.md`。

## 关于本文件

- 只指路。要写内容，写到上面指向的文件里；这里一长就会再次过时。
- 阅读入口变了（新目录、改名、正本迁移）时，同一便改这里。
- `.codex/config.toml` 里的 MCP 配置（context7 / github / vercel / notion 等）与本文件无关，按需使用。
