import { useCallback, useEffect, useState } from 'react';
import { slipApi } from '../api/slips';
import { useAuthStore } from '../stores/useAuthStore';
import type { Slip, SlipIdEvidence, SlipIdThumb } from '../types';
import { idEvidenceKind, wantsIdThumb } from '../utils/idEvidenceFace';

/**
 * 取引履歴の「証件」列の小図を、<b>頁ごとに 1 回</b>まとめて引く（規格 §4.10）。
 *
 * <ul>
 *   <li>🔴 <b>依存は「小図を出す伝票の id:態」を連結した文字列。</b>`slips` 配列そのものを依存にすると
 *       毎レンダで新しい参照になり、取得が止まらない（写真列と同じ理由）。
 *       後端は 1 回の取得ごとに閲覧監査を 1 行書くので、余計な往復はそのまま監査の水増しになる。</li>
 *   <li>🔴 <b>桌面の表が見えているときだけ引く</b>（{@link useDesktopTableShown}）。手機は小札だけで
 *       小図を描かない（規格 §2.11）のに引くと、後端が「この人がこの頁の証件を見た」と
 *       THUMB_VIEW を書き、見ていない閲覧が監査に載る（個人情報の最小化にも反する）。
 *       手機で札を押したときは拡大がその 1 枚だけを {@link fetchHistoryIdThumbRecord} で引く。</li>
 *   <li>🔴 <b>控えは頁の内存だけ</b>（LRU 300・鍵＝伝票 id、中身に sha256）。store・localStorage へは
 *       置かない（証件の画像。`CustomerIdThumb` と同じ規則）。受付の `useCounterIdThumb`（30 枚）とは
 *       <b>別の控え</b> —— 共有すると 1 頁 50 行で開単頁の控えを押し出してしまう。</li>
 *   <li>🔴 <b>控えの持ち主は操作員。人が替わったら捨てる。</b>退出は SPA の中の遷移で頁を読み直さないので、
 *       残したままだと次に入った人の小図が控えから出て後端へ届かず、THUMB_VIEW
 *      （誰がこの伝票の証件を見たか）からその人が抜ける。</li>
 *   <li><b>頁・条件が変わったら前の取得は取りやめ、遅れて届いた応答は捨てる</b>
 *      （前の頁の絵を次の頁の行に出さない）。</li>
 *   <li><b>失敗は黙って空の枠</b>。再試行しない・知らせない —— 小図は付随情報で、
 *       これが落ちても一覧は出す（写真・顔写真と同じ扱い）。</li>
 * </ul>
 */

/** 一覧 1 行ぶんの小図の姿。null＝この行は小図を出す態ではない */
export type HistoryIdThumbView =
  | { status: 'loading' }
  | { status: 'ready'; src: string; record: SlipIdThumb }
  | { status: 'empty' };

interface CacheEntry {
  /** 取った時の態。態が変わった伝票（控え → この取引で読んだ 等）は取り直す */
  evidence: SlipIdEvidence;
  /** null ＝ 後端が「出せる小図が無い」と言った（疎らな応答に現れなかった） */
  record: SlipIdThumb | null;
}

const CACHE_MAX = 300;
/** 後端の 1 回の上限（`MAX_LOOKUP_IDS` と同じ）＝ 最大の頁の大きさ */
const MAX_PER_REQUEST = 100;
const cache = new Map<number, CacheEntry>();
/** 控えの持ち主（操作員 id）。{@link adopt} だけが替える */
let cacheOwner: number | null = null;

/** 持ち主が替わったら控えを捨てて引き継ぐ（取得の判定の直前に呼ぶ） */
function adopt(owner: number | null): void {
  if (owner === cacheOwner) return;
  cache.clear();
  cacheOwner = owner;
}

/** 読むだけ（描画中に呼ぶので順位は動かさない）。持ち主の違う控えは無い物として扱う */
function peek(owner: number | null, slipId: number, evidence: SlipIdEvidence): CacheEntry | undefined {
  if (owner !== cacheOwner) return undefined;
  const entry = cache.get(slipId);
  return entry && entry.evidence === evidence ? entry : undefined;
}

