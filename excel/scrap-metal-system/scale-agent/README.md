# scale-agent — 秤の常駐エージェント（樹莓派）

2.5 方案 v1（大王 2026-10-24）の ② 樹莓派の程序 と ③ 模擬秤。標準ライブラリだけ（pyserial も不要・Python 3.9+）。

```
小秤 耀華 XK3190-A12+(E) ─RS232─ 樹莓派（秤の横）────┐
大秤 日本製衡所 NU-01A   ─RS232─ 樹莓派（事務所）────┴─HTTPS→ api.recycle-navi.co.jp /scale-agent/*
```

1 つのプログラムで秤を何台でも読める（`SCALES=small,truck`・1 台に 1 本のシリアル）。秤ごとに糸が別なので、
片方のシリアルが抜けても、もう片方は止まらない。秤が離れているので現場は 2 台の機械に 1 台ずつの予定（方案 §4.2b）。

## 何をするか

| 仕事 | 中身 |
|---|---|
| 読む | 帧から重量を取る。形は秤ごとに設定（下表）。形に合わない欠片は捨てる（拾い直さない） |
| 安定 | 耀華は印が無いので同じ値が 1 秒続いたら安定。NU-01A は印が S のまま同じ値が 2 秒続いたら安定（印の間も値が動くため） |
| 送る | 値か安定が変わったら（最多 5 回/秒）＋ 1 秒ごとの心跳。**秤が 2 秒黙ったら送らない**（古い値を今の値として出さない → 画面は 5 秒で「未接続」） |
| 命令 | 風袋引（T）・ゼロ（Z）を長ポーリングで取り、`SCALE_<秤>_CMD_TARE/ZERO` の字を秤へ送る。字が未設定なら「コマンド未設定」で失敗を返す（勝手に別の手段へ切り替えない） |

サーバ側の開関（`scale_settings`・既定 OFF）が閉じていれば、このプログラムが動いていても画面と記録には何も出ない。
切り下げ単位（小秤 0.5kg・大秤は未決定）もサーバの設定で、ここでは丸めない（生の値を送る）。

## 設定（`/etc/scale-agent.env`・見本は `deploy/scale-agent.env.example`）

共通: `SCALE_API_BASE` / `SCALE_AGENT_KEY`（必須・この機械にだけ置く）/ `SCALE_AGENT_ID` / `SCALES`（既定 `small`）

秤ごと（`<秤>` は `SMALL` か `TRUCK`）:

| 名前 | 既定 | 中身 |
|---|---|---|
| `SCALE_<秤>_PORT` | （必須） | `/dev/ttyUSB0` など。2 台が同じ口を指すと起動しない |
| `SCALE_<秤>_BAUD` | 1200 | 1200 / 2400 / 4800 / 9600 / 19200 / 38400 / 57600 |
| `SCALE_<秤>_DATA_BITS` | 8 | 7 / 8 |
| `SCALE_<秤>_PARITY` | N | N / E / O |
| `SCALE_<秤>_STOP_BITS` | 1 | 1 / 2 |
| `SCALE_<秤>_FORMAT` | yaohua | `yaohua`（`wn000.000kg`・印なし）/ `nu01a`（大秤の実機の形・BCC を確かめる）/ `pattern`（下の正規表現） |
| `SCALE_<秤>_FRAME_REGEX` | | `pattern` のとき必須。名前付きの組 `value`（必須）・`sign`・`stable` |
| `SCALE_<秤>_STABLE_TOKEN` | | `stable` の組がこの字なら安定（例 `ST`） |
| `SCALE_<秤>_CMD_TARE` / `_CMD_ZERO` | | 秤へ送る字（`\r\n` のような書き方可） |
| `SCALE_<秤>_RECORD` | | 生の帧を録るファイル（時刻と 16 進） |

設定の誤り（知らない速度・正規表現の書き損じ・`value` の組が無い 等）は**起動時に止める**（動いてから黙って 0 件にしない）。

## 本地で試す（真秤なし）

```bash
cd excel/scrap-metal-system/scale-agent
python3 -I -m unittest discover -s tests -t .        # 37 件（模擬秤→エージェントの往復・2 台同時を含む）
python3 -m scale_agent.sim_scale                       # 1 行目に SCALE_PORT=/dev/ttys00N が出る（耀華の形）
python3 -m scale_agent.sim_scale --format flagged      # 安定の印つきの仮の形（ST,+000128.4kg）
python3 -m scale_agent.sim_scale --format nu01a --rate 5   # 大秤 NU-01A の実機の形
SCALE_SMALL_PORT=/dev/ttys00N SCALE_SMALL_CMD_TARE='T\r\n' python3 -m scale_agent.agent --dry-run   # 送る中身を画面へ
```

