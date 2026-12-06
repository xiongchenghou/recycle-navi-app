import { useEffect, useState } from 'react';
import { idDocumentIntakeApi } from '../api/idDocuments';

/**
 * 取った小図を覚えておく（頁の内存だけ・再読込で消える）。OCR が画像を転正した時だけ、明示的に取り直す。
 * 同じ預かりへ戻ったとき（別の受付を見てから戻る等）に取り直さない ＝ 1 枚につき閲覧監査 1 回。
 * ⚠️ 上限を置く —— 受付は 1 日に数十件なので 30 枚で足りる。古い順に捨てる。
 */
const cache = new Map<number, string>();
const CACHE_MAX = 30;
const generations = new Map<number, number>();

/** A confirmed server IMAGE_CHANGED invalidates only this intake, including older in-flight reads. */
export function invalidateCounterIdThumbCache(intakeId: number): void {
  cache.delete(intakeId);
  generations.set(intakeId, (generations.get(intakeId) ?? 0) + 1);
}

/** 試験用: 覚えた小図を捨てる */
export function __clearCounterIdThumbCacheForTest(): void {
  cache.clear();
  generations.clear();
}

function remember(id: number, url: string): void {
  cache.set(id, url);
  if (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
}

/**
 * 受付条の証件小図（表）を data URL で返す（大王 2026-09-26 草稿 A）。
 *
 * <ul>
 *   <li>🔴 <b>同じ画像につき 1 回だけ取る（サーバが IMAGE_CHANGED を返した時だけ取り直す）</b>。受付条は 1.5 秒ごとに描き直すが、画像の口は閲覧監査つき ——
 *       描き直しのたびに取ると、1 人の客で監査が数十行積まれる。前の受付へ戻っても取り直さない</li>
 *   <li>🔴 <b>受付が替わったら前の画像を即座に消し、遅れて届いた前の画像は捨てる</b>
 *       （iPad の換受付の競合 #304 と同じ形。前の客の証件を次の客の帯に出さない）</li>
 *   <li>取れなかったら null（帯は壊さない。権限・ネットワークの失敗で受け取れなくしない）</li>
 * </ul>
 */
export function useCounterIdThumb(intakeId: number | null | undefined, refreshKey = 0, onLoadError?: () => void): string | null {
  const [loaded, setLoaded] = useState<{ id: number; url: string; generation: number } | null>(null);

  useEffect(() => {
    if (intakeId == null || cache.has(intakeId)) return;
    let current = true;
    const generation = generations.get(intakeId) ?? 0;
    idDocumentIntakeApi.image(intakeId)
      .then((res) => {
        const url = `data:${res.data.mime};base64,${res.data.imageBase64}`;
        if (generation !== (generations.get(intakeId) ?? 0)) return;
        remember(intakeId, url);
        if (current) setLoaded({ id: intakeId, url, generation });
      })
      .catch(() => { if (current && generation === (generations.get(intakeId) ?? 0)) onLoadError?.(); });
    return () => { current = false; };
  }, [intakeId, refreshKey, onLoadError]);

  if (intakeId == null) return null;
  const cached = cache.get(intakeId);
  if (cached) return cached;
  // 別の預かりの画像は返さない（受付が替わった直後、次の画像が届くまでの間）
  return loaded && loaded.id === intakeId && loaded.generation === (generations.get(intakeId) ?? 0) ? loaded.url : null;
}
