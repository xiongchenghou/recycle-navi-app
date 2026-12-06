---
paths:
  - "**/db/migration/**"
  - "**/schema.sql"
  - "**/DataInitializer.java"
---
# Flyway 迁移の規則（db/migration/ を読むと自動装载）

- **已应用的迁移文件一字不改**（checksum 校验で後端が起動しない）。訂正は後続の移行に書く。生产にすでに適用した移行はなおさら
- **版本号正本**：`excel/scrap-metal-system/CLAUDE.md`「Flyway マイグレーション」表 + `skills/SKILL-database.md`。`MigrationVersionRegistryTest` が強制：①重複なし ②V1 から連番（欠番禁止）③文書の「次の空きは V◯◯」= 最大+1。**ファイルだけを見て DB の `flyway_schema_history` は見ない**。走査範囲は `excel/scrap-metal-system/` 本層 + `skills/` + `docs/`（非再帰）—— 仓库根 CLAUDE.md と外層 CLAUDE.md は範囲外なので、あの 2 つには版番号を書かない
- **番号の決め方 = 規則 A（大王裁定 2026-09-25・仓库根 CLAUDE.md 裁定表）**：番号は **main へ合流するその瞬間**に決まる ——「その時点の main の最大 +1」。
  - 枝で書いている間の番号は**仮番号**。いま main の最大 +1 を仮に付けて書き始めてよい。他の枝と同じ仮番号でも構わない
  - 仮番号を**占有済みとして避けない・他の枝を待たせない**。「三面実測で取号」「取号当天 push」「取号は大王」は廃止
  - **合流の直前に PR の作者が**：main を取り込む → main の最大を数える → 自分の移行を「最大 +1」へ振り直す（下の「番号を確定するとき同時に直す」も一緒に）→ A → 0 が合流。2 本が同時に待っていたら先に合流した方が番号を取り、後の方は取り込み直して振り直す
  - 振り直した後は `mvn clean`（古い class が `target/` に残る）。仮番号を当てた本地 DB は**作り直す**（Testcontainers の使い捨て DB は影響なし）。
    ⚠️ **`flyway repair` で済ませない** —— repair は履歴表を直すだけで、仮番号の移行が DB に加えた変更は戻さない。
    別の移行が同じ番号で入ってくると「履歴は B を実行済みと言うが中身は A」の DB になり、振り直した A が再実行されて重複 DDL で落ちる（Codex 査読 P2・PR #264）
  - 本番へは main からしか出さないので、本番は main の順に当たり乱序にならない。それでも**配布の直前に本番の `flyway_max` を実測する**（09-22〜24 に枝から直接配布された前例がある）
- **移行表の「予約行」**（`| V◯◯ | *(このリポジトリには無い)* | … |`）は、本番が先へ進んで**飛ばされた退役番号**（V61・V62・V78・V99 等）を欠番として許すためだけに残っている。**未来の番号の予約行は書かない** —— `MigrationVersionRegistryTest` が「最大より大きい予約行」を落とす
- **id や品名を直書きしない**（開発ミラーと本番で品名が違う。名前が一致しない環境で空振りし、後続の UNIQUE 制約で移行ごと落ちる）。照合は `translate(name,'():','（）：')`、新規作成は `JapaneseNameNormalizer`
- **DB を書き換える移行は「起動を 2 回挟んで」確かめる**：`DataInitializer` の埋め戻しが毎回走り、`isNull` ガードのせいで**「NULL にする」変更だけが打ち消される**。トランザクション内で流して ROLLBACK する検証では原理的に見えない
- **`DEFAULT CURRENT_TIMESTAMP` は DB サーバの時区**（生产 RDS=UTC、本地 PG=JST）：時刻列は応用側で明示的に書く（V74 の `created_at` が前例）
- **CHAR(n) 列は補白つきで戻る**：DB 内比較は正しくても Java 側で失配する。真库回読でしか見つからない
- 番号を確定するとき（合流の直前）に同時に直す：移行ファイル名 + `FlywayUpgradePathIntegrationTest` の最新号 + `schema.sql`（`EntityColumnMappingTest` が「実体字段↔実在列」の唯一の比対源として読む。更新が止まって見えるが**有効**）+ 守衛が走査する文書（大 CLAUDE.md・README.md・SKILL-database/testing/deployment.md）
- **移行を含む便の配布は `DEPLOY_WITH_MIGRATION=1` が必須**。適用した瞬間に取り消せない