/** 使った印に最後尾へ回す（取得の判定のときだけ） */
function touch(owner: number | null, slipId: number, evidence: SlipIdEvidence): CacheEntry | undefined {
  const entry = peek(owner, slipId, evidence);
  if (entry) {
    cache.delete(slipId);
    cache.set(slipId, entry);
  }
  return entry;
}

function remember(owner: number | null, slipId: number, entry: CacheEntry): void {
  // 取得の途中で人が替わった応答は前の人の物 —— 次の人の控えへ入れない
  if (owner !== cacheOwner) return;
  cache.delete(slipId);
  cache.set(slipId, entry);
  while (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

/** 試験用: 覚えた小図を捨てる */
export function __clearHistoryIdThumbCacheForTest(): void {
  cache.clear();
  cacheOwner = null;
}

/** img に入れてよい形か（画像の MIME と base64 の両方が在る） */
function thumbSrc(record: SlipIdThumb | null | undefined): string | null {
  if (!record?.thumbBase64) return null;
  const mime = record.thumbMime ?? 'image/jpeg';
  if (!mime.startsWith('image/')) return null;
  return `data:${mime};base64,${record.thumbBase64}`;
}

/** 応答の 1 行を控えに入れる形へ（画像として出せない行は「無い」と同じ） */
function usable(record: SlipIdThumb | undefined): SlipIdThumb | null {
  return record && thumbSrc(record) ? record : null;
}

interface Wanted {
  id: number;
  evidence: SlipIdEvidence;
}

function wantedKey(slips: readonly Slip[]): string {
  return slips
    .filter(wantsIdThumb)
    .map((s) => `${s.id}:${s.idEvidence}`)
    .join(',');
}

function parseWanted(key: string): Wanted[] {
  if (!key) return [];
  const out: Wanted[] = [];
  for (const part of key.split(',')) {
    const [id, raw] = part.split(':');
    const evidence = idEvidenceKind(raw);
    const n = Number(id);
    if (evidence && Number.isFinite(n)) out.push({ id: n, evidence });
  }
  return out;
}

/** 桌面の表（`hidden md:block`）が出る幅。Tailwind の `md` と同じ線 */
const DESKTOP_TABLE_QUERY = '(min-width: 768px)';

function desktopTableShown(): boolean {
  // matchMedia の無い環境（jsdom）は桌面とみなす —— 実ブラウザには必ず在る
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true;
  return window.matchMedia(DESKTOP_TABLE_QUERY).matches;
}

/**
 * 桌面の表が見えているか。
 *
 * <p>⚠️ 変化イベントだけに頼らない —— CDP のリサイズでは matchMedia の change が飛ばない事故がある
 * （`Layout.tsx` の注記）。window の resize でも読み直す。</p>
 */
export function useDesktopTableShown(): boolean {
  const [shown, setShown] = useState(desktopTableShown);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sync = () => setShown(desktopTableShown());
    sync();
    const mql = typeof window.matchMedia === 'function' ? window.matchMedia(DESKTOP_TABLE_QUERY) : null;
    mql?.addEventListener?.('change', sync);
    window.addEventListener('resize', sync);
    return () => {
      mql?.removeEventListener?.('change', sync);
      window.removeEventListener('resize', sync);
    };
  }, []);
  return shown;
}

/**
 * 拡大用に<b>この 1 枚だけ</b>の出どころを引く（一覧の取得が済んでいない・手機・一覧の取得が落ちた時）。
 * 控えに入れるので、同じ伝票をもう一度開いても引き直さない。失敗は投げる（拡大が「再試行」を出す）。
 *
 * @returns 後端が出せる表を返さなければ null
 */
