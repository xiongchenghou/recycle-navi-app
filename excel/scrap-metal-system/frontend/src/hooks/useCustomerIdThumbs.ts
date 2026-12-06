import { useCallback, useEffect, useState } from 'react';
import { customerApi } from '../api/customers';
import { useAuthStore } from '../stores/useAuthStore';
import type { Customer, CustomerListIdThumb } from '../types';
import { useDesktopTableShown } from './useHistoryIdThumbs';

/**
 * 顧客一覧の「証明書」列の小図を、<b>頁ごとに 1 回</b>まとめて引く（大王 2026-10-25 客户页改版 ②・
 * 審計は取引履歴と同じ「一頁一行」）。作法は {@link useHistoryIdThumbs} の写し:
 *
 * <ul>
 *   <li>🔴 依存は「引く顧客の id:枚数」を連結した文字列。配列そのものを依存にすると毎レンダ取り直し、
 *       そのたびに後端が閲覧監査を 1 行書く（監査の水増し）</li>
 *   <li>🔴 桌面の表が見えているときだけ引く。手機のカードは小図を描かないのに引くと、見ていない閲覧が監査に載る</li>
 *   <li>🔴 控えは頁の内存だけ（LRU 300・鍵＝顧客 id）。持ち主（操作員）が替わったら捨てる</li>
 *   <li>引くのは<b>後端が「証明書画像あり」と数えた顧客だけ</b>（`dataStatus.idImageCount > 0`）。
 *       無い顧客は格を空にする —— 問い合わせない</li>
 *   <li>失敗は黙って空の格（再試行しない・知らせない）。小図が落ちても一覧は出す</li>
 * </ul>
 */

export type CustomerIdThumbView =
  | { status: 'loading' }
  | { status: 'ready'; src: string; record: CustomerListIdThumb }
  | { status: 'empty' };

interface CacheEntry {
  /** 取った時の枚数。枚数が変わった顧客（新しく読んだ・消した）は取り直す */
  count: number;
  /** null ＝ 後端が「出せる小図が無い」と言った */
  record: CustomerListIdThumb | null;
}

const CACHE_MAX = 300;
/** 後端の 1 回の上限（`SlipIdEvidenceService.MAX_LOOKUP_IDS` と同じ）＝ 最大の頁の大きさ */
const MAX_PER_REQUEST = 100;
const cache = new Map<number, CacheEntry>();
let cacheOwner: number | null = null;

function adopt(owner: number | null): void {
  if (owner === cacheOwner) return;
  cache.clear();
  cacheOwner = owner;
}

function peek(owner: number | null, id: number, count: number): CacheEntry | undefined {
  if (owner !== cacheOwner) return undefined;
  const entry = cache.get(id);
  return entry && entry.count === count ? entry : undefined;
}

function touch(owner: number | null, id: number, count: number): CacheEntry | undefined {
  const entry = peek(owner, id, count);
  if (entry) {
    cache.delete(id);
    cache.set(id, entry);
  }
  return entry;
}

function remember(owner: number | null, id: number, entry: CacheEntry): void {
  if (owner !== cacheOwner) return;
  cache.delete(id);
  cache.set(id, entry);
  while (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

/** 証明書を読み直した・消した顧客の控えを捨てる（枚数が同じでも表が替わり得る） */
export function invalidateCustomerIdThumbs(customerId?: number): void {
  if (customerId == null) cache.clear();
  else cache.delete(customerId);
}

/** 試験用 */
export function __clearCustomerIdThumbCacheForTest(): void {
  cache.clear();
  cacheOwner = null;
}

export function customerIdThumbSrc(record: CustomerListIdThumb | null | undefined): string | null {
  if (!record?.thumbBase64) return null;
  const mime = record.thumbMime ?? 'image/jpeg';
  if (!mime.startsWith('image/')) return null;
  return `data:${mime};base64,${record.thumbBase64}`;
}

/** 後端が「証明書画像あり」と数えた顧客か（判定は後端 CustomerDataStatusSql・ここは読むだけ） */
export function wantsCustomerIdThumb(c: Pick<Customer, 'dataStatus'>): boolean {
  return (c.dataStatus?.idImageCount ?? 0) > 0;
}

export function customerIdThumbKey(customers: readonly Pick<Customer, 'id' | 'dataStatus'>[]): string {
  return customers
    .filter(wantsCustomerIdThumb)
    .map((c) => `${c.id}:${c.dataStatus?.idImageCount ?? 0}`)
    .join(',');
}

function parseKey(key: string): { id: number; count: number }[] {
  if (!key) return [];
  return key.split(',').flatMap((part) => {
    const [id, count] = part.split(':').map(Number);
    return Number.isFinite(id) && Number.isFinite(count) ? [{ id, count }] : [];
  });
}

export interface CustomerIdThumbs {
  /** 行の小図の姿。証明書画像の無い顧客は null（格を空にする） */
  viewFor: (c: Pick<Customer, 'id' | 'dataStatus'>) => CustomerIdThumbView | null;
}

export function useCustomerIdThumbs(customers: readonly Pick<Customer, 'id' | 'dataStatus'>[], refreshTick = 0): CustomerIdThumbs {
  const owner = useAuthStore((s) => s.operatorId);
  const desktop = useDesktopTableShown();
  const key = desktop ? customerIdThumbKey(customers) : '';
  const mark = `${owner ?? ''}|${refreshTick}|${key}`;
  const [doneMark, setDoneMark] = useState('');

  useEffect(() => {
    adopt(owner);
    const missing = parseKey(key).filter((w) => touch(owner, w.id, w.count) === undefined);
    if (missing.length === 0) {
      setDoneMark(mark);
      return;
    }
    const controller = new AbortController();
    let live = true;
    void (async () => {
      for (let i = 0; i < missing.length; i += MAX_PER_REQUEST) {
        const chunk = missing.slice(i, i + MAX_PER_REQUEST);
        try {
          const res = await customerApi.idThumbs(chunk.map((c) => c.id), controller.signal);
          if (!live) return;
          const byId = new Map((Array.isArray(res.data) ? res.data : []).map((r) => [r.customerId, r]));
          for (const c of chunk) {
            const record = byId.get(c.id);
            remember(owner, c.id, { count: c.count, record: record && customerIdThumbSrc(record) ? record : null });
          }
        } catch {
          // 取れなかった行は控えに入れない。この頁のあいだは空の格 —— 自動では再試行しない
          if (!live) return;
        }
      }
      if (live) setDoneMark(mark);
    })();
    return () => {
      live = false;
      controller.abort();
    };
    // mark は owner・refreshTick・key から決まる
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [owner, refreshTick, key]);

  const viewFor = useCallback(
    (c: Pick<Customer, 'id' | 'dataStatus'>): CustomerIdThumbView | null => {
      if (!wantsCustomerIdThumb(c)) return null;
      const entry = peek(owner, c.id, c.dataStatus?.idImageCount ?? 0);
      if (entry) {
        const src = customerIdThumbSrc(entry.record);
        return src && entry.record ? { status: 'ready', src, record: entry.record } : { status: 'empty' };
      }
      if (doneMark === mark) return { status: 'empty' };
      return { status: 'loading' };
    },
    [doneMark, mark, owner],
  );

  return { viewFor };
}
