---
name: "source-command-test-guide"
description: "部署后自动生成本次上线内容的生产环境手动测试说明书"
---

# source-command-test-guide

Use this skill when the user asks to run the migrated source command `test-guide`.

## Command Template

# /test-guide — 部署後の生産テスト説明書生成

大王が毎回「これ何をデプロイしたか、生産環境で手動テストする説明書をくれ」と聞かずに済むように
作った。**デプロイ直後に実行する**のが前提(理由は下の「注意事項」)。

## 目的

直前のデプロイで本番(EC2 backend / Vercel frontend)に何が乗ったかを実測で特定し、大王が
`https://app.recycle-navi.co.jp` で手動テストできる形の説明書(Markdown)に落とす。
**推測で書かない** — 全部 SSM / `vercel ls` / `git log` から実測すること。

## Step 1: 本番に乗っている commit 範囲を実測する(後端・前端は別々に測る。同じとは限らない)

### 後端(EC2, SSM経由)

```bash
export AWS_PROFILE="${AWS_PROFILE:-jinwa-admin}"
CMD_ID=$(aws ssm send-command --instance-ids <infra.env:INSTANCE_ID> \
  --document-name AWS-RunShellScript \
  --parameters 'commands=["readlink -f /opt/scrap-metal/app.jar","cat /opt/scrap-metal/.prev_release 2>/dev/null || echo NONE"]' \
  --query 'Command.CommandId' --output text)
# Success になるまで数秒待って get-command-invocation で StandardOutputContent を取る
aws ssm get-command-invocation --command-id "$CMD_ID" --instance-id <infra.env:INSTANCE_ID> \
  --query 'StandardOutputContent' --output text
```

1行目が現在の jar パス、2行目が `.prev_release`(前回のjarパス、無ければ `NONE`)。
それぞれ `app-<timestamp>-<sha>.jar` から sha を抜く:

```bash
sed -n 's/.*-\([0-9a-f]\{7,\}\)\.jar$/\1/p'
```

`.prev_release` が `NONE` なら「前回のデプロイ情報が無い(初回か、既に次のデプロイで上書きされた)」
とそのまま報告に書き、後端側の範囲は「不明」として Step 2 をスキップする。

sha を得たら、本物のcommitか確認してから使う(`deploy-backend.sh` の `preflight()` と同じ作法):
```bash
git fetch origin --quiet
git cat-file -e "${PREV_SHA}^{commit}" && git cat-file -e "${CURRENT_SHA}^{commit}"
git log --oneline "${PREV_SHA}..${CURRENT_SHA}" -- excel/scrap-metal-system/backend
```

### 前端(Vercel、SSH/SSM不要)

```bash
cd excel/scrap-metal-system/frontend
LIVE_URL=$(vercel inspect app.recycle-navi.co.jp --json | jq -r '.url')
DEPLOYS=$(vercel ls scrap-metal-frontend --prod --json | jq -c '.deployments')
IDX=$(echo "$DEPLOYS" | jq --arg u "$LIVE_URL" '[.[].url] | index($u)')
CURRENT_SHA=$(echo "$DEPLOYS" | jq -r --argjson i "$IDX" '.[$i].meta.gitCommitSha')
CURRENT_DIRTY=$(echo "$DEPLOYS" | jq -r --argjson i "$IDX" '.[$i].meta.gitDirty // "0"')
PREV_SHA=$(echo "$DEPLOYS" | jq -r --argjson i "$IDX" '.[$i+1].meta.gitCommitSha // empty')
```

`PREV_SHA` が空なら(履歴が1件しかない等)後端側と同様「不明」として扱う。

```bash
git log --oneline "${PREV_SHA}..${CURRENT_SHA}" -- excel/scrap-metal-system/frontend
```

### 両者の扱い方(重要)

- **後端と前端の commit 範囲が一致しない前提で進める**。別々のタイミングでデプロイされていれば
  当然ずれる — このセッションでも実際に Vercel の誤ったプロジェクトへ先に出してしまい、後から
  正しいプロジェクトへ出し直すという事故があった。**一致すると決めつけて片方だけ測って終わらない**。
  一致していれば「後端・前端とも同一範囲」と書き、ずれていれば両方の範囲を別々に列挙する。
