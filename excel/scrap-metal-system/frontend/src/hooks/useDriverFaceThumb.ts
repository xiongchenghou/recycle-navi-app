import { useEffect, useState } from 'react';
import { idDocumentApi } from '../api/idDocuments';
import { useAuthStore } from '../stores/useAuthStore';
import type { CustomerContact } from '../types';

/**
 * 法人の司機の証件写し（表）を data URL で返す（大王 2026-10-11「先看脸再选」・草稿 JYnkEExRdyLfBCor9BdBru）。
 *
 * <ul>
 *   <li>🔴 画像の口は<b>取るたびに閲覧監査が 1 行積まれる</b>。会社を選び直すたびに司機の人数ぶん取ると監査が膨らむので、
 *       頁の内存に覚えて<b>同じ人・同じ閲覧者につき 1 回</b>だけ取る（再読込で消える・上限あり・古い順に捨てる）</li>
 *   <li>写しが無い司機（{@code counterEvidence.hasFrontImage !== true}）・閲覧の権限が無い役割は取りに行かない（null）</li>
 *   <li>取れなかった・形が違う画像も null（並びは壊さない。「写しなし」と同じ顔で名前だけで選べる）</li>
 * </ul>
 */
const cache = new Map<string, string>();
const CACHE_MAX = 60;

/** 試験用: 覚えた写しを捨てる */
export function __clearDriverFaceCacheForTest(): void {
  cache.clear();
}

function remember(key: string, url: string): void {
  cache.set(key, url);
  if (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
}

export function driverHasFace(contact: Pick<CustomerContact, 'counterEvidence'>): boolean {
  return contact.counterEvidence?.hasFrontImage === true;
}

/**
 * {@code size}: 'thumb'＝並びの小図（後端で長辺 320px に縮めた物・大王 2026-10-15「点候选慢」）／'full'＝拡大で見比べる原図。
 * 覚える鍵は大きさ別。拡大は原図が届くまで小図を出す（呼ぶ側で {@code full ?? thumb}）。
 */
export function useDriverFaceThumb(customerId: number, contact: Pick<CustomerContact, 'id' | 'counterEvidence'>,
  size: 'thumb' | 'full' = 'thumb'): string | null {
  const role = useAuthStore(s => s.role);
  const viewerId = useAuthStore(s => s.operatorId);
  const allowed = role === 'ADMIN' || role === 'OPERATOR';
  const wanted = allowed && driverHasFace(contact);
  const key = `${viewerId ?? ''}:${role ?? ''}:${customerId}:${contact.id}:${size}`;
  const [loaded, setLoaded] = useState<{ key: string; url: string } | null>(null);
  useEffect(() => {
    if (!wanted || cache.has(key)) return;
    const controller = new AbortController();
    let current = true;
    idDocumentApi.getSideImage(customerId, 'FRONT', contact.id, controller.signal, size === 'thumb').then(({ data }) => {
      if (!['image/jpeg', 'image/png'].includes(data.mime) || !/^[A-Za-z0-9+/=]+$/.test(data.imageBase64)) return;
      const url = `data:${data.mime};base64,${data.imageBase64}`;
      remember(key, url);
      if (current) setLoaded({ key, url });
    }).catch(() => { /* 写しが取れなくても名前で選べる */ });
    return () => { current = false; controller.abort(); };
  }, [wanted, key, customerId, contact.id, size]);
  if (!wanted) return null;
  return cache.get(key) ?? (loaded?.key === key ? loaded.url : null);
}
