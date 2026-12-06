---
paths:
  - "**/CustomerIdDocument*"
  - "**/CustomerIdScanJob*"
  - "**/IdDocumentOcr*"
  - "**/IdDocument*"
  - "**/IdScan*"
  - "**/idDocument*"
  - "**/scanner-agent/**"
  - "**/*customer_id_document*"
  - "**/*customer_id_scan*"
---
# 身分証写し・スキャン代理の規則（該当ファイルを読むと自動装载）

V74/V75/V76。古物営業法の本人確認。設計書 `docs/DESIGN-customer-id-document-2026-09-03.md`、
現場導入は `docs/RUNBOOK-scanner-agent-setup.md`、受付順序は `docs/PLAN-idDoc-reception-order-2026-09-05.md`。
⚠️ **事務所のスキャン代理はまだ設置されていない**（大王 2026-09-04「数日後に入れる」）——
「スキャンのボタンが無反応」はまず此処を疑う。後端を debug しない。

## API（V74/V75）

### 顧客の身分証写し `/api/customers/{id}/id-document`（V74/V75、2026-09-03）
| Method | Path | 権限 | 監査 | 説明 |
|--------|------|------|------|------|
| GET | `/customers/{id}/id-document` | JWT | — | 状態（copied/copiedAt/copiedBy/docType/sides[]/address/birthDate/**idDocumentNo**）。SQL は `image_bytes` を選ばない。主档の現在値 3 点を返すのは、画面が「上書きになる」を判定するため |
| PUT | `/customers/{id}/id-document/mark` | JWT | MARK/UNMARK | `{copied, docType?}` — 3 列を 1 文で書く/消す（紙のみのお客様用） |
| PUT | `/customers/{id}/id-document/{side}` | JWT | UPLOAD | `{mime, imageBase64, docType?}`（jpeg/png・3MB）。upsert・未標記なら標記・afterCommit で OCR |
| GET | `/customers/{id}/id-document/{side}/image` | **ADMIN 双門**（`@RequireRole` + `CurrentActorService.requireAdmin`） | **VIEW（先に監査、同一 tx。書けなければ画像も返さない）** | `{mime, imageBase64}` |
| DELETE | `/customers/{id}/id-document/{side}` | **ADMIN 双門** | DELETE | 標記は消さない |
| GET | `/customers/{id}/id-document/{side}/ocr` | JWT | — | 読み取り結果。raw json は返さない。番号は伏せ字 `docNoMasked` と**全号 `docNo` の両方**（大王裁定 2026-09-03。主档へ書く前に操作員が確かめるため） |
| POST | `/customers/{id}/id-document/{side}/ocr/apply` | JWT | OCR_APPLY | `{name?, address?, birthDate?, docNo?}` → `CustomerService.update` 経由（読み仮名再計算）。`docNo` は主档 `customers.id_document_no` 行き |
| POST | `/customers/{id}/id-document/scan-jobs` | JWT | SCAN | `{side, mode}`（V76: `SCAN_AND_COPY` / `SCAN_ONLY` / `COPY_ONLY`。知らない語は **400**、`mode` 無しは旧 `printCopy` を読む）。前の作業は取消。心跳 30s 超 or ERROR → **409** |
| GET | `/customers/{id}/id-document/scan-jobs/{jobId}` | JWT | — | 1.5s ポーリング用。mode/printCopy/printed/printError/ocrStatus 付き・遅延失効 |
| POST | `/customers/{id}/id-document/scan-jobs/{jobId}/cancel` | JWT | — | |

> `PUT /customers/{id}` は `idDocumentCopiedAt`/`idDocumentCopied` を**無視する**（伝票画面が Customer を丸ごと送り返すため）。
> `address`/`birthDate` は `profileFieldsUpdate=true` のときだけ書く（`paymentTermsUpdate` と同じ意図フラグ。NULL 可）。
> ⚠️ `spring.jackson.default-property-inclusion=non_null` なので null の項目は応答から**消える** — 前端の型は全部 optional。

### スキャナ代理通路 `/api/scanner-agent`（V74。`X-Scanner-Key`、env `SCANNER_AGENT_KEY`。未設定なら通路全体が 403 = fail-closed。VBA 鍵とは別）
| Method | Path | 認証 | 説明 |
|--------|------|------|------|
| POST | `/scanner-agent/poll` | 代理鍵（完全一致） | 心跳 upsert。**scannerStatus=READY のときだけ**最古の REQUESTED を原子的に引き取る（`FOR UPDATE SKIP LOCKED`）。**仕事が無ければ `DeferredResult` で最大 25 秒抱える**（長ポーリング・`app.scanner-agent.long-poll-ms`）—— 依頼が入れば `request()` が待ち手を起こしてその場で渡す。⚠️ 心跳は**待ち始めに 1 回**しか打たないので、待ちは `maxLongPollMillis()`（＝オフライン判定 − 5 秒）で必ず頭を押さえる。⚠️ **READY 以外は抱えない**（BUSY を抱えると「終わったのに 25 秒 SCANNER_BUSY で断られる」）。⚠️ 代理側の `POLL_TIMEOUT_MS`（35 秒）と**対の値**。応答は `@JsonInclude(ALWAYS)` で `job` 鍵が常に在る。job は `mode` を載せる（V76。**画像を上げてよいかはここにしか書いていない** — `printCopy` では `COPY_ONLY` と `SCAN_AND_COPY` を見分けられない） |
| POST | `/scanner-agent/jobs/{id}/progress` | 代理鍵（前方一致 `/scanner-agent/jobs/`） | `{status:'SCANNING'}` |
| POST | `/scanner-agent/jobs/{id}/result` | 代理鍵 | `{mime, imageBase64}` → 保存（created_by は依頼者）・標記・DONE・OCR。**EXPIRED でも受ける（200, late:true）／CANCELLED は 410**／**`COPY_ONLY` の依頼は 409**（V76: 画像を保存しないと約束した便。「上げてから消す」ではなく受け取らない） |
| POST | `/scanner-agent/jobs/{id}/print-result` | 代理鍵 | `{printed, printError?}`。**`COPY_ONLY` の依頼だけは、ここが唯一の完了報告**（V76: printed=true → DONE + 写し済み + 監査 PAPER_ONLY／printed=false → FAILED・標記しない。取消済み・DONE 済みには効かない） |
| POST | `/scanner-agent/jobs/{id}/fail` | 代理鍵 | `{error}` → FAILED |
| GET | `/scanner-agent/status` | **JWT**（代理鍵では 401） | `{online(last_seen<30s), lastSeenAt, scannerStatus, agentVersion, scannerModel}` |

> 🔴 店舗アプリ（V211〔仮番〕・第 2 期）が動かすスキャナ代理は `X-Store-Agent-Key` で同じ通路を叩く。後端はいま印刷・スキャンの租約を持つ PC の鍵だけ通す（`StoreAgentService.holdsModule`）。共有鍵の旧来の代理は今のまま。
> ⚠️ `/scanner-agent/jobs/` は前方一致で代理鍵経路になる。**ブラウザ向けの端点をこの配下に足さないこと**（`/slips/by-no/` と同じ注意）。


### 身分証スキャン: 「台の上の物がこの依頼の物か」を確かめる 4 つの門（2026-09-04）

多観点監査（42 エージェント・13 件が敵対的反証を生き残り**全件が「黙って壊れる」型**）の
根因は 1 つ ——**系はどの窓でも原稿台の上の物がこの依頼の物か確かめていなかった。**
同じ根から**同じ結末**（A の免許証が B の法定記録になり、画像・✓・監査が一致して嘘をつく）が
7 通りの入口で起きる。門を 1 つずつ足す方式では追いつかないので、**層ごとに 1 つ**へ集約した。

| 層 | 唯一の門 | 何を止めるか |
|---|---|---|
| 代理・走査前 | `runner.assertScanStillWanted()`（`api/types.ts` の `scanStillWanted`） | 取消・失効・消滅・古すぎ。**やり直しの前だけ**（1 回目は poll 直後で構造的に新しい） |
| 代理・機器へ渡す予算 | `deadline.grant(鮮度の残り)` | eSCL 内部の待ち（503 を 1 秒おきに最大 40 回）。**予算をそのまま渡すと 1 回目が門を通らない** |
| 後端・依頼を作る | `CustomerIdScanJobService.requireScannerFree()` | 代理が `BUSY` の間は全部断る（DONE で印刷中・中止直後・失効後の 3 窓が同時に塞がる） |
| 代理・撮った後 | `cardCrop.detectCardPresence()` | 白紙・全黒・台の縁だけの絵 |
| 代理・紙を出す前 | `ippCodec.readPrinterReadiness()` | 複合機自身が「いま出せない」と申告している状態 |

🔴 **確認が取れないときは走査しない**（`scanStillWanted` の `unconfirmed`）。
**判断の向きがこのリポジトリの他の分岐と逆なのは意図的** —— 読んだ結果の誤りは
「別人の法定記録」という**誰も気づけない**事故になり、読まなかった結果は
「失敗しました」という**人が気づける**失敗で押し直せば済む。

⚠️ **出す順序: 後端が先、代理が後。** 代理は `POST /jobs/{id}/progress` の**返り値**
（`{status, ageMs}`）を安全装置に使う。古い後端は 204・本文なしなので、新しい代理と組むと
「確認が取れない」としてやり直しを全部止める（安全側だが不要に落ちる）。
順序と「読まない」3 つの場合は `docs/RUNBOOK-scanner-agent-setup.md`。

⚠️ `SCAN_FRESHNESS_MS`（既定 40 秒）は `SCAN_BUDGET_MS`（110 秒）**より短く保つ**。
逆転すると「1 回目の走査が内部で 100 秒待ってから撮る」が復活する。
副作用として「印刷を頼まない便は 25 秒ぶん長く粘れる」は**成り立たなくなった** ——
粘る理由（紙を出すか）と止める理由（台の中身が入れ替わったか）は無関係なので正しい。
`runner.test.ts` がこの等価性を固定している。

⚠️ `SCAN_REGION_MM` は**札の周りに余白が残る設定**であること。`detectCardPresence` は
「暗い塊が紙面の 90% 以上なら台の縁か開いた蓋」と判断して落とす。既定 `0,0,100,70` に
ID-1 の札(85.6×54mm)なら占有率 0.66 で余裕。狭めるとこの門に当たる ——
それは「明るい地が無い」状態なので確かめようが無い。
⚠️ **「箱の中がどれだけ暗いか」では真偽を分けられない**（実測）: 細枠・写真なしの地味な札は
箱の中が 1.8% しか暗くならず、幅 20px の**偽の枠(8.1%)より薄い**。
⚠️ 「明るい画素の割合」の門は**一度書いて削除した** —— 変異させても 1 件も赤くならず、
面積の門に完全に覆われていた。落ちない門は飾りで、しかも誤った安心を作る。

🔴 **残る 2 件は第 2 便で**（弾窓を閉じても取り消されない／中止の通信失敗を成功と言う）。
どちらも弾窓の中に住んでおり、第 2 便はその弾窓ごと作り直すので、いま直すと二度作ることになる。

### 紙は「出た」ではなく「受け付けた」（2026-09-04・監査の D 組）

代理が送る `printed=true` の出どころは **IPP の Print-Job が成功したこと** ——
複合機が**受け付けた**という意味しか持たない。受け付けた後の紙切れ・紙詰まりは
この経路に返ってこないので、**紙が本当に出たかは系のどこにも無い**。

- **送る前に聞く**（`readPrinterReadiness`）: 複合機自身の申告 3 つだけを見る ——
  `printer-is-accepting-jobs=false` / `printer-state=5`(stopped) /
  `printer-state-reasons` の **`-error` 接尾辞**（RFC 8011 で「印刷を妨げている」重さ）。
  `-warning` / `-report` は見ない（インクが減っただけで身分証のコピーが出せなくなる）。
  属性を返さない機種は**通す** —— ここは印刷の門であって走査の門ではない。
- **断ったら Windows へ落とさない** —— 紙が出ないのは IPP の都合ではなく機械の状態。
- **監査の文面が言い切らない**（`markPaperCopyOnly`）: 「紙のコピーのみ（画像は保存していません
  ／複合機が印刷を受け付けた時点の記録・紙の実在は未確認）」。言い切ると、ファイルに紙が無いのに
  記録だけ在る状態を、人が見ても見抜けなくなる。
- 🔴 **ジョブの状態を追う（受け付けた後を見る）のは、複合機が現場に入って実測してから。**

### 証件の種別が入らない・消える 3 つの経路（2026-09-04・監査の D 組）

「何で本人確認したか」は古物営業法の帳簿が要求する一項。読み取りは値を返していたのに、
主档にも写しの行にも一度も入っていなかった（`ocr_json` を開かないと分からない＝数えられない）。

| 経路 | 直し方 |
|---|---|
| 読み取りが種別を捨てていた | `doc_type` も **sha256+PENDING の柵の中で**書く |
| 「コピー済にする」が種別を NULL で潰す | 種別を渡したときだけ書く（別の文にした） |
| 写し済の顧客に画像を足しても種別が空のまま | 印と種別を**別々に判断**（C 組の統合と同じ形） |

- **主档への書き込みは `try` の外**（`finally`）。中に入れると、そこで落ちた瞬間に外側の
  `catch (Throwable)` が拾い、**たった今 DONE にした行を FAILED へ落とす** ——
  読めていた氏名・住所ごと消え、利用者は「読めなかった」と受け取ってもう一度撮り直す（直らない）。
- 埋めるのは**空のときだけ**（`CustomerIdDocumentService.fillDocumentTypeIfBlank` が唯一の形。
  OCR 側はサービスを注入できない＝循環するので `static` で共有する）。
  ただし**人が明示的に選んだ種別は上書きしてよい** —— 機械の読みより人の申告が強い。
- 読み取りの返り値を**白名単で絞らない**（「運転免許証（旧姓併記）」のような実際の見え方のほうが
  役に立つ。長さは `clip` が抑え、おかしければ人が直せる）。
- 🔴 **「コピー済にする」は写し済みの顧客にも常に出ている**（`resolveIdDocumentActions` は隠さない）。
  無条件に `now()` を書いていたので、うっかり押した一手で**最初に写しを取った日**が今日へ飛んでいた。
  `save` と `markPaperCopyOnly` は既に守っていて、**ここだけ 3 つのうち 1 つ取り残されていた**。
- ⚠️ **人が種別を選び直す入口はまだ無い**（画面は表示のみ）。第 2 便で弾窓ごと作り直すので、
  そこで「コピー済にする」の隣へ置く —— 紙だけの便は読み取りが走らないので、
  種別が入る経路が他に無い。

### 読み取りが「読み取り中」のまま永久に止まる（2026-09-04・監査の D 組）

解析は executor の中でだけ生きている。**配布で再起動すると列も走行中も消え**、行は
`PENDING` のまま残る。終端へ落ちないので `ocr_error` も空 —— 画面には「読み取り中」だけが
出続け、誰にも気づけない。この repo は 1 日に 5 便出した日があるので稀な事故ではない。

- **停止時に 15 秒だけ待つ**（`IdDocumentAsyncConfig`）。無制限にすると列に 8 枚並んでいる日の
  配布が数分止まる。スレッドは **daemon** にして JVM を人質に取らせない。
  **待ちは事故を減らすだけで、直すのは掃除のほう。**
- **掃除**（`IdDocumentOcrService.sweepStalled`、5 分ごと・起動 1 分後から）。拾う根拠は 2 つ:
  ①**この JVM が起きる前**に作られた（後端は 1 台なので、握ったことが無い＝確実に取り残し。
  配布直後に即座に拾える）②15 分より古い。どちらも `inFlight`（この JVM が実際に握っている id の集合）
  で最終確認する。
- 🔴 **時間だけで判断してはいけない。** 単線の列に 8 枚並んでいる日、後ろの写しは何分も
  PENDING のまま順番を待つ。それを「止まっている」と読むと、同じ画像へ 2 回 API を投げる。
  `inFlight` は**再起動で空になる**ので、前の JVM が握ったまま落ちた写しは自動的に拾う側へ回る。
- 二重に投げても記録は壊れない（sha256+PENDING の柵で後から来たほうが 0 行更新で捨てられる）。
  無駄になるのは API 呼び出し 1 回ぶんだけ。
- 1 回の掃除は `SWEEP_BATCH=5` 件まで —— 現場の依頼を列から押し出さない。
- 開関 `app.id-document.ocr.sweep.enabled`（既定 ON）。

### 本人確認の記録が「日常操作で」消える 3 つの経路（2026-09-04・監査の C 組）

扫描の事故（別人の証件が入る）とは別に、**元は正しかった記録が後から消える**形が 3 つあった。
どれも重複顧客の掃除・顧客統合・住所の訂正という**毎日の操作**で起きる。

| 経路 | 直し方 | 唯一の出どころ |
|---|---|---|
| 顧客を消すと写しも監査も CASCADE で消える | **3 年間は削除を断る**（409） | `CustomerService.assertIdDocumentRetentionExpired()` |
| 統合が印だけ引き継ぎ、中身を旧行に置き去る | 住所・生年月日・証件番号も運ぶ | `CustomerMergeService.carryIdDocumentMark()` |
| 反映した証件番号が次の保存で NULL になる | **出口 1 か所で顧客档の欄名へ変換** | `IdDocumentDialog` の `onChanged` |

🔴 **削除は 403 ではなく 409。** ADMIN に権限が無いのではなく「まだ消せる状態ではない」。
403 だと「自分の権限が足りない」と読まれ、より強い権限を探しに行かせてしまう。
断る文面には**件数と代わりにできること（顧客統合）**を必ず入れる ——
「なぜか消せない」で終わると、人は API を直接叩くか DB を触りに行く。

⚠️ 削除の門は **`id_document_copied_at`（標記）と `customer_id_documents`（画像）の両方**を見る。
片方だけだと「標記を消して画像だけ残した行」か「紙のみで標記だけの行」のどちらかが素通りする。
`CustomerServiceTest` の変異試験でこの 2 条件が**それぞれ独立に効いている**ことを確認済み。

⚠️ 統合は**印と中身を別々に判断する**。統合先が既に印を持っていても、住所が空なら
統合元の住所は引き継ぐ。逆に、統合先に既にある値は**絶対に上書きしない**
（現役の顧客が自分の住所を持っているのは普通）。

🔴 **`appliedFields` は顧客档の欄名で弾窓の出口を出る。** OCR 側の `docNo` のまま返さない。
以前は生の payload を返しており、`CustomerManagement` は変換していたが
`CustomerDetailModal` は変換していなかった —— **同じ判断が 2 か所にあって片方だけ直っていた**
（この repo が繰り返し踏んでいる形）。変換を出口へ寄せたので、**受け取り側は展開するだけでよい**。
守りは `components/customer/idDocumentAppliedFields.guard.test.ts`（ソースを読んで固定する。
型が嘘だったのが原因なので、描画テストでは捕まえられない）。
⚠️ 替え玉（mock）で `appliedFields` を作るときは**本物の `ocrAppliedPatch()` を通す**。
手書きの形を置くと、契約が変わっても替え玉だけ古いまま緑になる。

⚠️ **API へ送る形と親へ渡す形は別物**: `applyOcr` の本文は OCR 側の欄名（`docNo`）で正しい。
`IdDocumentDialog.render.test.tsx` がこの区別を同じ 1 本の中で固定している。

