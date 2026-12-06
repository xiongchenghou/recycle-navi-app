import type { CounterPageCueInput } from './counterPageCue';

/**
 * 平板の今の様子を PC へ知らせる（OCR iPad 流程改版 第②便・大王 11-10「照这版做」）。
 * PC はその客のタブに 8px の角標を出す（赤＝要去帮・橙＝停太久・緑＝已确认）。
 *
 * 🔴 知らせは<b>客を止めない</b>。届かなくても画面は何も変わらない（黙って 1 回だけ送り直す）。
 * 判断はここの純関数だけ（JSX に書かない・並行窓口の作法⑦）。後端の口径は {@code CounterTabletNoticeService}。
 */
export type TabletNoticePage = 'scan' | 'profile' | 'sign' | 'details' | 'wait';
export type TabletNoticeFlag = 'SCAN_FAIL_3' | 'CAMERA_BLOCKED' | 'CONTACT_MISSING';

/** 読めなかった回数がこれ以上で「係員がご案内します」・PC は赤 */
export const SCAN_FAIL_STAFF_COUNT = 3;

/** 同じ頁に留まる間の送り直しの間隔（後端の再起動で内存の知らせが消えても、この間に戻る） */
export const TABLET_NOTICE_HEARTBEAT_MS = 30_000;

/** いまの頁。受付中でなければ null（送らない） */
export function counterTabletNoticePage(i: CounterPageCueInput): TabletNoticePage | null {
  if (i.face !== 'serving') return null;
  if (i.sale) return i.saleSigning ? 'sign' : 'details';
  if (i.companyFace) return i.companyFace === 'waiting' ? 'wait' : 'profile';
  if (i.step === 'SIGNATURE') return 'sign';
  if (i.step === 'DETAILS') return 'details';
  if (i.quick) return 'sign';
  if (i.step !== 'PROFILE') return 'scan';
  if (i.profilePage !== 'scan') return 'profile';
  if (i.scanPhase === 'WAITING_STAFF' || i.idFace === 'WAIT') return 'wait';
  return 'scan';
}

/** いまの状態。毎回全部を送る（後端は差し替え）。頁に合わない状態は送らない */
export function counterTabletNoticeFlags(i: {
  page: TabletNoticePage | null;
  scanPhase: string;
  scanFailCount: number;
  camera: string;
  /** 流の見立て。`PORTRAIT`（縦向き）は画面ではカメラが使えない便と同じ案内になる（scanFrameMessage）ので、PC へも同じく赤で知らせる */
  streamVerdict?: string | null;
  contactMissing: boolean;
}): TabletNoticeFlag[] {
  const out: TabletNoticeFlag[] = [];
  if (i.page === 'scan' && i.scanPhase === 'RETRY' && i.scanFailCount >= SCAN_FAIL_STAFF_COUNT) out.push('SCAN_FAIL_3');
  if (i.page === 'scan' && (i.camera === 'UNAVAILABLE' || i.camera === 'DENIED' || i.streamVerdict === 'PORTRAIT')) out.push('CAMERA_BLOCKED');
  if (i.page === 'profile' && i.contactMissing) out.push('CONTACT_MISSING');
  return out;
}

/** 同じ知らせを 2 度送らないための鍵。null＝送らない */
export function counterTabletNoticeKey(sessionId: string | null | undefined, page: TabletNoticePage | null,
                                       flags: readonly TabletNoticeFlag[], plateNotMine: boolean): string | null {
  if (!sessionId || !page) return null;
  return `${sessionId}|${page}|${[...flags].sort().join(',')}|${plateNotMine ? 1 : 0}`;
}

/* ── 部品から頁への合図（車が違うと押した・確認頁で電話住所が欠けている）。
      部品は深いところにあるので、属性を何段も通さずに合図で受け渡す（統計の trackCounterUx と同じ形） ── */
export type CounterTabletSignal = { kind: 'plateNotMine' } | { kind: 'contactMissing'; missing: boolean };
const listeners = new Set<(s: CounterTabletSignal) => void>();

export function emitCounterTabletSignal(signal: CounterTabletSignal): void {
  for (const fn of listeners) {
    try { fn(signal); } catch { /* 知らせは客を止めない */ }
  }
}

export function onCounterTabletSignal(fn: (s: CounterTabletSignal) => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