export async function fetchHistoryIdThumbRecord(
  slip: Pick<Slip, 'id' | 'idEvidence'>,
  signal?: AbortSignal,
): Promise<SlipIdThumb | null> {
  const evidence = idEvidenceKind(slip.idEvidence);
  if (!evidence || !wantsIdThumb(slip)) return null;
  const owner = useAuthStore.getState().operatorId;
  adopt(owner);
  const hit = touch(owner, slip.id, evidence);
  if (hit) return hit.record;
  const res = await slipApi.idThumbs([slip.id], signal);
  const record = usable((Array.isArray(res.data) ? res.data : []).find((r) => r.slipId === slip.id));
  remember(owner, slip.id, { evidence, record });
  return record;
}

export interface HistoryIdThumbs {
  /** 行の小図の姿。小図を出す態でなければ null */
  viewFor: (slip: Pick<Slip, 'id' | 'idEvidence'>) => HistoryIdThumbView | null;
  /**
   * 拡大用：小図の応答（出どころ・intakeId・customerId・docType）。
   * null ＝ 後端が「出せる表が無い」と言った／undefined ＝ まだ分からない（取得中・未取得・失敗）
   */
  recordFor: (slip: Pick<Slip, 'id' | 'idEvidence'>) => SlipIdThumb | null | undefined;
}

export function useHistoryIdThumbs(slips: readonly Slip[]): HistoryIdThumbs {
  const owner = useAuthStore((s) => s.operatorId);
  const desktop = useDesktopTableShown();
  // 手機（表が見えない）では何も取りに行かない ＝ 空の key
  const key = desktop ? wantedKey(slips) : '';
  /** 取り終えた頁の印（持ち主＋key）。今の印と違えば、その頁はまだ取得中（控えに無い行は骨組みを出す） */
  const mark = `${owner ?? ''}|${key}`;
  const [doneMark, setDoneMark] = useState('');

  useEffect(() => {
    adopt(owner);
    const wanted = parseWanted(key);
    const missing = wanted.filter((w) => touch(owner, w.id, w.evidence) === undefined);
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
          // ⚠️ 呼び出しごと try の中に置く —— api の差し替え（古い試験の mock 等）で
          //    関数が無くても、同期の TypeError で画面ごと落とさない
          const res = await slipApi.idThumbs(chunk.map((c) => c.id), controller.signal);
          if (!live) return;
          const byId = new Map((Array.isArray(res.data) ? res.data : []).map((r) => [r.slipId, r]));
          for (const c of chunk) {
            remember(owner, c.id, { evidence: c.evidence, record: usable(byId.get(c.id)) });
          }
        } catch {
          // 取れなかった行は控えに入れない（次にこの頁を開いたときにもう一度だけ引く）。
          // この頁のあいだは「取り終えた」扱いで空の枠 —— 自動では再試行しない
          if (!live) return;
        }
      }
      if (live) setDoneMark(mark);
    })();
    return () => {
      live = false;
      controller.abort();
    };
    // mark は owner と key から決まる
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [owner, key]);

  const viewFor = useCallback(
    (slip: Pick<Slip, 'id' | 'idEvidence'>): HistoryIdThumbView | null => {
      if (!wantsIdThumb(slip)) return null;
      const evidence = idEvidenceKind(slip.idEvidence)!;
      const entry = peek(owner, slip.id, evidence);
      if (entry) {
        const src = thumbSrc(entry.record);
        return src && entry.record ? { status: 'ready', src, record: entry.record } : { status: 'empty' };
      }
      // この頁の取得が終わっている（＝失敗した・控えから押し出された）なら空の枠
      if (doneMark === mark) return { status: 'empty' };
      return { status: 'loading' };
    },
    [doneMark, mark, owner],
  );

  const recordFor = useCallback(
    (slip: Pick<Slip, 'id' | 'idEvidence'>): SlipIdThumb | null | undefined => {
      const evidence = idEvidenceKind(slip.idEvidence);
      if (!evidence) return undefined;
      return peek(owner, slip.id, evidence)?.record;
    },
    // 控えは module 側の Map —— 取り終えた印（doneMark）が進んだら読み直す
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [doneMark, owner],
  );

  return { viewFor, recordFor };
}
