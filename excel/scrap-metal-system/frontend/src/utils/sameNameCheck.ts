import { customerIsSellTarget } from './slipTypeGuard';
import type { Customer } from '../types';

/**
 * 開単の同名確認（裁定 227〔仮番〕・D 草稿 MQAsajdHNMLUEojvup61BF）。
 * 全半角を揃え（NFKC）、空白と法人格（株式会社・有限会社・合同会社・合資会社・合名会社とその略称）を落として比べる。
 * ㈱・（株）は NFKC で (株) になる（㈲・㈾・㈴ も同じ）。後端 `SameNameKey.of` と同じ式。
 */
export function sameNameKey(name: string | null | undefined): string {
  return (name ?? '').normalize('NFKC').replace(/\s|\(株\)|株式会社|\(有\)|有限会社|\(同\)|合同会社|\(資\)|合資会社|\(名\)|合名会社/g, '');
}

/**
 * 保存の前に同名を探すか。探すなら比べる鍵、探さないなら null。
 * 客を選んでいない新規だけ・車号と名前の両方がある時だけ（下で客を自動作成する条件と同じ）。
 * OCR 受付の途中は証件の認人に任せる。「新しいお客様」と答えた名前は、名前を変えるまで聞き直さない。
 */
export function sameNameLookupKey(tab: { customerId?: number | null; customerName?: string | null; plateNo?: string | null },
  opts: { counterActive: boolean; decidedKey: string | null; requirePlate?: boolean }): string | null {
  // 車号の条件は保存時だけ（自動作成の条件）。渡す前は車号なしの受付も新しいお客様の道へ行くので名前だけで探す
  if (tab.customerId || !tab.customerName || (opts.requirePlate !== false && !tab.plateNo) || opts.counterActive) return null;
  const key = sameNameKey(tab.customerName);
  return key === '' || key === opts.decidedKey ? null : key;
}

/** 候補の札（売り先／法人）。絞り込みは後端で済んでいて、ここは見せ方だけ */
export function sameNameTags(c: Customer): Array<'sellTarget' | 'corporate'> {
  const tags: Array<'sellTarget' | 'corporate'> = [];
  if (customerIsSellTarget(c)) tags.push('sellTarget');
  if (c.dataStatus?.name === 'CORPORATE') tags.push('corporate');
  return tags;
}

/**
 * 「OCR へ渡す」の前にも同名・登録番号を探すか（2026-11-13 本番・車号 1199 の法人）。
 * 既存の法人を選ばずに名前だけ打って渡すと、iPad は「新しいお客様」の道を通り、会社名の頁も出ず、
 * 証件の運転手が個人として作られた。保存の時に気づいても、もう受付は走っている。だから渡す前に聞く。
 * 客を選んでいない時だけ・自動の再送（expected あり）では聞かない。探す・聞くの中身は保存時と同じ。
 */
export function handoffNeedsSameNameCheck(tab: { customerId?: number | null } | null | undefined, retry: boolean): boolean {
  return !retry && !!tab && !tab.customerId;
}
