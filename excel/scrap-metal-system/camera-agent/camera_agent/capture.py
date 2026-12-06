"""抓拍 1 回 = NVR から静止画を取り、置き場へ保存する。

失敗は例外で返す（呼ぶ側は「没拍到」と記録するだけで、伝票の操作は止めない・宁可记错也不挡营业）。
手で試す: `python -m camera_agent.capture --channel 4 --ref test:manual`（env は deploy/windows/camera-agent.env）
"""
from __future__ import annotations

import argparse
import sys

from .config import Config, ConfigError
from .nvr import NvrClient, NvrError
from .store import Photo, PhotoStore, StoreFull


def capture(nvr: NvrClient, store: PhotoStore, ref: str, kind: str, channel: int,
            meta: dict | None = None) -> Photo:
    jpeg = nvr.snapshot(channel)
    return store.save(ref, kind, channel, jpeg, meta)


def open_store(cfg: Config) -> PhotoStore:
    mb = 1024 * 1024
    return PhotoStore(cfg.store_dir, cfg.max_store_mb * mb, cfg.min_free_mb * mb, cfg.retention_days)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="NVR から 1 枚撮って保存する（試験用）")
    ap.add_argument("--channel", type=int, required=True)
    ap.add_argument("--ref", default="test:manual")
    ap.add_argument("--kind", default="manual")
    args = ap.parse_args(argv)
    try:
        cfg = Config.from_env()
    except ConfigError as e:
        print(f"設定の誤り: {e}", file=sys.stderr)
        return 2
    store = open_store(cfg)
    try:
        p = capture(NvrClient(cfg.nvr_base, cfg.nvr_user, cfg.nvr_password, cfg.nvr_timeout),
                    store, args.ref, args.kind, args.channel)
    except (NvrError, StoreFull) as e:
        print(f"撮れませんでした: {e}", file=sys.stderr)
        return 1
    finally:
        store.close()
    print(f"保存しました: id={p.id} {p.size} バイト {p.captured_at}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
