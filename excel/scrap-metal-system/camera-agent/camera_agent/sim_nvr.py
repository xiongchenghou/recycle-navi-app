"""模擬 NVR（試験用）。大華と同じく Digest（MD5・qop=auth）で守り、snapshot.cgi・magicBox.cgi・
configManager.cgi（getConfig だけ）・ptz.cgi（GotoPreset・短く回す start/stop・SetPreset）に答える。設定を変える要求は 400 で数える。

`python -m camera_agent.sim_nvr --port 8099` で起動。名前と暗証番号は試験用の固定値（sim / sim-pass）。
"""
from __future__ import annotations

import argparse
import hashlib
import re
import secrets
import threading
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

REALM = "Login to SIMNVR"
SIM_USER = "sim"
SIM_PASS = "sim-pass"


def fake_jpeg(channel: int, n: int) -> bytes:
    """JPEG の頭と尾を持つ偽の画像（中身は通道と通番）。画素は無い"""
    return b"\xff\xd8\xff\xe0" + f"SIM ch{channel} #{n}".encode() + b"\x00" * 64 + b"\xff\xd9"


def _h(s: str) -> str:
    return hashlib.md5(s.encode()).hexdigest()


class SimNvr:
    def __init__(self, port: int = 0, user: str = SIM_USER, password: str = SIM_PASS, channels=(1, 2, 3, 4)):
        self.user, self.password, self.channels = user, password, set(channels)
        self.count = 0
        self.fail_next: str | None = None   # "500" / "html" で次の 1 回を壊す
        self.presets: list[tuple[int, int]] = []   # GotoPreset を受けた (通道, 番号)
        self.ptz_calls: list[tuple[str, str, int]] = []   # 回す・保存する (action, code, 通道)
        self.saved: list[tuple[int, int]] = []     # SetPreset を受けた (通道, 番号)
        self.writes = 0                           # 設定を変える要求を受けた回数（試験は 0 であることを見る）
        self._nonces: set[str] = set()
        sim = self

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def _challenge(self):
                nonce = secrets.token_hex(16)
                sim._nonces.add(nonce)
                self.send_response(401)
                self.send_header("WWW-Authenticate",
                                 f'Digest realm="{REALM}", qop="auth", nonce="{nonce}", opaque="{secrets.token_hex(8)}"')
                self.send_header("Content-Length", "0")
                self.end_headers()

            def _authorized(self) -> bool:
                a = self.headers.get("Authorization", "")
                if not a.startswith("Digest "):
                    return False
                f = dict(re.findall(r'(\w+)="?([^",]+)"?', a[7:]))
                if f.get("username") != sim.user or f.get("nonce") not in sim._nonces:
                    return False
                ha1 = _h(f"{sim.user}:{REALM}:{sim.password}")
                ha2 = _h(f"{self.command}:{f.get('uri', '')}")
                expect = _h(f"{ha1}:{f['nonce']}:{f.get('nc', '')}:{f.get('cnonce', '')}:{f.get('qop', '')}:{ha2}")
                return expect == f.get("response")

            def do_GET(self):
                if not self._authorized():
                    return self._challenge()
                u = urllib.parse.urlsplit(self.path)
                q = urllib.parse.parse_qs(u.query)
                if u.path == "/cgi-bin/magicBox.cgi":
                    return self._reply(200, b"type=SIM-NVR\r\n", "text/plain")
                if u.path == "/cgi-bin/configManager.cgi":
                    if (q.get("action") or [""])[0] != "getConfig":
                        sim.writes += 1
                        return self._reply(400, b"Error\r\n", "text/plain")
                    name = (q.get("name") or [""])[0]
                    rows = "".join(f"table.{name}[{i}].MainFormat[0].Video.Width=3840\r\n"
                                   f"table.{name}[{i}].ExtraFormat[0].Video.Width=640\r\n" for i in range(4))
                    return self._reply(200, rows.encode(), "text/plain")
                if u.path == "/cgi-bin/ptz.cgi":
                    action, code = (q.get("action") or [""])[0], (q.get("code") or [""])[0]
                    ch = int((q.get("channel") or ["0"])[0])
                    if action == "start" and code == "GotoPreset":
                        sim.presets.append((ch, int(q["arg2"][0])))
                    elif action == "start" and code == "SetPreset":
                        sim.saved.append((ch, int(q["arg2"][0])))
                    elif action in ("start", "stop") and code in ("Up", "Down", "Left", "Right", "ZoomTele", "ZoomWide"):
                        sim.ptz_calls.append((action, code, ch))
                    else:
                        sim.writes += 1
                        return self._reply(400, b"Error\r\n", "text/plain")
                    return self._reply(200, b"OK\r\n", "text/plain")
                if u.path == "/cgi-bin/snapshot.cgi":
                    ch = int((q.get("channel") or ["0"])[0])
                    if ch not in sim.channels:
                        return self._reply(400, b"Error\r\nBad Request!\r\n", "text/plain")
                    broken, sim.fail_next = sim.fail_next, None
                    if broken == "500":
                        return self._reply(500, b"", "text/plain")
                    if broken == "html":
                        return self._reply(200, b"<html>busy</html>", "text/html")
                    sim.count += 1
                    return self._reply(200, fake_jpeg(ch, sim.count), "image/jpeg")
                return self._reply(404, b"", "text/plain")

            def _reply(self, code, body, ctype):
                self.send_response(code)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

        self.httpd = ThreadingHTTPServer(("127.0.0.1", port), H)
        self.httpd.daemon_threads = True

    @property
    def base(self) -> str:
        return f"http://127.0.0.1:{self.httpd.server_address[1]}"

    def start(self) -> "SimNvr":
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        return self

    def stop(self) -> None:
        self.httpd.shutdown()
        self.httpd.server_close()


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8099)
    s = SimNvr(port=ap.parse_args().port)
    print(f"模擬 NVR: {s.base}（{SIM_USER} / {SIM_PASS}）", flush=True)
    s.httpd.serve_forever()
