"""店外から店内の NVR を動かす中継（大王 11-11 問答卡「自家の程序が外へ繋ぐ・全部自家の接口」）。

この機械が**外へ**繋いで後端の命令を取りに行く（大秤代理と同じ長ポーリング）。路由器の口は開けない・第三方の遠隔ソフトは入れない。

    後端 /camera-agent/commands ──命令──> この機械 ──Digest──> NVR
    後端 /camera-agent/command-image <──JPEG── この機械   （後端はメモリに 5 分だけ置く・保存しない）

命令は白名単（SNAPSHOT / GOTO_PRESET / PTZ_MOVE / SET_PRESET / READ_CONFIG / PING / PLATE_LOOK・PTZ_MOVE と SET_PRESET は大王 11-28 問答卡）。後端も同じ白名単を持つが、ここでも独立に断る
（片方が漏れても NVR の設定は変わらない）。鍵（CAMERA_AGENT_KEY）はログに書かない。
"""
from __future__ import annotations

import http.client
import json
import re
import logging
import threading
import urllib.error
import urllib.parse
import urllib.request

from .nvr import CONFIG_NAMES, MOVE_CODES, MOVE_MAX_MS, MOVE_MIN_MS, NvrClient, NvrError

_MOVE_ARG = re.compile(r"([A-Za-z]+):(\d{1,4})")

log = logging.getLogger("camera_agent.relay")

COMMANDS = ("SNAPSHOT", "GOTO_PRESET", "PTZ_MOVE", "SET_PRESET", "READ_CONFIG", "PING", "PLATE_LOOK")
NO_CHANNEL = ("PING", "PLATE_LOOK")      # 通道を持たない命令（PLATE_LOOK の通道は引数＝後端の YARD_LOOK_CAMERAS、無ければこの機械の CAMERA_LOOK）
POLL_TIMEOUT = 30.0      # 後端は 20 秒で空の応答を返す
RETRY_WAIT = 5.0
MAX_DETAIL = 4000
# 通信の失敗。http.client.HTTPException（IncompleteRead 等＝頭だけ送って切られた）は OSError ではないので別に数える
NET_ERRORS = (urllib.error.URLError, OSError, ValueError, http.client.HTTPException)


class RelayApi:
    def __init__(self, base: str, key: str):
        self.base = base.rstrip("/")
        self._key = key

    def _send(self, path: str, data: bytes, ctype: str, timeout: float) -> dict:
        req = urllib.request.Request(self.base + path, data=data, method="POST",
                                     headers={"Content-Type": ctype, "X-Camera-Key": self._key})
        with urllib.request.urlopen(req, timeout=timeout) as res:
            raw = res.read()
        return json.loads(raw) if raw else {}

    def post_json(self, path: str, body: dict, timeout: float = 10.0) -> dict:
        return self._send(path, json.dumps(body).encode("utf-8"), "application/json", timeout)

    def post_image(self, cmd_id: str, jpeg: bytes, timeout: float = 60.0) -> dict:
        return self._send("/camera-agent/command-image?" + urllib.parse.urlencode({"id": cmd_id}), jpeg, "image/jpeg", timeout)

    def post_look_frame(self, look_id: str, channel: int, jpeg: bytes, timeout: float = 20.0) -> dict:
        return self._send("/camera-agent/look-frame?" + urllib.parse.urlencode({"id": look_id, "channel": channel}),
                          jpeg, "image/jpeg", timeout)


