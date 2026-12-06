/**
 * 国税庁の利用規約が定める免責文言。⚠️ i18n に入れない —— 訳すと規約の文言そのものではなくなる。
 * 日本語の定数のまま両言語で常駐表示する（注文システムの InvoiceRegistrationPicker と同じ規律）。
 */
export const DISCLAIMER_CORPORATE_NUMBER =
  'このサービスは、国税庁法人番号システムWeb-API機能を利用して取得した情報をもとに作成しているが、サービスの内容は国税庁によって保証されたものではない';
export const DISCLAIMER_QUALIFIED_INVOICE =
  'このサービスは、適格請求書発行事業者公表システムWeb-API機能を利用して取得した情報をもとに作成しているが、サービスの内容は国税庁によって保証されたものではない';

export default function Disclaimer() {
  return (
    <footer className="mx-auto w-full max-w-3xl px-4 pb-8 pt-4 text-[11px] leading-relaxed text-content-muted space-y-1" data-testid="disclaimer">
      <p>{DISCLAIMER_CORPORATE_NUMBER}</p>
      <p>{DISCLAIMER_QUALIFIED_INVOICE}</p>
    </footer>
  );
}
