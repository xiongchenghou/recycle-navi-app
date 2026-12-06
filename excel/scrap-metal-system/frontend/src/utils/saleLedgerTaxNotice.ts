import type { InspectionSlip, InspectionTaxReport } from '../api/salesRecords';

/**
 * 売鉄記録の抽屉「この月はもう税理士資料を作ってある」の注意（第 3 便 B・裁定 261）。
 *
 * none  = 注意なし（その月は作っていない／作った後の日時の伝票／旧い後端）
 * ask   = まだ聞いていない。明細と「売上に入れる」を押す前に 1 度だけ聞く
 * known = 聞いてある（押した）か、もう直してある。聞き直さず、同じ席に事実だけ置く
 *
 * 判断はここだけ（JSX に条件を書かない）。「聞いた」は版ごと —— 税理士資料を作り直せば次に直すときもう一度聞く。
 */
export type TaxNotice =
  | { kind: 'none' }
  | { kind: 'ask' | 'known'; yearMonth: string; month: number; madeOn: string; version: number; ackKey: string };

type NoticeSlip = Pick<InspectionSlip, 'slipId' | 'taxNotice'>;

/** この画面で「分かった、直す」を押した印（組 × 版）。記録の送信に失敗しても押した事実は画面に残す */
export const taxAckKey = (groupKey: string, version: number) => `${groupKey}@${version}`;

/** 「11/11」（作った日。後端の時刻は JST の壁時計の文字列なので、文字のまま読む＝端末の時区に引きずられない） */
export function taxMadeOn(generatedAt: string): string {
  const m = /^\d{4}-(\d{2})-(\d{2})/.exec(generatedAt ?? '');
  return m ? `${Number(m[1])}/${Number(m[2])}` : '';
}

export function groupTaxNotice(
  group: { key: string; date: string; slips: NoticeSlip[] },
  reports: Record<string, InspectionTaxReport> | null | undefined,
  pressed: ReadonlySet<string>,
): TaxNotice {
  const hit = group.slips.filter(s => s.taxNotice != null);
  if (hit.length === 0) return { kind: 'none' };
  const yearMonth = group.date.slice(0, 7);
  const report = reports?.[yearMonth];
  // 版が読めないときは言わない（「第 ? 版」と書いて聞くより、聞かない。後端は「分かった」が無くても直すのを断らない）
  if (!report) return { kind: 'none' };
  const ackKey = taxAckKey(group.key, report.version);
  const known = pressed.has(ackKey) || hit.some(s => s.taxNotice?.acked || s.taxNotice?.touched);
  return { kind: known ? 'known' : 'ask', yearMonth, month: Number(yearMonth.slice(5, 7)), madeOn: taxMadeOn(report.generatedAt), version: report.version, ackKey };
}

/** 「分かった」を残す伝票（その版が効いていて、まだ押していないものだけ。後端も同じ絞りをする） */
export function taxAckTargets(slips: NoticeSlip[]): number[] {
  return slips.filter(s => s.taxNotice != null && !s.taxNotice.acked).map(s => s.slipId);
}
