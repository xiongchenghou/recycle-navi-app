# scanner-agent — 免許証スキャン代理

事務所の Windows PC に常駐し、Web 画面からの「複合機でスキャン＋コピー」を代行します。
複合機は **EPSON PX-M791FT**（同一 LAN）。

```
Web 画面 ──▶ サーバー ──▶（代理の長ポーリング）──▶ この代理 ──▶ 複合機
                  ▲                                                    │
                  └──────────── 画像・印刷結果を返す ────────────────────┘
```

代理は **外向きの通信しかしません**（待ち受けポートを開きません）。
サーバーとの認証は共有鍵 1 本（`X-Scanner-Key`）です。

**大王向け中文安装／升级说明（含传票打印）：[WINDOWS-INSTALL-zh.md](WINDOWS-INSTALL-zh.md)**。
本番は事務所 Windows 一台・一プロセスだけ。Mac は本機の local テスト後端だけで、
本番接続は設定検証で停止します。本番は実 PC 名の照合と OS の IPC 単一起動検証を行い、TCP 待受は開きません。
`.env.example` は本機テスト設定です。旧本番 `.env` をそのまま流用すると停止するので、中文说明の接続設定を確認してください。

---

## 1. 必要なもの

| もの | 版 | 備考 |
|---|---|---|
| Node.js | **22.13.0 以上** | https://nodejs.org/ の対応 LTS MSI。「Add to PATH」を有効に |
| PowerShell | 5.1（Windows 同梱） | `pwsh`(7) ではなく `powershell.exe` を使います |
| 複合機の IP | 固定 | ルーターで DHCP 予約を取ってください（変わると全停止します） |
| NSSM | 任意 | サービス登録に使う場合のみ。https://nssm.cc/ |

---

## 2. 導入手順（要点だけ。詳細は runbook）

現場の完全な手順は **`../docs/RUNBOOK-scanner-agent-setup.md`** にあります。
ここは「何をする道具か」の要約です。

```powershell
# 1) 配置してビルド
cd C:\recycle-navi\scanner-agent
npm.cmd ci
npm.cmd run build

# 2) 探測（★ ここが分かれ道。飛ばさないこと）
npm.cmd run probe -- --scanner http://192.168.1.50 --printer ipp://192.168.1.50:631/ipp/print

# 3) 原点の校正（★ これも飛ばさないこと）
npm.cmd run probe -- --calibrate --out C:\temp\platen.jpg

# 4) 設定
copy .env.example .env
notepad .env          # 探測が出力した .env 断片を貼り付け、共有鍵を貼る

# 5) 目視確認（eSCL では MustHonor なし/あり の2枚を読み、領域が守られたほうを提案する）
npm.cmd run probe -- --scan-test --out C:\temp\test.jpg
npm.cmd run probe -- --print-test --out C:\temp\test.jpg --printer ipp://192.168.1.50:631/ipp/print

# 6) 常駐登録（モードは 2) の結果で決まる）
.\scripts\install-windows.ps1 -Mode service   # eSCL：登録だけ、自動開始なし
.\scripts\install-windows.ps1 -Mode logon     # WIA：登録だけ、無効状態
# 大王の暂停解除後のみ、選んだ一方式に -Start を付けて有効化する。
```

> 🔴 **探測（2）と校正（3）は儀式ではありません。**
> この機種が eSCL に対応しているかは机の上では確認できず、原稿台の原点の角も
> 実際に1枚読むまで分かりません。ここを飛ばすと「白紙が保存される」「端が切れる」が
> お客さんの目の前で起きます。

---

### 巡回間隔について（`POLL_INTERVAL_MS`）

待機中の巡回は **心跳を兼ねる**ので、この値がそのまま
**1日あたりの本番データベース書き込み回数**になります。

| 値 | 1日の書き込み | claim の待ち | 備考 |
|---|---|---|---|
| 1500ms | 約 57,600 回 | 最短 | 既定にするには多すぎる |
| **3000ms（既定）** | **約 28,800 回** | 実用上わからない | 現場の人が免許証を原稿台に置く時間のほうが長い |
| 10000ms | 約 8,600 回 | やや待つ | 書き込みを削りたいとき |
| 30000ms | 約 2,900 回 | **不可** | 画面のオフライン判定と同値。待機中ずっとオフライン表示になる |

**下げれば claim が速くなり書き込みが増え、上げればその逆。**
天井は画面の 30 秒オフライン判定で、これは動かせません。

## 3. 運用（毎日）

1. Web 画面の「スキャナー オンライン」バッジが緑であること
2. コピー用の用紙が入っていること
3. `logs\agent-<今日の日付>.log` に `"level":"error"` が無いこと

ログは JSON 行形式・日付ごとのファイル・30 日で自動削除です。
**顧客名は一切書き出しません**（`customerId` だけ）。共有鍵も伏せ字になります。

---

## 4. 困ったとき

