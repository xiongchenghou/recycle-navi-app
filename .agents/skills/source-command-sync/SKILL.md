---
name: "source-command-sync"
description: "扫描项目当前状态，同步更新 AGENTS.md 和 skills/ 文件，保持上下文记忆最新"
---

# source-command-sync

Use this skill when the user asks to run the migrated source command `sync`.

## Command Template

# Codex Command: Sync（状態同期）

このコマンドはプロジェクトの現在の状態をスキャンし、AGENTS.md と skills/ ファイルを最新状態に同期します。

## 目的

- 長時間セッションや新セッション開始時に、記憶ファイルを最新状態に保つ
- コードの変更後にドキュメントが実態と乖離するのを防ぐ
- 将来のセッションが正確な情報で素早く作業を開始できるようにする

## Usage

```
/sync              # 全ファイルを同期（デフォルト: --scope=all）
/sync --scope=all  # 同上
/sync --scope=Codex   # AGENTS.md のみ更新
/sync --scope=skills   # skills/ 全ファイル更新
/sync --scope=frontend # skills/SKILL-frontend.md のみ
/sync --scope=backend  # skills/SKILL-backend-api.md のみ
/sync --scope=db       # skills/SKILL-database.md のみ
/sync --scope=test     # skills/SKILL-testing.md のみ
```

## 実行手順

### Step 1: 現在の状態をスキャン

以下のソースから最新情報を収集する：

**バージョン・依存関係:**
- `frontend/package.json` → Next.js, React, Tailwind, Recharts, Vitest 等のバージョン
- `backend/build.gradle` → Spring Boot, MyBatis, Flyway 等のバージョン
- `backend/src/main/resources/application.yml` → ポート番号、DB接続情報

**コード構造:**
- `frontend/src/app/` → ページ数、ルート一覧（`find . -name "page.tsx"` で検出）
- `frontend/src/components/` → コンポーネント構成
- `frontend/src/lib/` → ユーティリティ・型定義
- `backend/src/main/java/**/` → Controller, Service, Mapper, DTO, Entity の一覧
- `backend/src/main/resources/mapper/` → MyBatis XML マッパー
- `backend/src/main/resources/db/migration/` → Flyway マイグレーション数

**テスト状態:**
- `cd backend && ./gradlew test --dry-run` または `find . -name "*Test.java"` でテスト数把握
- `cd frontend && grep -r "it(" src/ --include="*.test.ts" | wc -l` でフロントテスト数
- テスト失敗がないか確認

**API:**
- Controller の `@RequestMapping` / `@GetMapping` / `@PostMapping` からエンドポイント抽出

**設定:**
- `backend/src/main/java/**/CorsConfig.java` → CORS 許可オリジン
- `frontend/.env.local` → API URL

### Step 2: 差分を検出

収集した情報と現在の AGENTS.md / skills/ ファイルを比較し、乖離を特定。

主なチェック項目:
- [ ] バージョン番号の一致（package.json / build.gradle vs ドキュメント）
- [ ] ポート番号の一致（application.yml vs ドキュメント）
- [ ] API エンドポイントの一致（Controller コード vs ドキュメント）
- [ ] テスト数の一致（実際のテスト数 vs ドキュメント）
- [ ] ファイル構造の一致（実際のファイル vs ドキュメント）
- [ ] DB テーブル・マイグレーション数の一致
- [ ] CORS 設定の一致
- [ ] 新規追加ファイル・削除ファイルの有無

### Step 3: ファイルを更新

差分がある箇所のみを更新する（全面書き換えではなく Edit で差分更新）。

**更新対象ファイル（scope に応じて）:**

| scope | ファイル |
|-------|---------|
| Codex | `AGENTS.md` |
| frontend | `skills/SKILL-frontend.md` |
| backend | `skills/SKILL-backend-api.md` |
| db | `skills/SKILL-database.md` |
| test | `skills/SKILL-testing.md` |
| skills | 上記4つ + `skills/SKILL-content.md` + `skills/SKILL-seo-local.md` |
| all | `AGENTS.md` + 全 skills/ |

### Step 4: 結果を報告

更新完了後、以下のフォーマットで報告:

```
## 同期結果

| ファイル | 状態 | 変更内容 |
|---------|------|---------|
| AGENTS.md | ✅ 更新 | テスト数 59→62 に修正 |
| SKILL-backend-api.md | ➖ 変更なし | — |
| SKILL-frontend.md | ✅ 更新 | 新ページ /blog/ 追加 |
| ... | ... | ... |
```

## 重要なルール

1. **事実ベース**: スキャン結果に基づいてのみ更新。推測で情報を追加しない
2. **差分更新**: 変更がない箇所は触らない。不要な書き換えを避ける
3. **既知の注意事項を保持**: 過去のバグ修正記録（StringArrayTypeHandler 等）は削除しない
4. **新発見を追記**: スキャン中に新たな注意事項を発見した場合は「注意事項」セクションに追記
5. **中国語で報告**: 大王への報告は中文で行う
