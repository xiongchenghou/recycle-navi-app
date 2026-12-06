"""秤の常駐エージェント本体（方案 v1 §4.3）。

- 1 つの機械で秤を何台でも（1 台に 1 本のシリアル・それぞれ source を持つ。SCALES=small,truck）
- 帧を読み続け、値と「安定」（秤の印、無ければ約 1 秒同じ値）を持つ
- 値か安定が変わったら送る（最多 5 回/秒）。変わらなくても 1 秒ごとに心跳（同じ値）を送る
- 🔴 秤から 2 秒帧が来なければ送るのを止める（古い値を「今の値」として送り続けない）→ サーバは 5 秒で「未接続」
- 風袋引／ゼロ の命令を長ポーリングで取り、秤へ送って結果を返す（送る字は設定。未設定なら「コマンド未設定」で失敗を返す）

設定は環境変数（deploy/scale-agent.env.example）。鍵はこの機械の env にだけ置き、仓库に入れない。
"""
from __future__ import annotations

import argparse
import json
import os
import re
import socket
import sqlite3
import sys
import threading
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from decimal import Decimal

from .frames import Frame, FrameParser, Nu01aParser, make_parser
from . import port_finder
from .journal import Journal
from .serial_port import SerialParams, open_port
from .stability import STABLE_SECONDS, StabilityTracker

MIN_SEND_INTERVAL = 0.2   # 最多 5 回/秒
HEARTBEAT_INTERVAL = 1.0  # サーバの「2 秒以内」判定より短く
FRAME_SILENCE = 2.0       # この秒数帧が無ければ送らない
COMMAND_ANSWER_TIMEOUT = 2.5
REJECT_LOG_INTERVAL = 60.0  # 捨てた帧のログは 1 分に 1 行まで
PORT_SILENCE = 15.0       # 探して決めた口から読める帧がこの秒数来なければ、線が替わったと見て探し直す
SEARCH_RETRY = 5.0        # 見つからなかったら、この秒数おいて探し直す
PORT_STATUS_INTERVAL = 10.0  # 口が無い・探している間は、この間隔でサーバへ知らせる（画面の言い方を替える）
# 見つからない間の「探します」は同じ文なら 10 分に 1 行まで（夜に秤の電源を切ると約 8 秒ごとに出て、
# 追記するだけの scale-agent.log が一晩で数千行になる・#1472 の A 意見 5）。探す間隔そのものは変えない（朝すぐ繋がる）
SEARCH_LOG_INTERVAL = 600.0


SOURCES = ("small", "truck")


def _unescape(v: str) -> bytes:
    return v.encode("latin-1").decode("unicode_escape").encode("latin-1")


@dataclass
class ScaleConfig:
    """1 台の秤（1 本のシリアル）。設定は SCALE_<SMALL|TRUCK>_*"""
    source: str
    port: str
    serial: SerialParams
    fmt: str
    frame_regex: str | None
    stable_token: str | None
    cmd_tare: bytes | None
    cmd_zero: bytes | None
    record: str | None

    def parser(self) -> FrameParser | Nu01aParser:
        return make_parser(self.fmt, self.frame_regex, self.stable_token)

    @staticmethod
    def from_env(source: str, env) -> "ScaleConfig":
        pre = f"SCALE_{source.upper()}_"

        def get(name: str, default: str = "") -> str:
            return env.get(pre + name, default).strip()

        def cmd(name: str) -> bytes | None:
            v = env.get(pre + name, "")
            return _unescape(v) if v else None

        try:
            serial = SerialParams(
                baud=int(get("BAUD", "1200")),
                data_bits=int(get("DATA_BITS", "8")),
                parity=get("PARITY", "N").upper(),
                stop_bits=int(get("STOP_BITS", "1")),
            )
            serial.validate()
        except ValueError as e:
            raise SystemExit(f"{pre}*: {e}")
        port = get("PORT")
        if not port:
            raise SystemExit(f"{pre}PORT が空です（例 /dev/ttyUSB0）")
        cfg = ScaleConfig(
            source=source,
            port=port,
            serial=serial,
            fmt=get("FORMAT", "yaohua"),
            frame_regex=env.get(pre + "FRAME_REGEX") or None,
            stable_token=env.get(pre + "STABLE_TOKEN") or None,
            cmd_tare=cmd("CMD_TARE"),
            cmd_zero=cmd("CMD_ZERO"),
            record=get("RECORD") or None,
        )
        try:
            cfg.parser()  # 形式・正規表現の誤りは起動時に止める（動いてから黙って 0 件にしない）
        except (ValueError, re.error) as e:
            raise SystemExit(f"{pre}FORMAT: {e}")
        return cfg