| 症状 | まず見るところ |
|---|---|
| バッジがオフライン | サービス／タスクが動いているか（`nssm status RecycleNaviScanner` / `schtasks /Query /TN RecycleNaviScanner`） |
| ログに `poll_failing` が続く | インターネット、`API_BASE_URL`、社内プロキシ |
| ログに `agent_channel_forbidden` | `.env` の `SCANNER_AGENT_KEY` とサーバー側の値が違う |
| `scanner_busy` が続く | 複合機がスリープ。パネルを触って復帰。初回は 10〜30 秒かかります |
| `region_not_honored` | 領域を無視する機種は自動で切り出すので、ここまで来たのは**切り出せなかった**とき。ログの `card_crop_rejected` の `reason` を見る（`card_not_found` = 台に札が無い／`aspect_out_of_range` = 札以外の物が写っている／`box_covers_page` = ふたが開いている・下地が暗い）。それでも直らなければ置く角が違うので `--calibrate` からやり直し |
| `printed:false` + `printError` | 用紙／インク切れ。**画像の保存は成功しています**（再スキャン不要） |

---

## 5. 開発者向け

```bash
npm run lint        # ESLint（0 error 必須）
npm run typecheck   # tsc（テストと設定ファイルまで見る）
npm run test        # vitest
npm run build       # dist/ を出す
npm run dev         # tsx で src から直接起動
```

構成（1ファイル1責務）:

```
src/
  main.ts        起動・信号・crash guard        probe.ts   現場診断 CLI（送信しない）
  config.ts      .env の解析と検証（純関数）     log.ts     JSON 行ログ・遮蔽・保持
  api/           サーバーとの契約と HTTP        net/       LAN 機器向け HTTP
  scan/          eSCL と WIA、領域の換算        print/     IPP・PDF 包み・Windows 印刷
  image/         JPEG の寸法読み・札の切り出し  jobs/      状態機・予算・巡回ループ
  util/          backoff / 一時ファイル / PowerShell 起動
scripts/         *.ps1（WIA 取り込み・印刷・導入・撤去）
```

設計上、動かせない選択（変えるときは理由ごと変えること）:

- **実行時依存は5つ**（`fast-xml-parser` / `pdf-lib` / `jpeg-js` / `pdfjs-dist` / `@napi-rs/canvas`）。
  伝票 PDF の同一快照を描画するため PDF.js と native canvas を使用します。
  Windows 上で `npm.cmd ci` し、Mac の `node_modules` をコピーしないでください。
  `dotenv`・`zod`・`ipp`・`sharp`・`pino` を採らなかった理由は各ファイルの冒頭にあります。
  `jpeg-js` は**純 JavaScript**（native バイナリ無し）なので、Windows で `npm.cmd ci` が
  ビルドツールを要求しません。`sharp` を採らなかったのはまさにそこ。
- **領域を無視する機種は「落とす」のではなく「切り出す」**（`image/cardCrop.ts`）。
  ただし切り出しが信用できないときは黙って全面を保管せず落とします。
  大きすぎる画像は後から気づける不便ですが、半分切れた免許証は誰も気づきません。
- **CommonJS**。`__dirname` で `.ps1` を探すのと、NSSM 起動の安定性のため。
- **`rejectUnauthorized:false` は `net/lanHttp.ts` にしか無い**。クラウド API は既定の検証のまま。
  `net/tlsScope.test.ts` がこれを機械で固定しています。
- **アップロードが先、印刷が後**。保管が本体で紙は副産物。印刷は job を失敗させません。
- **`printCopy:false` は `printed:false` を送り、`printError` キーを付けません。**
  画面はこのキーの有無で「失敗した」と「頼まれていない」を見分けます。
- **`OFFLINE` は送りません。** 型にも無く、`SCANNER_STATUSES` にも入っていません。

---

## 中文要点（オーナー向け / 给大王）

- **这个代理只往外连**，不开监听端口。认证只有一把共享密钥（`X-Scanner-Key`），
  由您亲手粘贴到办公室电脑的 `.env` 里 —— 不发邮件、不写进命令行、不进 git。
- **现场探测是硬门槛。** 这台 EPSON 是否支持 eSCL（网络扫描协议）在办公桌上查不出来，
  厂商规格书只写了 TWAIN；同代机型在开源驱动的兼容表里是「eSCL: 否 / WSD: 是」。
  所以两条路（eSCL 和 WIA）我都已经写好并测过了，**现场探测只是在 `.env` 里选一个**，
  不需要再回来改代码。
- **原点校准也不能跳过。** 原稿台的「原点是哪个角」必须实际扫一张才知道
  （Epson 的说明书对自动抓取返回 403）。跳过的后果是当着客人的面存下一张白纸。
- **先上传、后打印。** 存档是正事，纸是副产品。存档保留原始扫描图；纸质副本会在图像上方
  印出日本时间的取込日時和车号（未录入时明确写「未入力」），不会把客户名或订单号带到纸面。
  打印失败（缺纸、缺墨、打印机睡着）
  **不会影响图片入库**，画面上会单独提示「没印出来」，不用重扫。
- **日志里没有客户姓名**，只有客户编号；共享密钥即使被写进日志也会被替换成 `***`。
- **不能在这台 Mac 上验证的**：Windows 安装／WIA／打印相关 `.ps1`，以及 Windows 本机原生绘制和实体出纸结果。
  这两块的验收是现场 `npm.cmd run probe`（runbook 的第 5〜6 步）。
