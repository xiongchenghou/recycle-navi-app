import type { CounterTabBadgeWire } from '../api/counter';
import type { TranslationKey } from '../i18n/types';

/**
 * PC のタブの角標（OCR iPad 流程改版 第②便・草稿 52HLVbtLd7ojozowwZKt12）。
 * 赤い四角＝要去帮（出たとき 2 秒だけ点滅）／橙の丸＝停太久／緑のチェック＝客已确认。
 * 🔴 知らせるだけ —— 窓を出さない・音を出さない・保存も印刷も止めない・タブを切り替えない（裁定 92・大王 09-26）。
 * 判断はここ（JSX に書かない）。色の基準と秒数は後端 `CounterTabletNoticeService` が持つ。
 */
export type TabBadgeTone = 'red' | 'orange' | 'green';

export interface TabBadgeView {
  tabId: string;
  tone: TabBadgeTone;
  titleKey: TranslationKey;
  titleParams?: Record<string, string | number>;
}

const TITLE: Partial<Record<string, TranslationKey>> = {
  OFFLINE: 'counterBadge.offline',
  WAIT_STAFF: 'counterBadge.waitStaff',
  SCAN_FAIL: 'counterBadge.scanFail',
  CAMERA: 'counterBadge.camera',
  CONTACT_MISSING: 'counterBadge.contactMissing',
  PLATE_NOT_MINE: 'counterBadge.plateNotMine',
  STALL_SCAN: 'counterBadge.stall.scan',
  STALL_PROFILE: 'counterBadge.stall.profile',
  STALL_SIGN: 'counterBadge.stall.sign',
  CONFIRMED_STALE: 'counterBadge.confirmedStale',
  CONFIRMED: 'counterBadge.confirmed',
};

/** 後端の角標 → 画面の角標。どのタブか・色・理由が欠けていれば出さない（知らない理由も出さない） */
export function counterTabBadgeView(wire: CounterTabBadgeWire | null | undefined): TabBadgeView | null {
  if (!wire?.pcTabKey || !wire.reason) return null;
  const tone = wire.tone === 'RED' ? 'red' : wire.tone === 'ORANGE' ? 'orange' : wire.tone === 'GREEN' ? 'green' : null;
  const titleKey = TITLE[wire.reason];
  if (!tone || !titleKey) return null;
  return { tabId: wire.pcTabKey, tone, titleKey, titleParams: { n: Math.max(0, Math.floor(wire.seconds ?? 0)) } };
}
