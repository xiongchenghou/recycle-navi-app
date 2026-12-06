/**
 * 個人事業主の伝票の名義（屋号／個人）— 大王 2026-10-30 問答卡＋10-31 D 草稿 v2（K6t6ZYrWzBgCeAp5Jvw8Ma）・V192〔仮番〕。
 *
 * - 档案の区分が<b>明示の</b>個人事業主（SOLE_PROPRIETOR）で、屋号か登録番号を持つ客だけ開関を出す。
 * - 既定は屋号（屋号＋番号を刷る）。「個人」はその伝票だけ本人の名前・番号なし。
 * - 選んだ名義は<b>その客について</b>だけ効く（`modeFor` が今の客と違えば既定へ戻る＝次の伝票・客の選び直しで屋号へ）。
 * - 客が iPad で「番号が違います」と言った伝票（CUSTOMER_DENIED）は、屋号のまま番号だけ刷らない印を保つ。
 *
 * 伝票の customerName は常に本人の名前（台帳）。紙の宛名だけ後端が printedTradeName で差し替える。
 */
export type SlipNameMode = 'TRADE' | 'PERSONAL';

export interface SlipNameInput {
  customerId?: number | null;
  /** 档案に<b>明示</b>された区分（推定は使わない —— 刷る・刷らないを推定で決めない） */
  storedKind?: string | null;
  tradeName?: string | null;
  registration?: string | null;
  mode?: SlipNameMode | null;
  /** mode を選んだときの客。今の客と違えば mode は無かったことになる */
  modeFor?: number | null;
  /** 読み込んだ伝票に付いていた「刷らない理由」 */
  loadedSuppressed?: string | null;
}

export interface SlipNameChoice {
  /** 名義の開関を出すか */
  switchVisible: boolean;
  mode: SlipNameMode;
  /** 保存で送る値（null は「屋号なし・理由なし」として送る） */
  printedTradeName: string | null;
  invoiceNumberSuppressed: 'PERSONAL' | 'CUSTOMER_DENIED' | null;
}

const clean = (v?: string | null) => (v ?? '').trim();

export function slipNameChoice(input: SlipNameInput): SlipNameChoice {
  const trade = clean(input.tradeName);
  const visible = input.customerId != null && input.storedKind === 'SOLE_PROPRIETOR'
    && (trade !== '' || clean(input.registration) !== '');
  const denied = input.loadedSuppressed === 'CUSTOMER_DENIED' ? 'CUSTOMER_DENIED' as const : null;
  if (!visible) {
    return { switchVisible: false, mode: 'TRADE', printedTradeName: null, invoiceNumberSuppressed: denied };
  }
  const chosen = input.mode != null && input.modeFor === input.customerId ? input.mode : null;
  const mode: SlipNameMode = chosen ?? 'TRADE';
  if (mode === 'PERSONAL') {
    return { switchVisible: true, mode, printedTradeName: null, invoiceNumberSuppressed: 'PERSONAL' };
  }
  return { switchVisible: true, mode, printedTradeName: trade || null, invoiceNumberSuppressed: denied };
}

/** 読み込んだ伝票から名義を復元する（個人名義で保存した伝票は開き直しても個人のまま） */
export function slipNameModeFromSaved(slip: { customerId?: number | null; invoiceNumberSuppressed?: string | null }):
  { slipNameMode?: SlipNameMode; slipNameModeFor?: number } {
  return slip.invoiceNumberSuppressed === 'PERSONAL' && slip.customerId != null
    ? { slipNameMode: 'PERSONAL', slipNameModeFor: slip.customerId }
    : {};
}

/** タブから名義を決める（開関の表示と保存の送り値は同じ 1 本から） */
export function slipNameForTab(tab: {
  customerId?: number | null; customerSlipNameFor?: number | null; customerStoredKind?: string | null; customerTradeName?: string | null;
  customerInvoiceRegistration?: string | null; slipNameMode?: SlipNameMode; slipNameModeFor?: number;
  loadedInvoiceNumberSuppressed?: string | null; slipType?: string;
}): SlipNameChoice {
  // 販売は名義を切り替えない（宛名・番号は今までどおり）
  if (tab.slipType === 'SALE') {
    return { switchVisible: false, mode: 'TRADE', printedTradeName: null, invoiceNumberSuppressed: null };
  }
  // 屋号・区分は<b>取ってきた客</b>のものだけ使う。客を替えた直後（取得の未着・失敗）に前の客の屋号を刷らない
  const own = tab.customerId != null && tab.customerSlipNameFor === tab.customerId;
  return slipNameChoice({
    customerId: tab.customerId, storedKind: own ? tab.customerStoredKind : null, tradeName: own ? tab.customerTradeName : null,
    registration: tab.customerInvoiceRegistration, mode: tab.slipNameMode, modeFor: tab.slipNameModeFor,
    loadedSuppressed: tab.loadedInvoiceNumberSuppressed,
  });
}

/** 保存の送り値 */
export function slipNamePayload(tab: Parameters<typeof slipNameForTab>[0]) {
  const c = slipNameForTab(tab);
  return { printedTradeName: c.printedTradeName, invoiceNumberSuppressed: c.invoiceNumberSuppressed };
}

/** 档案に屋号の欄を出すか（区分を明示の個人事業主にした客だけ・D 草稿 v2） */
export function showsTradeName(storedKind?: string | null): boolean {
  return storedKind === 'SOLE_PROPRIETOR';
}

/** 「10/30 14:05 田中が登録」の文言の鍵と値。時刻は後端の LocalDateTime（JST の壁時計）をそのまま読む */
export function registrationEnteredText(at: string, by?: string | null):
  { key: 'customerDetail.registrationEntered' | 'customerDetail.registrationEnteredNoBy'; vars: { at: string; by?: string } } {
  const m = /^\d{4}-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(at);
  const when = m ? `${m[1]}/${m[2]} ${m[3]}:${m[4]}` : at;
  return by && by.trim()
    ? { key: 'customerDetail.registrationEntered', vars: { at: when, by: by.trim() } }
    : { key: 'customerDetail.registrationEnteredNoBy', vars: { at: when } };
}
