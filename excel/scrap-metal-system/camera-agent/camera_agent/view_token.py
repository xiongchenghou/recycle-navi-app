"""閲覧トークン（後端が発行・この代理が検証）。

店内の LAN でも、写真には客と店員が写る。誰が見てよいか（裁定 ⑤ 待ち）は後端が JWT の権限で決め、
許した人にだけ短命のトークンを渡す。代理は署名と期限と範囲だけを見る（利用者の DB を持たない）。

形: cam1.<base64url(JSON {"exp": 秒, "refs": ["slip:123", ...][, "del": true]})>.<base64url(HMAC-SHA256)>
refs が空のトークンは何も見せない（全件の鍵を作らない）。
"del": true は管理員にだけ後端が付ける（写真の削除・大王 11-10「删除只给管理员」）。
トークンを持つ人は、その refs へ撮る（POST）こともできる（見てよい人＝撮ってよい人）。
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time
from typing import NamedTuple

PREFIX = "cam1"
MAX_TTL = 15 * 60   # 後端が長すぎる期限を書いても、代理は 15 分より先を信じない


def _b64e(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode("ascii")


def _b64d(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


class Grant(NamedTuple):
    refs: frozenset
    can_delete: bool


def sign(key: bytes, refs: list[str], ttl: int = 300, now: float | None = None, delete: bool = False) -> str:
    """後端の写し（Java 側が同じ形で作る）。試験と自己点検用"""
    now = time.time() if now is None else now
    claims = {"exp": int(now + ttl), "refs": list(refs)}
    if delete:
        claims["del"] = True
    body = _b64e(json.dumps(claims, separators=(",", ":")).encode())
    sig = _b64e(hmac.new(key, f"{PREFIX}.{body}".encode(), hashlib.sha256).digest())
    return f"{PREFIX}.{body}.{sig}"


def verify(key: bytes, token: str, now: float | None = None) -> frozenset[str] | None:
    """有効なら見てよい ref の集合。無効なら None（理由は返さない・推測の手掛かりを渡さない）"""
    g = verify_grant(key, token, now)
    return None if g is None else g.refs


def verify_grant(key: bytes, token: str, now: float | None = None) -> Grant | None:
    now = time.time() if now is None else now
    parts = token.split(".")
    if len(parts) != 3 or parts[0] != PREFIX:
        return None
    expect = _b64e(hmac.new(key, f"{PREFIX}.{parts[1]}".encode(), hashlib.sha256).digest())
    if not hmac.compare_digest(expect, parts[2]):
        return None
    try:
        claims = json.loads(_b64d(parts[1]))
        exp = int(claims["exp"])
        refs = claims["refs"]
    except (ValueError, KeyError, TypeError):
        return None
    if exp < now or exp > now + MAX_TTL or not isinstance(refs, list):
        return None
    return Grant(frozenset(r for r in refs if isinstance(r, str)), claims.get("del") is True)