@dataclass
class Config:
    api_base: str
    key: str
    agent_id: str
    scales: list[ScaleConfig]
    history_db: str | None = None

    @staticmethod
    def from_env(env=os.environ) -> "Config":
        key = env.get("SCALE_AGENT_KEY", "")
        if not key:
            raise SystemExit("SCALE_AGENT_KEY が空です（EC2 の .env と同じ鍵を、この機械の env にだけ置く）")
        names = [n.strip() for n in env.get("SCALES", "small").split(",") if n.strip()]
        if not names:
            raise SystemExit("SCALES が空です（small / truck / small,truck）")
        for n in names:
            if n not in SOURCES:
                raise SystemExit(f"SCALES の {n} は small か truck")
        if len(set(names)) != len(names):
            raise SystemExit("SCALES に同じ秤が 2 回あります")
        scales = [ScaleConfig.from_env(n, env) for n in names]
        ports = [s.port for s in scales]
        if len(set(ports)) != len(ports):
            raise SystemExit("2 台の秤が同じシリアルを指しています（1 台に 1 本）")
        return Config(
            api_base=env.get("SCALE_API_BASE", "https://api.recycle-navi.co.jp/api").rstrip("/"),
            key=key,
            agent_id=env.get("SCALE_AGENT_ID", socket.gethostname()),
            scales=scales,
            history_db=env.get("SCALE_HISTORY_DB", "").strip() or None,
        )


class Api:
    def __init__(self, cfg: Config) -> None:
        self.cfg = cfg

    def post(self, path: str, body: dict, timeout: float = 5.0) -> dict:
        req = urllib.request.Request(
            self.cfg.api_base + path,
            data=json.dumps(body).encode("utf-8"),
            headers={"Content-Type": "application/json", "X-Scale-Key": self.cfg.key},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=timeout) as res:
            raw = res.read()
            return json.loads(raw) if raw else {}


class SharedState:
    """読む側と送る側が共有する今の姿"""

    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.value: Decimal | None = None
        self.stable = False
        self.last_frame_at = 0.0


def decide_send(now: float, current: tuple, last_sent: tuple | None, last_sent_at: float) -> bool:
    """送るか。current/last_sent は (値, 安定)。変化は 0.2 秒に 1 回まで、変化が無ければ 1 秒ごとの心跳"""
    elapsed = now - last_sent_at + 1e-9  # 浮動小数の 0.19999… を 0.2 と見る
    if current != last_sent:
        return elapsed >= MIN_SEND_INTERVAL
    return elapsed >= HEARTBEAT_INTERVAL


def fresh(now: float, last_frame_at: float) -> bool:
    return last_frame_at > 0 and now - last_frame_at <= FRAME_SILENCE


