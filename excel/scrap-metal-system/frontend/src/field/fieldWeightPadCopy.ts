/**
 * 全画面の重量鍵盤（手套版 PR4）だけの文言。四語・形は fieldCopy と同じ（Record<FieldLang, …>）。
 * fieldCopy.ts は 2.3 の便が触るので、鍵盤の新しい字はここへ分けた（2.0 11-11 分担）。
 * 「車番を入れると送れます」は fieldCopy の sendNeedsPlate を使う（裁定 249・送信釦と同じ字）。
 */
import type { FieldLang } from './fieldCopy';

export type FieldWeightPadCopy = {
  /** 全画面には「鍵盤の外」が無いので取消の釦（打った字を捨てて明細へ戻る） */
  cancel: string;
  /** 書いて次の品目へ */
  decideNext: string;
  /** 書いて送信（最後の行で） */
  decideSend: string;
  /** 「＋」で足した合計の見出し */
  sum: string;
  /** 鍵盤の上の札「総重量｜引く」の引く（紙のメモ版・大王 11-12 問答卡）。皮重・ダスト・重量引はこの札の中 */
  tabDed: string;
  /** 引く札の小字: 何も引いていない */
  dedNone: string;
};

export const FIELD_WEIGHT_PAD_COPY: Record<FieldLang, FieldWeightPadCopy> = {
  ja: { cancel: '取消', decideNext: '決定→次の品目', decideSend: '決定して送信', sum: '合計', tabDed: '引く', dedNone: 'なし' },
  zh: { cancel: '取消', decideNext: '确定→下一个品名', decideSend: '确定并发送', sum: '合计', tabDed: '扣减', dedNone: '无' },
  en: { cancel: 'Cancel', decideNext: 'OK → next item', decideSend: 'OK & send', sum: 'Total', tabDed: 'Deduct', dedNone: 'None' },
  vi: { cancel: 'Hủy', decideNext: 'Xác nhận → mặt hàng kế', decideSend: 'Xác nhận và gửi', sum: 'Tổng', tabDed: 'Trừ', dedNone: 'Không' },
};
