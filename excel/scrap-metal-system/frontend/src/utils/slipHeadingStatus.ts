/**
 * 品目明細の見出し・伝票番号の席に出す札の割り振り（方案 A・大王 11-07 問答卡・D 草稿 YJV4ZUANQkSnHW85GLiUaF）。
 *
 * <p>席の幅は窓の幅だけで決まる（裁定 111）。札が何枚あっても<b>見せるのは 1 枚</b>、残りは「+N」に畳んで
 * 押すと浮き層で見せる —— 札が増えて右の釦を押し出していたのが 11-07 の崩れの一因。</p>
 *
 * <p>見せる 1 枚の優先: 強制印刷の印（裁定 92「伝票番号の横」）→ 状態（印刷済・作廃）→ 閲覧中 → 計上済。
 * 送信済み（Mail/LINE/Slack）と写真の釦は札の席を取らず、いつも「+N」の中。</p>
 */
export type HeadingStatusKey = 'forcedPrint' | 'status' | 'viewMode' | 'accounting' | 'actions' | 'photo';

export interface HeadingStatusInput {
  forcedPrint: boolean;
  status: boolean;
  viewMode: boolean;
  accounting: boolean;
  actions: boolean;
  photo: boolean;
}

export interface HeadingStatusPlan {
  primary: HeadingStatusKey | null;
  more: HeadingStatusKey[];
}

const PRIMARY_ORDER: HeadingStatusKey[] = ['forcedPrint', 'status', 'viewMode', 'accounting'];
const MORE_ORDER: HeadingStatusKey[] = ['forcedPrint', 'status', 'viewMode', 'accounting', 'actions', 'photo'];

export function headingStatusPlan(input: HeadingStatusInput): HeadingStatusPlan {
  const primary = PRIMARY_ORDER.find(key => input[key]) ?? null;
  return { primary, more: MORE_ORDER.filter(key => input[key] && key !== primary) };
}