class ScaleWorker:
    """1 台の秤を受け持つ（読む・送る・命令の 3 本の糸）。秤どうしは何も共有しない
    —— 片方のシリアルが抜けても、もう片方は止まらない"""

    def __init__(self, scale: ScaleConfig, agent_id: str, api, stop: threading.Event, clock, log, journal=None,
                 finder=None, claimed=None) -> None:
        self.journal = journal
        # 口を自分で探すか（Windows の COM／auto）。finder は試験で差し替える
        if finder is None and port_finder.is_searchable(scale.port) and port_finder._winreg() is not None:
            finder = port_finder.find
        if finder is None and scale.port.lower() == port_finder.AUTO:
            raise SystemExit(f"[{scale.source}] PORT=auto は Windows でしか使えません")
        self.finder = finder
        self.claimed = claimed if claimed is not None else {}  # 他の秤が開いている口（探さない）
        self.port_name: str | None = None
        self.port_state = "SEARCHING" if finder else "FIXED"
        self.port_state_lock = threading.Lock()
        self.port_state_changed = finder is not None  # 起動直後の「探しています」も知らせる
        self.last_good_at = 0.0
        self._search_log_last: str | None = None  # 直前に出した「探します」の文
        self._search_log_at = 0.0
        self._search_log_skipped = 0
        self.scale = scale
        self.agent_id = agent_id
        self.api = api
        self.stop = stop
        self.clock = clock
        self.log = lambda msg: log(f"[{scale.source}] {msg}")
        self.state = SharedState()
        self.fd = None  # 開いている口（serial_port.open_port）
        self.fd_lock = threading.Lock()
        self._record = open(scale.record, "ab") if scale.record else None

    # ── 読む ──
    def read_loop(self) -> None:
        parser = self.scale.parser()
        tracker = StabilityTracker(parser.stable_seconds or STABLE_SECONDS)
        rejected_seen, rejected_logged_at = 0, -REJECT_LOG_INTERVAL
        while not self.stop.is_set():
            try:
                if self.fd is None:
                    if self.finder is not None:
                        if not self._search():
                            self.stop.wait(SEARCH_RETRY)
                            continue
                    else:
                        self.fd = open_port(self.scale.port, self.scale.serial)
                        self.log(f"シリアルを開きました {self.scale.port} {self.scale.serial.label()}")
                data = self.fd.read(256)
            except OSError as e:
                self.log(f"シリアルを読めません: {e}（{'探し直す' if self.finder else '2 秒後にやり直す'}）")
                self._close_fd()
                if self.finder is None:
                    self.stop.wait(2)
                continue
            if self.finder is not None and self.clock() - self.last_good_at > PORT_SILENCE:
                self.log(f"{self.port_name} から {PORT_SILENCE:.0f} 秒読める帧が来ません。線の口が替わったかもしれないので探し直します")
                self._close_fd()
                continue
            if not data:
                continue
            if self._record:
                self._record.write(f"{time.time():.3f} ".encode() + data.hex().encode() + b"\n")
                self._record.flush()
            now = self.clock()
            for f in parser.feed(data):
                self.last_good_at = now
                stable = judge_stable(f, tracker, now)
                with self.state.lock:
                    self.state.value, self.state.stable, self.state.last_frame_at = f.value, stable, now
                if self.journal:
                    self.journal.observe(self.scale.source, f.value, stable)
            rejected = getattr(parser, "rejected", 0)
            if rejected != rejected_seen and now - rejected_logged_at >= REJECT_LOG_INTERVAL:
                self.log(f"帧を捨てました 累計 {rejected} 件（最後の中身 {parser.last_rejected!r}）")
                rejected_seen, rejected_logged_at = rejected, now

    def _search(self) -> bool:
        """秤の口を探して開く。見つかれば True"""
        self._set_port_state("SEARCHING")
        others = [n for src, n in self.claimed.items() if src != self.scale.source and n]
        name, fd = self.finder(self.scale.port, self.scale.serial, self.scale.parser, open_port,
                               exclude=others, clock=self.clock, log=self._search_log)
        if fd is None:
            self._set_port_state("NOT_FOUND")
            return False
        self._search_log_last, self._search_log_skipped = None, 0  # 見つかったら次に探すときは最初の 1 行から出す
        with self.fd_lock:
            self.fd = fd
        if name != self.port_name:
            self.log(f"秤の線を {name} で見つけました {self.scale.serial.label()}"
                     + (f"（前は {self.port_name}）" if self.port_name else ""))
        self.port_name = name
        self.claimed[self.scale.source] = name
        self.last_good_at = self.clock()
        self._set_port_state("CONNECTED")
        return True

    def _search_log(self, msg: str) -> None:
        """探す途中のログ。前と同じ文が SEARCH_LOG_INTERVAL 以内なら出さず数えるだけ（試す順が変われば文が変わるのですぐ出る）"""
        now = self.clock()
        if msg == self._search_log_last and now - self._search_log_at < SEARCH_LOG_INTERVAL:
            self._search_log_skipped += 1
            return
        repeated = msg == self._search_log_last and self._search_log_skipped
        self.log(msg + (f"（同じ行を {self._search_log_skipped} 回省きました・その間見つかっていません）" if repeated else ""))
        self._search_log_last, self._search_log_at, self._search_log_skipped = msg, now, 0

    def _set_port_state(self, state: str) -> None:
        with self.port_state_lock:
            if state != self.port_state:
                self.port_state = state
                self.port_state_changed = True

    def _close_fd(self) -> None:
        with self.fd_lock:
            if self.fd is not None:
                try:
                    self.fd.close()
                except OSError:
                    pass
                self.fd = None
        self.claimed.pop(self.scale.source, None)

    # ── 送る ──
    def send_loop(self) -> None:
        last_sent: tuple | None = None
        last_sent_at = 0.0
        status_at = -PORT_STATUS_INTERVAL
        while not self.stop.is_set():
            now = self.clock()
            status_at = self.report_port_state(now, status_at)
            with self.state.lock:
                value, stable, at = self.state.value, self.state.stable, self.state.last_frame_at
            if value is not None and fresh(now, at) and decide_send(now, (value, stable), last_sent, last_sent_at):
                try:
                    body = {"source": self.scale.source, "value": str(value), "stable": stable, "agentId": self.agent_id}
                    if self.journal and self.journal.store.writable:  # 控えへ書けない間はサーバに記録してもらう
                        body["journaled"] = True  # 記録はこちらが送る。サーバは同じ車を二重に畳まない
                    self.api.post("/scale-agent/reading", body)
                    last_sent, last_sent_at = (value, stable), now
                    sd_notify(b"WATCHDOG=1")
                except (urllib.error.URLError, OSError, ValueError) as e:
                    self.log(f"送れません: {e}")
                    last_sent_at = now  # 失敗しても 0.2 秒は空ける（網が落ちている間に叩き続けない）
            self.stop.wait(0.05)

    def report_port_state(self, now: float, last_at: float) -> float:
        """口を探している・見つからない間はサーバへ知らせる（開単頁が「未接続」でなく理由を言える）。
        変わった時はすぐ、無い間は 10 秒ごと。古いサーバ（端点が無い）でも読むのは止めない"""
        if self.finder is None:
            return last_at
        with self.port_state_lock:
            state, changed = self.port_state, self.port_state_changed
            self.port_state_changed = False
        if not changed and (state == "CONNECTED" or now - last_at < PORT_STATUS_INTERVAL):
            return last_at
        body = {"source": self.scale.source, "state": state, "port": self.port_name, "agentId": self.agent_id}
        try:
            self.api.post("/scale-agent/port-status", body)
        except (urllib.error.URLError, OSError, ValueError) as e:
            if changed:
                self.log(f"口の状態を知らせられません: {e}")
        return now

    # ── 命令 ──
    def command_loop(self) -> None:
        while not self.stop.is_set():
            try:
                work = self.api.post("/scale-agent/commands", {"source": self.scale.source}, timeout=25)
            except (urllib.error.URLError, OSError, ValueError) as e:
                self.log(f"命令を取れません: {e}")
                self.stop.wait(2)
                continue
            cmd = (work or {}).get("command")
            if not cmd:
                continue
            ok, detail = self.execute(cmd.get("command"))
            try:
                self.api.post("/scale-agent/command-result", {"id": cmd.get("id"), "ok": ok, "detail": detail})
            except (urllib.error.URLError, OSError, ValueError) as e:
                self.log(f"命令の結果を返せません: {e}")

    def execute(self, command: str | None) -> tuple[bool, str]:
        payload = {"T": self.scale.cmd_tare, "Z": self.scale.cmd_zero}.get(command or "")
        if payload is None:
            return False, "コマンド未設定"
        with self.fd_lock:
            if self.fd is None:
                return False, "シリアル未接続"
            try:
                self.fd.write(payload)
            except OSError as e:
                return False, f"送信失敗: {e}"
        return True, "送信済み"

    def threads(self) -> list[threading.Thread]:
        return [threading.Thread(target=f, daemon=True, name=f"{self.scale.source}-{f.__name__}")
                for f in (self.read_loop, self.send_loop, self.command_loop)]