def execute(cmd: dict, nvr: NvrClient, ptz: NvrClient | None, look=None) -> tuple[bool, str, bytes | None]:
    """命令を 1 本実行する。戻り値は (成功か, 説明, JPEG)。白名単に無い命令・形の悪い引数は NVR に触る前に断る"""
    name = cmd.get("command")
    channel = cmd.get("channel")
    arg = cmd.get("arg")
    if name not in COMMANDS:
        return False, f"この代理は {name!r} を受け付けません", None
    if name not in NO_CHANNEL and not (isinstance(channel, int) and 1 <= channel <= 8):
        return False, "channel が正しくありません", None
    try:
        if name == "PING":
            return True, nvr.device_type(), None
        if name == "PLATE_LOOK":
            if look is None:
                return False, "看车牌が使えません（中継の設定がありません）", None
            return True, look.start(str(cmd.get("id")), arg if isinstance(arg, str) and arg.strip() else None), None
        if name == "SNAPSHOT":
            return True, "", nvr.snapshot(channel)
        if name == "READ_CONFIG":
            if arg not in CONFIG_NAMES:
                return False, "読める表は Snap / Encode だけです", None
            return True, nvr.read_config(arg, channel), None
        # 云台（GOTO_PRESET / PTZ_MOVE / SET_PRESET）
        if ptz is None:
            return False, "云台用アカウント（CAMERA_NVR_PTZ_USER）が未設定です", None
        if name == "PTZ_MOVE":
            m = _MOVE_ARG.fullmatch(arg) if isinstance(arg, str) else None
            if not m or m.group(1) not in MOVE_CODES or not MOVE_MIN_MS <= int(m.group(2)) <= MOVE_MAX_MS:
                return False, f"PTZ_MOVE の引数は「向き:ミリ秒」（向きは {'/'.join(MOVE_CODES)}・{MOVE_MIN_MS}〜{MOVE_MAX_MS}）", None
            ptz.ptz_move(channel, m.group(1), int(m.group(2)))
            return True, f"{m.group(1)} へ {m.group(2)}ms 回して止めました（向きは SNAPSHOT で見る）", None
        if not (isinstance(arg, str) and arg.isdigit() and 1 <= int(arg) <= 16):
            return False, "預置点の番号が正しくありません", None
        if name == "SET_PRESET":
            ptz.set_preset(channel, int(arg))
            return True, f"今の向きを預置点 {arg} に保存しました", None
        ptz.goto_preset(channel, int(arg))
        return True, f"預置点 {arg} へ向かう指示を送りました（着いたかは SNAPSHOT で見る）", None
    except NvrError as e:
        return False, e.detail, None
    except ValueError as e:
        return False, f"引数が正しくありません（{e}）", None


class RelayLoop:
    def __init__(self, api: RelayApi, nvr: NvrClient, ptz: NvrClient | None, look=None):
        self.api, self.nvr, self.ptz, self.look = api, nvr, ptz, look
        self.stop = threading.Event()
        self._last_error: str | None = None

    def _note(self, msg: str) -> None:
        # 同じ失敗を 20 秒ごとに書き続けない
        if msg != self._last_error:
            log.warning(msg)
            self._last_error = msg

    def once(self) -> bool:
        """命令を 1 回取りに行き、あれば実行して返す。取れれば True（空の応答も True）"""
        try:
            work = self.api.post_json("/camera-agent/commands", {}, timeout=POLL_TIMEOUT)
        except urllib.error.HTTPError as e:
            if getattr(e, "fp", None) is not None:
                e.close()
            self._note(f"命令を取れません: HTTP {e.code}（403 なら CAMERA_AGENT_KEY が後端と違う）")
            return False
        except NET_ERRORS as e:
            self._note(f"命令を取れません: {type(e).__name__}")
            return False
        if self._last_error:
            log.info("後端へ繋がりました")
            self._last_error = None
        cmd = (work or {}).get("command")
        if not cmd:
            return True
        ok, detail, jpeg = execute(cmd, self.nvr, self.ptz, self.look)
        log.info("命令 %s ch=%s arg=%s → %s", cmd.get("command"), cmd.get("channel"), cmd.get("arg"), "成功" if ok else "失敗")
        try:
            if ok and jpeg is not None:
                self.api.post_image(str(cmd.get("id")), jpeg)
            else:
                self.api.post_json("/camera-agent/command-result",
                                   {"id": cmd.get("id"), "ok": ok, "detail": (detail or "")[:MAX_DETAIL]})
        except NET_ERRORS as e:
            self._note(f"結果を返せません: {type(e).__name__}")
        return True

    def run(self) -> None:
        # 中継の糸は 1 本だけで、外の再起動の輪（run-camera-agent.ps1）は代理ごと落ちたときしか回らない。
        # 想定外の例外でもこの糸を終わらせない（終わると以後の命令が全部 TIMEOUT になる）
        while not self.stop.is_set():
            try:
                fine = self.once()
            except Exception as e:  # noqa: BLE001
                log.exception("中継で想定外の失敗（続けます）: %s", type(e).__name__)
                fine = False
            if not fine:
                self.stop.wait(RETRY_WAIT)

    def start(self) -> threading.Thread:
        t = threading.Thread(target=self.run, daemon=True, name="camera-relay")
        t.start()
        return t
