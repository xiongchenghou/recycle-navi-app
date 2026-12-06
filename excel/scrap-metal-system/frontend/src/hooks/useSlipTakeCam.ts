import { useEffect, useState } from 'react';
import { scaleHistoryApi, type ScaleHistoryTakePlate, type ScaleHistoryUsualTare } from '../api/scaleHistory';
import { takePlatePending } from '../utils/slipTakeCam';

/** 秤の記録はカメラの抓拍・上传を待って 1 分ほど後に書かれる。答えが出るまで 30 秒ごと、10 分まで聞き直す */
const RETRY_MS = 30_000;
const MAX_TRIES = 20;

/**
 * 取り入れごとの秤上の車（V231）。失敗しても何も言わない —— 画面は「—」のまま、伝票の操作は何も変わらない
 * （記録を見せるだけの物で営業を止めない）。{@code key} は `utils/slipTakeCam.takeIdsKey`
 */
export function useTakePlates(key: string): ScaleHistoryTakePlate[] | null {
  const [got, setGot] = useState<{ key: string; rows: ScaleHistoryTakePlate[] } | null>(null);
  useEffect(() => {
    if (!key) return undefined;
    const ids = key.split(',').map(Number);
    const ac = new AbortController();
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = () => {
      tries += 1;
      scaleHistoryApi.takePlates(ids, ac.signal)
        .then((rows) => {
          if (ac.signal.aborted) return;
          setGot({ key, rows });
          if (ids.some((id) => takePlatePending(rows.find((r) => r.takeId === id))) && tries < MAX_TRIES) timer = setTimeout(ask, RETRY_MS);
        })
        .catch(() => { if (!ac.signal.aborted && tries < MAX_TRIES) timer = setTimeout(ask, RETRY_MS); });
    };
    ask();
    return () => { ac.abort(); if (timer) clearTimeout(timer); };
  }, [key]);
  return got && got.key === key ? got.rows : null;
}

/** ふだんの空車（3 趟未満・失敗は null＝何も足さない）。{@code plate} が null なら聞かない */
export function useUsualTare(plate: string | null, excludeSlipId: number | null): ScaleHistoryUsualTare | null {
  const k = plate ? `${plate}|${excludeSlipId ?? ''}` : '';
  const [got, setGot] = useState<{ k: string; u: ScaleHistoryUsualTare | null } | null>(null);
  useEffect(() => {
    if (!plate) return undefined;
    const ac = new AbortController();
    scaleHistoryApi.usualTare(plate, excludeSlipId, ac.signal)
      .then((u) => { if (!ac.signal.aborted) setGot({ k, u }); })
      .catch(() => { /* 出さないだけ */ });
    return () => ac.abort();
  }, [k, plate, excludeSlipId]);
  return got && got.k === k ? got.u : null;
}