def judge_stable(frame: Frame, tracker: StabilityTracker, now: float) -> bool:
    """秤が安定の印を出すならそれを使う。出さないなら約 1 秒同じ値で決める（耀華）。
    NU-01A は印の間も値が動くので、印が続いたまま同じ値が続くことも要る（frames.NU01A_HOLD_SECONDS）"""
    if frame.needs_hold:
        if not frame.stable:
            tracker.reset()
            return False
        return tracker.update(frame.value, now)
    if frame.stable is not None:
        return frame.stable
    return tracker.update(frame.value, now)


def open_journal(cfg: Config, api, log):
    """控えが開けなくても読数は送る（営業を止めない）。その場合サーバが従来どおり畳む"""
    if not cfg.history_db:
        return None
    try:
        journal = Journal(cfg.history_db, cfg.agent_id, api, log)
    except (sqlite3.Error, OSError) as e:
        log(f"秤の控えを開けません {cfg.history_db}: {e}（控えなしで続けます）")
        return None
    log(f"秤の控え: {cfg.history_db}")
    return journal


class Agent:
    def __init__(self, cfg: Config, api=None, clock=time.monotonic, log=print) -> None:
        self.cfg = cfg
        self.api = api or Api(cfg)
        self.stop = threading.Event()
        self.journal = open_journal(cfg, self.api, log)
        claimed: dict[str, str] = {s.source: s.port for s in cfg.scales if not port_finder.is_searchable(s.port)}
        self.workers = [ScaleWorker(s, cfg.agent_id, self.api, self.stop, clock, log, self.journal, claimed=claimed)
                        for s in cfg.scales]

    def worker(self, source: str) -> ScaleWorker:
        return next(w for w in self.workers if w.scale.source == source)

    def run(self) -> None:
        threads = [t for w in self.workers for t in w.threads()]
        if self.journal:
            threads += self.journal.threads()
        for t in threads:
            t.start()
        sd_notify(b"READY=1")
        try:
            while not self.stop.is_set():
                self.stop.wait(1)
        except KeyboardInterrupt:
            self.stop.set()


def sd_notify(msg: bytes) -> None:
    """systemd の看門狗へ合図（NOTIFY_SOCKET が無ければ何もしない）"""
    addr = os.environ.get("NOTIFY_SOCKET")
    if not addr:
        return
    if addr.startswith("@"):
        addr = "\0" + addr[1:]
    try:
        with socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM) as s:
            s.sendto(msg, addr)
    except OSError:
        pass


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(description="秤の常駐エージェント")
    p.add_argument("--dry-run", action="store_true", help="サーバへ送らず標準出力へ出す（鍵が無くても動く）")
    args = p.parse_args(argv)
    env = dict(os.environ)
    if args.dry_run:
        env.setdefault("SCALE_AGENT_KEY", "dry-run")
    cfg = Config.from_env(env)
    api = DryRunApi() if args.dry_run else None
    Agent(cfg, api=api).run()


class DryRunApi:
    def post(self, path: str, body: dict, timeout: float = 5.0) -> dict:
        if path == "/scale-agent/commands":
            time.sleep(timeout)
            return {"command": None}
        print(path, json.dumps(body, ensure_ascii=False), flush=True)
        return {}


if __name__ == "__main__":
    main(sys.argv[1:])
