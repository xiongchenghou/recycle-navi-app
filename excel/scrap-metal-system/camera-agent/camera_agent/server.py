"""店内の LAN へ写真を配る HTTP（app.recycle-navi.co.jp の画面が直接読む）。

11-10 実測（Chrome 157）: https の画面から http://<内網 IP> の画像は「混合コンテンツの警告」だけで通り、
止めるのは Local Network Access の許可（各 PC で 1 回「許可」）。だから:
- CORS は CAMERA_ALLOWED_ORIGINS の完全一致だけ（* にしない）
- 予検には `Access-Control-Allow-Private-Network: true` を返す
- 写真そのものは閲覧トークン（後端が発行）で守る。<img> は頭を付けられないので ?t= で受け、問い合わせ文字列はログに書かない

端点:
  GET /health                      … 生きているか（トークン不要・画面の「代理に繋がらない」の判定用）
  GET /photos?ref=slip:123&t=…     … その伝票の写真の一覧（JSON）
  GET /photos/<id>.jpg?t=…         … 写真
  POST /photos?ref=&kind=&channel=&t=  … いま撮って置く（本文は任意の JSON メタ・例 {"weightKg": 12340}）
  DELETE /photos/<id>.jpg?t=…      … 消す（"del" 付きのトークン＝管理員だけ）

撮る指示は画面（店内の PC）から直接来る。後端を経由しないので、営業 PC が店内に居る限り
後端が遅くても撮れる。撮れなくても伝票の操作は何も止めない（画面は理由を言うだけ）。
"""
from __future__ import annotations

import json
import logging
import re
import threading
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from . import VERSION
from .nvr import NvrClient, NvrError
from .store import KINDS, PhotoStore, StoreFull
from .view_token import verify_grant

log = logging.getLogger("camera_agent.server")
PHOTO_PATH_RE = re.compile(r"^/photos/([A-Za-z0-9_-]{16,64})\.jpg$")
MAX_META_BYTES = 4096
MAX_CHANNEL = 16


def make_handler(store: PhotoStore, view_key: bytes, allowed_origins: tuple[str, ...], nvr: NvrClient | None = None):
    allowed = frozenset(allowed_origins)

    class Handler(BaseHTTPRequestHandler):
        server_version = "camera-agent/" + VERSION
        sys_version = ""

        def log_message(self, fmt, *args):  # 問い合わせ文字列（トークン）を書かない
            log.info("%s %s %s", self.command, urllib.parse.urlsplit(self.path).path, args[1] if len(args) > 1 else "")

        def _cors(self) -> None:
            origin = self.headers.get("Origin")
            if origin and origin in allowed:
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Vary", "Origin")
                self.send_header("Access-Control-Allow-Private-Network", "true")

        def _send(self, code: int, body: bytes, ctype: str, cache: str = "no-store") -> None:
            self.send_response(code)
            self._cors()
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", cache)
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)

        def _json(self, code: int, obj) -> None:
            self._send(code, json.dumps(obj, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")

        def do_OPTIONS(self):
            self.send_response(204)
            self._cors()
            self.send_header("Access-Control-Allow-Methods", "GET, POST, DELETE")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Max-Age", "600")
            self.send_header("Content-Length", "0")
            self.end_headers()

        def do_GET(self):
            u = urllib.parse.urlsplit(self.path)
            q = urllib.parse.parse_qs(u.query)
            if u.path == "/health":
                return self._json(200, {"ok": True, "version": VERSION})
            grant = verify_grant(view_key, (q.get("t") or [""])[0])
            if grant is None:
                return self._json(401, {"error": "token"})
            refs = grant.refs
            if u.path == "/photos":
                ref = (q.get("ref") or [""])[0]
                if ref not in refs:
                    return self._json(403, {"error": "ref"})
                return self._json(200, {"ref": ref, "photos": [p.to_json() for p in store.by_ref(ref)]})
            m = PHOTO_PATH_RE.match(u.path)
            if m:
                found = store.get(m.group(1))
                # 無い・範囲外は同じ 404（他の伝票の写真が在るかどうかを漏らさない）
                if found is None or found[0].ref not in refs:
                    return self._json(404, {"error": "not_found"})
                try:
                    with open(found[1], "rb") as f:
                        body = f.read()
                except FileNotFoundError:
                    return self._json(404, {"error": "not_found"})
                return self._send(200, body, "image/jpeg", cache="private, max-age=300")
            return self._json(404, {"error": "not_found"})

        do_HEAD = do_GET

        def do_POST(self):
            u = urllib.parse.urlsplit(self.path)
            q = urllib.parse.parse_qs(u.query)
            grant = verify_grant(view_key, (q.get("t") or [""])[0])
            if grant is None:
                return self._json(401, {"error": "token"})
            if u.path != "/photos":
                return self._json(404, {"error": "not_found"})
            ref = (q.get("ref") or [""])[0]
            if ref not in grant.refs:
                return self._json(403, {"error": "ref"})
            kind = (q.get("kind") or [""])[0]
            try:
                channel = int((q.get("channel") or [""])[0])
            except ValueError:
                channel = 0
            if kind not in KINDS or not 1 <= channel <= MAX_CHANNEL:
                return self._json(400, {"error": "bad_request"})
            n = int(self.headers.get("Content-Length") or 0)
            if n > MAX_META_BYTES:
                return self._json(413, {"error": "meta_too_large"})
            meta = {}
            if n:
                try:
                    meta = json.loads(self.rfile.read(n))
                except ValueError:
                    meta = None
                if not isinstance(meta, dict):
                    return self._json(400, {"error": "bad_meta"})
            if nvr is None:
                return self._json(503, {"error": "nvr", "code": "unconfigured"})
            try:
                photo = store.save(ref, kind, channel, nvr.snapshot(channel), meta)
            except NvrError as e:
                log.warning("撮れませんでした: %s", e.code)
                return self._json(503, {"error": "nvr", "code": e.code})
            except StoreFull:
                return self._json(507, {"error": "store_full"})
            return self._json(201, photo.to_json())

        def do_DELETE(self):
            u = urllib.parse.urlsplit(self.path)
            q = urllib.parse.parse_qs(u.query)
            grant = verify_grant(view_key, (q.get("t") or [""])[0])
            if grant is None:
                return self._json(401, {"error": "token"})
            m = PHOTO_PATH_RE.match(u.path)
            found = store.get(m.group(1)) if m else None
            if found is None or found[0].ref not in grant.refs:
                return self._json(404, {"error": "not_found"})
            if not grant.can_delete:
                return self._json(403, {"error": "admin_only"})
            store.delete(found[0].id)
            log.info("写真を消しました ref=%s", found[0].ref)
            return self._json(200, {"deleted": found[0].id})

    return Handler


class PhotoServer:
    def __init__(self, store: PhotoStore, view_key: bytes, allowed_origins: tuple[str, ...],
                 bind: str = "0.0.0.0", port: int = 8790, nvr: NvrClient | None = None):
        self.httpd = ThreadingHTTPServer((bind, port), make_handler(store, view_key, allowed_origins, nvr))
        self.httpd.daemon_threads = True
        self._thread: threading.Thread | None = None

    @property
    def port(self) -> int:
        return self.httpd.server_address[1]

    def start(self) -> None:
        self._thread = threading.Thread(target=self.httpd.serve_forever, name="photo-server", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self.httpd.shutdown()
        self.httpd.server_close()
