# 店舗アプリ（store-agent）— 第 2 期

店舗端の統一代理の守護（裁定 269〔仮番〕・大王 2026-11-11 設計草稿 v1・2026-11-13「1」＝サインイン後に自動で起動）。
設計: https://claude.ai/artifact/8s4MtuXAug6ZzGCKPnBRXR

## 何をするか

1. **登録**: 本機の画面 `http://127.0.0.1:47820/` で 6 桁を打つ（事務所の画面「設定 → 店舗アプリ」で出す）。
   端末の鍵は 1 回だけ届き、Windows では DPAPI（CurrentUser）で包んで `%LOCALAPPDATA%\RecycleNavi\StoreApp\terminal.key` に置く
2. **心跳**（既定 15 秒）: 版が変わったら設定を取り直す。サーバーが `ACTIVE`（租約を持つ）と言ったモジュールだけ動かす
3. **打印・扫描**: 今の `scanner-agent` を子プロセスで動かす。設定はサーバーの PRINT_SCAN の settings から `.env` を組み、
   端末の鍵は子の環境変数 `STORE_AGENT_KEY` だけで渡す（`.env` には書かない）。後端はスキャナ通路で「租約を持つ PC の鍵」だけ通す
4. **鍵が効かない（401）**: 停止された・別の PC へ移された → 鍵を捨てて全部止め、登録の画面へ戻る
5. **サーバーに届かない**: 45 秒（租約の長さ）を過ぎたら子を止める

## 止める条件（紙が 2 回出ないように）

- 旧来の `RecycleNaviScanner`（計画タスク・サービス）が動いている／確かめられない → 打印・扫描を始めない（`BLOCKED_LEGACY`）
- それでも二重に起きた場合、scanner-agent の本番の単一起動（名前付きパイプ）が 2 つ目を止める
- ⚠️ 旧来の代理を見張るのは<b>この PC の中だけ</b>。別の PC で共有鍵の旧代理が動いていれば、その PC もジョブを取り得る
  （取得はサーバーで原子的なので同じ紙が 2 回出ることは無いが、どちらの PC から出るかは決まらない）。
  店舗アプリへ移した日は、他の PC の `RecycleNaviScanner` も止めたか確かめる

## 開発

```bash
npm ci
npm run lint && npm run typecheck && npm test     # node:test（依存を増やさない）
STORE_APP_API_BASE=http://127.0.0.1:8080/api STORE_APP_DATA_DIR=/tmp/store-app npm start
```

`STORE_APP_API_BASE` は手元の後端（localhost）だけ受ける。正式は指定しない（`https://api.recycle-navi.co.jp/api` 固定）。

## 安装包

`packaging/build-package.ps1`（Windows）。CI の `store-agent-windows` が組み、静かに入れて画面が開くことを確かめ、
`store-app-installer` として上げる。管理者は要らない（利用者ごと）。署名の証書は未購入（裁定③・届いたら `StoreApp.iss` の `SignTool`）。

## 第 3 期以降

来場カメラ・監視カメラ・秤は「入れてあるが未収録」（`NOT_INSTALLED`）と報告するだけ。自動更新は第 4 期。
