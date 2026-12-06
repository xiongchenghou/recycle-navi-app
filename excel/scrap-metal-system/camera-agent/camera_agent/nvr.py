"""大華 NVR の HTTP 口（Digest 認証）。設定を変える CGI（setConfig 等）は持たない。

云台は 預置点へ行く（GotoPreset）・短く回す（PTZ_MOVE・必ず止める）・預置点を保存する（SetPreset）の 3 つ
（GotoPreset は 11-11・残り 2 つは大王 11-28 問答卡「2・6 号を一番読める角度に調べて固定・没车 5 分で戻す」）。
どれも云台の権限が要るので、閲覧専用とは<b>別のアカウント</b>（CAMERA_NVR_PTZ_USER）で呼ぶ。
設定を読むのは Snap / Encode の 2 表だけ（抓拍の解像度を調べる・大王 11-11 卡答③「先只读查」）。

11-10 実測: snapshot.cgi / magicBox.cgi / mediaFileFind.cgi / ptz.cgi / eventManager.cgi はどれも 401 Digest を返す
（海康の /ISAPI は 404）。暗証番号は Config から受け取り、例外文・ログへ出さない。
"""
from __future__ import annotations

import urllib.error
import urllib.parse
import urllib.request

JPEG_SOI = b"\xff\xd8\xff"
MAX_SNAPSHOT_BYTES = 20 * 1024 * 1024
CONFIG_NAMES = ("Snap", "Encode")
# 短く回すときの向き（大華 ptz.cgi の code）。これ以外は送らない
MOVE_CODES = ("Up", "Down", "Left", "Right", "ZoomTele", "ZoomWide")
MOVE_MIN_MS, MOVE_MAX_MS = 100, 3000
MOVE_SPEED = 3          # 1〜8。網頁で回すと行き過ぎる（11-10）ので遅め


class NvrError(Exception):
    """NVR から取れなかった。code は画面の文言を決める（auth / unreachable / bad_image / http）"""

    def __init__(self, code: str, detail: str):
        super().__init__(f"{code}: {detail}")
        self.code = code
        self.detail = detail


class NvrClient:
    def __init__(self, base: str, user: str, password: str, timeout: float = 5.0):
        self.base = base.rstrip("/")
        self.timeout = timeout
        mgr = urllib.request.HTTPPasswordMgrWithDefaultRealm()
        mgr.add_password(None, self.base, user, password)
        self._opener = urllib.request.build_opener(urllib.request.HTTPDigestAuthHandler(mgr))

    def _get(self, path: str, params: dict[str, str | int]) -> bytes:
        url = f"{self.base}{path}?{urllib.parse.urlencode(params)}"
        try:
            with self._opener.open(url, timeout=self.timeout) as r:
                body = r.read(MAX_SNAPSHOT_BYTES + 1)
        except urllib.error.HTTPError as e:
            # 本文の無い HTTPError（Digest の再試行切れ等・fp=None）は 3.9 で close() が KeyError を投げる
            if getattr(e, "fp", None) is not None:
                e.close()
            if e.code == 401:
                raise NvrError("auth", "NVR が認証を拒否しました（専用アカウントの名前・暗証番号を確認）") from None
            raise NvrError("http", f"NVR が HTTP {e.code} を返しました") from None
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            reason = getattr(e, "reason", e)
            raise NvrError("unreachable", f"NVR に繋がりません（{type(reason).__name__}）") from None
        if len(body) > MAX_SNAPSHOT_BYTES:
            raise NvrError("bad_image", "応答が大きすぎます")
        return body

    def snapshot(self, channel: int) -> bytes:
        """その通道の今の静止画（JPEG）。JPEG でなければ捨てる（拾い直さない）"""
        if not 1 <= channel <= 64:
            raise ValueError(f"channel={channel}")
        body = self._get("/cgi-bin/snapshot.cgi", {"channel": channel})
        if not body.startswith(JPEG_SOI):
            raise NvrError("bad_image", "JPEG ではない応答でした")
        return body

    def read_config(self, name: str, channel: int) -> str:
        """getConfig で設定を<b>読むだけ</b>。その通道の行（table.<name>[通道-1].…）だけ返す"""
        if name not in CONFIG_NAMES:
            raise ValueError(f"name={name}")
        if not 1 <= channel <= 64:
            raise ValueError(f"channel={channel}")
        text = self._get("/cgi-bin/configManager.cgi", {"action": "getConfig", "name": name}).decode("utf-8", "replace")
        prefix = f"table.{name}[{channel - 1}]."
        lines = [ln.strip() for ln in text.splitlines() if ln.strip().startswith(prefix)]
        if not lines:
            raise NvrError("http", f"{name} の通道 {channel} の行がありません")
        return "\n".join(lines)

    def goto_preset(self, channel: int, preset: int) -> None:
        """預置点へ行く。NVR は受けると 'OK' を返す（11-10 実測・約 75ms）。乐橙の機は位置を回報しないので、着いたかは画面で見る"""
        if not 1 <= channel <= 64 or not 1 <= preset <= 16:
            raise ValueError(f"channel={channel} preset={preset}")
        body = self._get("/cgi-bin/ptz.cgi", {"action": "start", "channel": channel, "code": "GotoPreset",
                                              "arg1": 0, "arg2": preset, "arg3": 0})
        if body.decode("utf-8", "replace").strip() != "OK":
            raise NvrError("http", "NVR が OK を返しませんでした")

    def ptz_move(self, channel: int, code: str, ms: int, sleep=None) -> None:
        """code の向きへ ms だけ回して止める。止める指示は<b>始めが失敗しても必ず送る</b>（回りっぱなしにしない）"""
        import time
        if not 1 <= channel <= 64 or code not in MOVE_CODES or not MOVE_MIN_MS <= ms <= MOVE_MAX_MS:
            raise ValueError(f"channel={channel} code={code} ms={ms}")
        params = {"channel": channel, "code": code, "arg1": 0, "arg2": MOVE_SPEED, "arg3": 0}
        try:
            self._ok(self._get("/cgi-bin/ptz.cgi", {"action": "start", **params}))
            (sleep or time.sleep)(ms / 1000)
        finally:
            self._ok(self._get("/cgi-bin/ptz.cgi", {"action": "stop", **params}))

    def set_preset(self, channel: int, preset: int) -> None:
        """今の向きを預置点 preset として保存する（大王 11-28 許可・2・6 号の固定位置）"""
        if not 1 <= channel <= 64 or not 1 <= preset <= 16:
            raise ValueError(f"channel={channel} preset={preset}")
        self._ok(self._get("/cgi-bin/ptz.cgi", {"action": "start", "channel": channel, "code": "SetPreset",
                                                "arg1": 0, "arg2": preset, "arg3": 0}))

    @staticmethod
    def _ok(body: bytes) -> None:
        if body.decode("utf-8", "replace").strip() != "OK":
            raise NvrError("http", "NVR が OK を返しませんでした")

    def device_type(self) -> str:
        """疎通確認用（自己点検で使う）。例: 'type=DH-NVR4208-HDS2/H'"""
        return self._get("/cgi-bin/magicBox.cgi", {"action": "getDeviceType"}).decode("utf-8", "replace").strip()
