# camera-agent — 監視カメラ（大華 NVR）の常駐代理

方案: [docs/PLAN-nvr-camera-20261110.md](../docs/PLAN-nvr-camera-20261110.md)。事務所 Windows で大秤代理と同居する。標準ライブラリだけ（Python 3.9+）。

```
NVR 192.168.10.102 ─Digest─ camera-agent（事務所 Windows）─ LAN の HTTP :8790 ─ 店内 PC の Chrome（app.recycle-navi.co.jp）
                                   └ 写真はこの PC の盤だけ（30 日・上限つき）
```

## できること

| 仕事 | 中身 |
|---|---|
| 撮る | `snapshot.cgi` で静止画を取る（Digest）。JPEG でなければ捨てる。NVR の設定を変える口は持たない |
| 置く | `<日付>/<id>.jpg` ＋ `photos.db`。期限（既定 30 日）で消す。上限を超えたら古い順に消す。盤の空きが下限を切ったら**保存しない** |
| 配る | `GET /health`・`GET /photos?ref=slip:N&t=…`・`GET /photos/<id>.jpg?t=…`。CORS は許可した origin の完全一致、予検に `Access-Control-Allow-Private-Network: true` |
| 画面から撮る | `POST /photos?ref=&kind=&channel=&t=`（本文は任意の JSON メタ ≤4KB）。NVR が撮れなければ 503 と理由、盤が足りなければ 507。何も保存しない |
| 消す | `DELETE /photos/<id>.jpg?t=…` —— トークンに `"del":true`（後端が ADMIN にだけ付ける）が無ければ 403 |
| 守る | 閲覧トークン（後端 `GET /camera/view-token` が発行・HMAC・最長 15 分・見てよい伝票だけ）。トークンはログに書かない |

## 来車の写真（裁定 262〔仮番〕）

`camera_agent/yard.py`。入口（GATE）・大秤（WORK）の副码流を ffmpeg で ROI だけ 64×48 の灰色・4 枚/秒で読み、
入口は「車が入ってきた」、大秤は「動いて止まり、前の静止画と景色が変わった」で引き金を引く。
引いたら主码流（4K）から ROI を**原寸のまま**切って 2 枚（≤1MB・画質だけ落として収める）＋小図（≤24KB）を作り、
`/yard-agent/events`（`X-Yard-Key`）へ送る。ナンバーを読むのは後端（`app.yard.read.enabled`・既定は切）。
控えはこの機械の `photos/yard/日付/` に 30 日。1 台 1 時間の上限 `CAMERA_YARD_MAX_PER_HOUR`。
1 つの区に通道を `;` で何台でも書ける（`CAMERA_YARD_WORK=6:…;7:…`）。WORK は停まった時に 1 回、
停まったまま 60 秒後にもう 1 回撮り、景色が来る前に戻ったら（出て行った）撮らない。
同じ車の何回もの読みは後端が多数決でまとめる（地名・分類・かなは 2 回以上そろって初めて埋める・2026-11-23）。
心跳は通道ごとに別の agentId（後端の心跳は agent_id 1 つにカメラ 1 台）。
🔴 RTSP の URL に閲覧専用アカウントの暗証番号が入るので、ffmpeg の出力は `scrub()` を通してからログへ書く。

## 事務所 Windows への装着

[deploy/windows/WINDOWS-INSTALL-zh.md](deploy/windows/WINDOWS-INSTALL-zh.md)（大王が遠隔で装着・中国語）。店外からの中継（11-11）は
この PC が**外へ**繋いで後端の命令（PING / SNAPSHOT / READ_CONFIG / GOTO_PRESET / PTZ_MOVE / SET_PRESET / PLATE_LOOK だけ）を取りに行く。画像は後端のメモリに 5 分だけ。PLATE_LOOK は開単の画面の「看车牌」で、`CAMERA_LOOK` に書いた通道（主・補助）を 0.5 秒おき（2026-12-01 から・前は 2 秒）に数枚撮って返す（この PC には残さない・未設定なら断る）。

**後端から静かに変える（大王 2026-11-30「必须后台静默操作」）**: 撮る通道は後端の `YARD_LOOK_CAMERAS` が命令に載せて渡し、在ればこの PC の `CAMERA_LOOK` より優先する。撮る間隔も後端の `YARD_LOOK_GAP` が `gap=0.5` の形で載せられる（0.2〜5 秒・外れた値は命令ごと断る）。動きで撮るかは心跳の答えの `motionCapture`（後端 `YARD_MOTION_CAPTURE`）で切り替わる（false でも預置点への自動復帰は続く・答えに無ければ今のまま）。どちらもこの PC に入らずに変えられる。

## 2・6 号の向きを戻す（大王 2026-11-28 問答卡）

従業員が手で向きを変えても、車の来ない時間が 5 分続いたら預置点へ戻す（`camera_agent/home.py`）。
`CAMERA_HOME=2:1;6:1`（通道:預置点）。PTZ 専用アカウント（`CAMERA_NVR_PTZ_USER`）が要り、通道は GATE か WORK に書いてあること。
戻した直後 20 秒の動きは「向きが動いた」とみなして数えない。起動直後は 5 分後に 1 回戻す。
預置点そのものは中継の `PTZ_MOVE`（`向き:ミリ秒`・100〜3000ms・必ず止める）と `SNAPSHOT` で見ながら合わせ、`SET_PRESET` で保存する。
🔴 合わせ終わって保存するまでは `CAMERA_HOME` を空のまま（古い預置点へ戻されて合わせ直しになる）。

## 🔴 店内 PC ごとに 1 回だけ

Chrome が「ローカルネットワーク上のデバイスへのアクセス」を聞いてくる。**許可**を押す（11-10 実測: 押すまで要求は黙って保留される・押した後は画像も fetch も通る）。

## 本地で試す（実 NVR なし）

```bash
cd excel/scrap-metal-system/camera-agent
python3 -I -m unittest discover -s tests -t .     # 模擬 NVR（Digest）→ 抓拍 → 置き場 → LAN 配信
python3 -m camera_agent.sim_nvr --port 8099        # 模擬 NVR を単独で（sim / sim-pass）
```

## 実 NVR で試す（専用アカウントができてから）

`deploy/windows/camera-agent.env.example` を **camera-agent フォルダ直下の `camera-agent.env`** に写して埋め（別の場所に置くなら環境変数 `CAMERA_AGENT_ENV` にそのパス。同名の環境変数があればそちらが勝つ）、

```bash
python -m camera_agent.check --channel 4           # 繋がる・認証・静止画・盤の空き（何も保存しない）
python -m camera_agent.capture --channel 4 --ref test:manual
python -m camera_agent.agent                       # 常駐
```
