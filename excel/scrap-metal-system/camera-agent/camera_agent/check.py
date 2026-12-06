"""自己点検: 設定 → NVR に繋がるか → 認証 → 4 号機（既定）の静止画が取れるか → 店外からの中継の鍵 → 来車写真（ffmpeg の 4K・後端の鍵）→ 置き場の空き。

何も保存しない・NVR の設定を変えない。暗証番号を画面に出さない。
`python -m camera_agent.check [--channel 4]`
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import sys
import urllib.error
import urllib.request
import uuid

from .config import Config, ConfigError
from .nvr import NvrClient, NvrError


def check_relay(base: str, key: str, timeout: float = 10.0) -> tuple[bool, str]:
    """中継の鍵が後端に通るか。存在しない命令 id の「失敗」を返してみる —— 鍵が合えば 200（受理されない・何も残らない）、
    違えば 403。命令は取りに行かない（取ると待っている命令を横取りしてしまう）"""
    body = json.dumps({"id": str(uuid.uuid4()), "ok": False, "detail": "self-check"}).encode("utf-8")
    req = urllib.request.Request(base.rstrip("/") + "/camera-agent/command-result", data=body, method="POST",
                                 headers={"Content-Type": "application/json", "X-Camera-Key": key})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            code = res.status
    except urllib.error.HTTPError as e:
        code = e.code
        e.close()
    except (urllib.error.URLError, OSError) as e:
        return False, f"後端へ繋がりません（{type(e).__name__}）—— 回線か {base} を確かめる"
    if code == 200:
        return True, "後端が鍵を受け付けました"
    if code in (401, 403):
        return False, f"後端が鍵を断りました（HTTP {code}）—— CAMERA_AGENT_KEY が後端と違う"
    if code == 404:
        return False, "後端に中継の口がありません（HTTP 404）—— 後端がまだ古い版"
    return False, f"想定外の答え HTTP {code}"


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--channel", type=int, default=4)
    args = ap.parse_args(argv)
    ok = True

    def line(mark: bool, text: str) -> None:
        nonlocal ok
        ok = ok and mark
        print(("OK  " if mark else "NG  ") + text, flush=True)

    try:
        cfg = Config.from_env()
    except ConfigError as e:
        line(False, f"設定: {e}")
        return 1
    line(True, f"設定: NVR {cfg.nvr_base} / 置き場 {cfg.store_dir} / 保存 {cfg.retention_days} 日")
    nvr = NvrClient(cfg.nvr_base, cfg.nvr_user, cfg.nvr_password, cfg.nvr_timeout)
    try:
        line(True, f"NVR: {nvr.device_type()}")
        jpeg = nvr.snapshot(args.channel)
        line(True, f"{args.channel} 号機の静止画: {len(jpeg) // 1024} KB（保存はしていません）")
    except NvrError as e:
        line(False, f"NVR: {e.detail}")
    if cfg.relay_url:
        good, text = check_relay(cfg.relay_url, cfg.agent_key)
        line(good, f"店外からの中継: {text}")
    else:
        print("--  店外からの中継: 設定なし（CAMERA_RELAY_URL が空）", flush=True)
    if cfg.yard_url:
        from .yard import FfmpegError, check_key, make_grabber
        grabber = make_grabber(cfg)
        for cam in cfg.yard_cameras:
            try:
                shot = grabber.grab(cam, frames=1)[0]
                line(True, f"来車写真 {cam.zone} {cam.channel} 号機（主码流・ROI {cam.roi.rect()}）: {len(shot) // 1024} KB（保存も送信もしていません）")
            except FfmpegError as e:
                line(False, f"来車写真 {cam.zone} {cam.channel} 号機: {e}")
        for ch, shots in sorted(cfg.yard_burst.items()):
            line(True, f"来車写真 {ch} 号機: 連写 {shots} 枚／台（停まるのを待たない）")
        good, text = check_key(cfg.yard_url, cfg.yard_key)
        line(good, f"来車写真の送り先: {text}")
    else:
        print("--  来車写真: 設定なし（CAMERA_YARD_URL が空）", flush=True)
    os.makedirs(cfg.store_dir, exist_ok=True)
    free_mb = shutil.disk_usage(cfg.store_dir).free // (1024 * 1024)
    line(free_mb > cfg.min_free_mb, f"置き場の盤の空き: {free_mb:,} MB（下限 {cfg.min_free_mb:,} MB）")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
