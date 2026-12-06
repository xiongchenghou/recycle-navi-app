"""常駐の本体: 写真の LAN 配信・画面からの「撮る」「消す」・期限切れの掃除・店外からの中継（relay.py）。

撮る指示は店内の画面から LAN で直接来る（server.do_POST）。手で撮るなら `camera_agent.capture`。
"""
from __future__ import annotations

import logging
import sys
import time
from datetime import datetime

from . import VERSION
from .capture import open_store
from .config import Config, ConfigError
from .look import make_plate_look
from .nvr import NvrClient
from .relay import RelayApi, RelayLoop
from .server import PhotoServer
from .store import JST

PURGE_INTERVAL = 3600.0

log = logging.getLogger("camera_agent")


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    try:
        cfg = Config.from_env()
    except ConfigError as e:
        log.error("設定の誤り: %s", e)
        return 2
    store = open_store(cfg)
    nvr = NvrClient(cfg.nvr_base, cfg.nvr_user, cfg.nvr_password, cfg.nvr_timeout)
    server = PhotoServer(store, cfg.view_key, cfg.allowed_origins, cfg.http_bind, cfg.http_port, nvr=nvr)
    server.start()
    relay = look = home = None
    ptz = (NvrClient(cfg.nvr_base, cfg.nvr_ptz_user, cfg.nvr_ptz_password, cfg.nvr_timeout)
           if cfg.nvr_ptz_user else None)
    if cfg.relay_url:
        api = RelayApi(cfg.relay_url, cfg.agent_key)
        # 通道は後端から引数で来ることがある（CAMERA_LOOK が空でも用意する）
        look = make_plate_look(cfg, api)
        relay = RelayLoop(api, nvr, ptz, look)
        relay.start()
        log.info("店外からの中継: %s へ外向きに繋ぎます（云台 %s・看车牌 %s）", cfg.relay_url, "あり" if ptz else "なし",
                 " / ".join(f"{c.channel} 号機" for c in cfg.look_cameras) or "後端の指定")
    yard = None
    if cfg.yard_url:
        from .yard import make_service
        yard = make_service(cfg, VERSION)
        if cfg.home_presets and ptz:
            from .home import HomeKeeper
            home = HomeKeeper(ptz, cfg.home_presets)
            for w in yard.watchers:
                if w.cam.channel in cfg.home_presets:
                    w.on_sample = home.sample
            home.start()
            log.info("没车 %d 分で預置点へ戻す: %s", int(home.idle // 60), " / ".join(f"{ch} 号機→{p}" for ch, p in cfg.home_presets.items()))
        yard.start()
        log.info("来車写真: %s へ送ります（%s・1 時間 %d 回まで）", cfg.yard_url,
                 " / ".join(f"{c.zone} {c.channel} 号機" for c in cfg.yard_cameras), cfg.yard_max_per_hour)
    log.info("camera-agent %s 起動: 配信 %s:%d 置き場 %s（保存 %d 日）", VERSION, cfg.http_bind, server.port,
             cfg.store_dir, cfg.retention_days)
    try:
        while True:
            try:
                n = store.purge_expired()
                if n:
                    log.info("期限切れの写真を %d 枚消しました", n)
                if yard:
                    d = yard.keep.purge(datetime.now(JST))
                    if d:
                        log.info("期限切れの来車写真の控えを %d 日分消しました", d)
            except Exception:  # 掃除の失敗で配信を止めない
                log.exception("掃除に失敗")
            time.sleep(PURGE_INTERVAL)
    except KeyboardInterrupt:
        pass
    finally:
        if relay:
            relay.stop.set()
        if home:
            home.stop.set()
        if look:
            look.close()
        if yard:
            yard.close()
        server.stop()
        store.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
