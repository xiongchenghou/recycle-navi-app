"""写真の置き場（この PC の盤だけ・大王 11-10「只存在店里的电脑上」）。

- 1 枚 = 1 ファイル（<日付>/<id>.jpg）＋ sqlite の索引 1 行
- 期限（既定 30 日）を過ぎたら消す。管理員の手動削除も受ける
- 🔴 営業 PC を満杯にしない: 置き場の合計が上限を超えるなら古い順に消して空ける。盤の空きが下限を切るなら
  **保存しない**（StoreFull）。保存できなくても伝票の操作は一切止めない（呼ぶ側が「没拍到」で済ませる）
- 重量・時刻は写真へ焼き込まず索引に持ち、画面が重ねて描く（Pillow を足さない・標準ライブラリだけの方針）
"""
from __future__ import annotations

import json
import os
import re
import secrets
import shutil
import sqlite3
import threading
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

JST = timezone(timedelta(hours=9))
PHOTO_ID_RE = re.compile(r"^[A-Za-z0-9_-]{16,64}$")
REF_RE = re.compile(r"^(slip|weigh|test):[A-Za-z0-9_-]{1,64}$")
KINDS = ("site", "scale_gross", "scale_tare", "manual")


class StoreFull(Exception):
    pass


@dataclass(frozen=True)
class Photo:
    id: str
    ref: str             # slip:<伝票id> / weigh:<大秤記録id>
    kind: str
    channel: int
    captured_at: str     # JST ISO（アプリが書く・DB の既定時刻に頼らない）
    size: int
    meta: dict

    def to_json(self) -> dict:
        return {"id": self.id, "ref": self.ref, "kind": self.kind, "channel": self.channel,
                "capturedAt": self.captured_at, "size": self.size, "meta": self.meta}


class PhotoStore:
    def __init__(self, root: str, max_bytes: int, min_free_bytes: int, retention_days: int,
                 now=lambda: datetime.now(JST), disk_free=None):
        self.root = os.path.abspath(root)
        self.max_bytes = max_bytes
        self.min_free_bytes = min_free_bytes
        self.retention_days = retention_days
        self._now = now
        self._disk_free = disk_free or (lambda p: shutil.disk_usage(p).free)
        self._lock = threading.Lock()
        os.makedirs(self.root, exist_ok=True)
        self._db = sqlite3.connect(os.path.join(self.root, "photos.db"), check_same_thread=False)
        self._db.execute("""CREATE TABLE IF NOT EXISTS photos (
            id TEXT PRIMARY KEY, ref TEXT NOT NULL, kind TEXT NOT NULL, channel INTEGER NOT NULL,
            captured_at TEXT NOT NULL, path TEXT NOT NULL, size INTEGER NOT NULL, meta TEXT NOT NULL)""")
        self._db.execute("CREATE INDEX IF NOT EXISTS ix_photos_ref ON photos(ref)")
        self._db.execute("CREATE INDEX IF NOT EXISTS ix_photos_time ON photos(captured_at)")
        self._db.commit()

    # ---- 書く ----
    def save(self, ref: str, kind: str, channel: int, jpeg: bytes, meta: dict | None = None) -> Photo:
        if not REF_RE.match(ref):
            raise ValueError(f"ref={ref!r}")
        if kind not in KINDS:
            raise ValueError(f"kind={kind!r}")
        meta = dict(meta or {})
        with self._lock:
            self._make_room(len(jpeg))
            now = self._now()
            pid = secrets.token_urlsafe(18)
            rel = os.path.join(now.strftime("%Y-%m-%d"), pid + ".jpg")
            full = os.path.join(self.root, rel)
            os.makedirs(os.path.dirname(full), exist_ok=True)
            tmp = full + ".part"
            with open(tmp, "wb") as f:
                f.write(jpeg)
            os.replace(tmp, full)   # 書きかけを「在る写真」として見せない
            photo = Photo(pid, ref, kind, channel, now.isoformat(timespec="seconds"), len(jpeg), meta)
            self._db.execute("INSERT INTO photos VALUES (?,?,?,?,?,?,?,?)",
                             (pid, ref, kind, channel, photo.captured_at, rel, len(jpeg),
                              json.dumps(meta, ensure_ascii=False)))
            self._db.commit()
            return photo

    def _total(self) -> int:
        return self._db.execute("SELECT COALESCE(SUM(size),0) FROM photos").fetchone()[0]

    def _make_room(self, incoming: int) -> None:
        # 盤の空きは「他のプログラムも使う営業 PC の盤」なので、置き場の外の事情でも止める
        if self._disk_free(self.root) - incoming < self.min_free_bytes:
            raise StoreFull("この PC の空き容量が下限を切っています（写真を保存しません）")
        if incoming > self.max_bytes:
            raise StoreFull("写真 1 枚が置き場の上限より大きい")
        while self._total() + incoming > self.max_bytes:
            row = self._db.execute("SELECT id FROM photos ORDER BY captured_at, id LIMIT 1").fetchone()
            if row is None:
                break
            self._delete_locked(row[0])

    # ---- 消す ----
    def _delete_locked(self, pid: str) -> bool:
        row = self._db.execute("SELECT path FROM photos WHERE id=?", (pid,)).fetchone()
        if row is None:
            return False
        try:
            os.remove(os.path.join(self.root, row[0]))
        except FileNotFoundError:
            pass
        self._db.execute("DELETE FROM photos WHERE id=?", (pid,))
        self._db.commit()
        return True

    def delete(self, pid: str) -> bool:
        if not PHOTO_ID_RE.match(pid):
            return False
        with self._lock:
            return self._delete_locked(pid)

    def purge_expired(self) -> int:
        """期限切れを消した枚数。保存日数は後端の設定で変わり得るので、毎回 self.retention_days を読む"""
        cutoff = (self._now() - timedelta(days=self.retention_days)).isoformat(timespec="seconds")
        with self._lock:
            ids = [r[0] for r in self._db.execute("SELECT id FROM photos WHERE captured_at < ?", (cutoff,))]
            for pid in ids:
                self._delete_locked(pid)
        self._remove_empty_day_dirs()
        return len(ids)

    def _remove_empty_day_dirs(self) -> None:
        for name in os.listdir(self.root):
            p = os.path.join(self.root, name)
            if os.path.isdir(p) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", name) and not os.listdir(p):
                os.rmdir(p)

    # ---- 読む ----
    def _row_to_photo(self, r) -> Photo:
        return Photo(r[0], r[1], r[2], r[3], r[4], r[6], json.loads(r[7]))

    def get(self, pid: str) -> tuple[Photo, str] | None:
        if not PHOTO_ID_RE.match(pid):
            return None
        with self._lock:
            r = self._db.execute("SELECT * FROM photos WHERE id=?", (pid,)).fetchone()
        if r is None:
            return None
        return self._row_to_photo(r), os.path.join(self.root, r[5])

    def by_ref(self, ref: str) -> list[Photo]:
        if not REF_RE.match(ref):
            return []
        with self._lock:
            rows = self._db.execute("SELECT * FROM photos WHERE ref=? ORDER BY captured_at, id", (ref,)).fetchall()
        return [self._row_to_photo(r) for r in rows]

    def stats(self) -> dict:
        with self._lock:
            n, total = self._db.execute("SELECT COUNT(*), COALESCE(SUM(size),0) FROM photos").fetchone()
        return {"count": n, "bytes": total, "maxBytes": self.max_bytes,
                "diskFreeBytes": self._disk_free(self.root), "minFreeBytes": self.min_free_bytes,
                "retentionDays": self.retention_days}

    def close(self) -> None:
        self._db.close()