- **`CURRENT_DIRTY` が `"1"` なら報告の一番上に警告を出す**:
  「前端ビルド時点で作業区に未コミットの変更があった可能性がある。以下の機能一覧は commit 範囲を
  元にしているため漏れがあるかもしれない」
- `.prev_release` は**1世代しか記録されない**(次のデプロイで上書きされる)。このコマンドを
  デプロイ直後に実行しないと、拾えるのは「一番最近のデプロイ差分」だけで、複数回分の累積は
  拾えない。これは仕様(バグではない) — 「注意事項」に明記して大王にも伝える。

## Step 2: 範囲内の commit を機能単位にまとめる

- `git log <prev>..<current> -- <対象ディレクトリ>` で出た commit 一覧それぞれについて、
  commit message と `git show --stat <sha>` を読む
- **merge commit はそのまま1機能として扱わない** — merge commit がある場合は
  `git log --no-merges <prev>..<current>` で中身の commit だけを見る。それらを実際に書いた
  誰か(このセッションの自分か、並行していた別窓口か)に関わらず、**本番に乗った以上は全部
  説明書に含める**(「自分が書いたものだけ」に絞らない — 大王が知りたいのは本番で何が変わったか)
- 同じ機能に対する複数回の commit(feat + それを直す fix、等)は1つの機能項目にまとめる
- commit message やその diff に以下のキーワードが出てきたら**特に注意フラグを立てる**:
  金額/取整/税/権限/削除/作廃/RequireRole/payable/receivable — 金・権限・不可逆操作に関わる変更は
  テスト手順の「特別注意」欄で目立たせる

## Step 3: 機能ごとに手動テスト手順を書く

各機能につき:
- **機能名 + 一句話说明**
- **涉及页面**: `https://app.recycle-navi.co.jp` を起点にした相対パス(`/sales-records` 等)。
  該当ページが分からない場合は `excel/scrap-metal-system/AGENTS.md` の「前端页面」表と
  照合してから書く — 当てずっぽうで URL を書かない
- **测试步骤**: 番号付きチェックリスト(実際にクリック/入力する操作を具体的に)
- **预期结果**: 何が見えるはずか、数値まで書けるなら書く(取整/税額のような計算系は特に)
- **⚠️注意**: 不可逆操作(作廃・削除)は「テスト用データで試す」ことを明記。ADMIN限定機能は
  「ADMINアカウントでログインが必要」と明記。統計/グラフ系で複数日のデータが要る機能は
  「即日では効果が見えにくい」旨を明記

## Step 4: 出力

- Markdown ファイルとして scratchpad 配下(`prod-test-<YYYYMMDD-HHMM>.md`)に保存する。
  このファイルは**使い捨て** — 生産テストが終われば用済みなので、リポジトリへは commit しない
  (バグが見つかったら、そのバグ自体を普通のバグ修正フローで扱う。このファイルを直して記録には
  残さない)
- `SendUserFile` でこのファイルを大王へ送る(`status: "normal"`)
- チャットには**要約だけ**返す: 今回のデプロイ範囲(後端/前端それぞれの commit 数)+ 機能名の
  一覧(1行ずつ)。テスト手順の詳細はファイルの中身を繰り返さない
- 末尾に**「未覆盖的测试项」**を必ず書く: 特殊データ/権限/複数日データが要って即座に手測できない
  機能があれば、ここに理由付きで列挙する。省いて黙るのではなく、検証していないと申告する

## 注意事項(過去の事故・設計上の制約)

- `.prev_release` は1世代のみ。**デプロイ直後に実行すること**。間を空けて実行すると
  「一番最近のデプロイ」しか拾えず、それより前の未テスト分は黙って抜け落ちる
- 後端・前端の commit 範囲は**別々に測る**。同じ回のデプロイだと決めつけない
  (今日このセッションで実際に Vercel の別プロジェクトへ誤爆した実例がある)
- `gitDirty=1` の場合は必ず警告を出す — 本番の実体と commit ベースの差分が食い違っている
  可能性がある
- この説明書は一回性の生産テスト用であり、git に残す文書ではない。見つかったバグは
  このファイルではなく、通常のバグ修正コミットで記録する
- 本番バージョン・commit sha は必ず実測(SSM / `vercel ls`)で取る。記憶や前回聞いた数字を
  使い回さない — このリポジトリで繰り返し起きている事故の形そのもの