本地の後端へ実際に送るときは `SCALE_API_BASE=http://localhost:8080/api SCALE_AGENT_KEY=…`（後端も同じ鍵を `SCALE_AGENT_KEY` で起動）。

## 樹莓派へ入れる

1. `sudo useradd -r -G dialout scale && sudo mkdir -p /opt/scale-agent /var/lib/scale-agent && sudo chown scale /var/lib/scale-agent`
2. `scale_agent/` を `/opt/scale-agent/` へ写す
3. `deploy/scale-agent.env.example` を `/etc/scale-agent.env` に写して鍵を書く（`sudo chmod 600`）
4. `deploy/scale-agent.service` を `/etc/systemd/system/` へ → `sudo systemctl enable --now scale-agent`
5. 停電に備えて SD を読み取り専用に: `sudo raspi-config nonint enable_overlayfs`（録りをするときは外す）

## 大秤 NU-01A の事実（2026-11-06 実機）

- 線: ELECOM UC-SGT1（PL2303 系・VID 056E / PID 5004）。Linux は `pl2303` ドライバの表に在り `/dev/ttyUSB0`（kernel master で確認・樹莓派の実機は未確認）。macOS は `/dev/cu.*` が出ない
- 9600 7E1。秤が 2〜5 帧/秒で送り続ける。こちらからは 1 字も送らない（`CMD_TARE/ZERO` は設定しない）
- 帧: `STX 01 状態2字 符号 数字5桁 ETX BCC CR LF`。BCC は STX の次から ETX まで（含む）の XOR。録りは `tests/fixtures/nu01a-20261106.txt`
- 見た状態は SZ/MZ/SN/MN だけ。1 字目 S=安定・M=変化、2 字目 Z=零付近・N=それ以外、kg 単位は**推定**（別冊が手元に無い）。頭が 01 でない帧・知らない状態・BCC 違いは捨て、1 分に 1 行ログへ出す
- 🔴 開関を入れる前に、読数と仪表の表示を実車で突き合わせる

### 事務所 Windows（本線）

`SCALE_TRUCK_PORT=auto`（`scale_agent/win_serial.py`・標準ライブラリだけ）。`auto`／`COM3` のどちらでも、線の口が見つからない・15 秒読めないと秤の線（ELECOM の USB 身分）の COM 口を聞いて探し直す。線でない口（主板の COM1 など）は env に書いたときだけ試す（`scale_agent/port_finder.py`・USB の差し口を替えて COM3→COM4 になった 11-09 の事故から。秤へは何も送らない）。入れ方は [deploy/windows/WINDOWS-INSTALL-zh.md](deploy/windows/WINDOWS-INSTALL-zh.md)。Linux は kernel の pl2303 に 056E:5004 が載っているので `/dev/ttyUSB0` で開ける。

### Mac で実線を読む（開発用）

`brew install libusb` の上で `SCALE_TRUCK_PORT=usb:pl2303`（受信だけ・`scale_agent/usb_pl2303.py`）。Chrome の読数頁など別のプログラムが線を掴んでいる間は開けない。

```bash
SCALE_AGENT_KEY=x SCALES=truck SCALE_TRUCK_PORT=usb:pl2303 SCALE_TRUCK_BAUD=9600 SCALE_TRUCK_DATA_BITS=7 \
SCALE_TRUCK_PARITY=E SCALE_TRUCK_FORMAT=nu01a python3 -m scale_agent.agent --dry-run
```

## 現場で先に確かめること（方案 §5）

- 小秤 第 1 步：`SCALE_SMALL_RECORD` を付けて 1 日録り、帧の頭・区切り・帧率・安定の判定を確かめる（違えば `frames.py` の `YAOHUA` を直す）
- 小秤 第 2 步：非営業時間に T/Z を試す。耀華の説明書では **P5=4（指令方式）で R（読む）・T（風袋）・Z（ゼロ）**。
  いまの P5=6（大屏＋RS232 の連続送信）で命令が効くかは未確認 —— ここで決める（効かなければ、秤本体で風袋引せず系統で計算する案 v5 ⑤）
- 大秤：「PC用RS-232Cインターフェイス〔PCI〕」が付いたら、別冊「NU-01A周辺機器取扱説明書」の帧の形を `FORMAT=pattern` の正規表現へ写す
  （コードは変えない）。速度等も板の設定に合わせる
