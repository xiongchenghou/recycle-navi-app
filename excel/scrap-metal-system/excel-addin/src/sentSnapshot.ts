/**
 * 台帳の隠し列「送った中身」: 送った時（successChanges）・系統から来た時（webPull）の、人が書く欄の指紋。
 * 今の中身の指紋と違えば「送った後に Excel で直された」（drift.ts）。金額の変わらない直し（車号・顧客・備考）も見える。
 * 大王 11-24（A の問答卡「先上，车号客户另补」）
 */
import type { Row } from './ledger';

/** 人が書く欄（式・系統・状態の欄は入れない） */
const TEXT = ['区分', '支払', '車号', '顧客入力', '品名', '備考'] as const;
const NUM = ['総重量', '皮重', 'ダスト率入力', '重量引', '単価入力'] as const;

const txt = (v: unknown) => String(v ?? '').trim();
/** Excel が読み返す形の違い（'1280' と 1280・空と 0）では変わらない */
const num = (v: unknown) => {
  const s = txt(v);
  const n = Number(s); // 空は 0
  return Number.isFinite(n) ? String(n) : s;
};

export function sentSig(r: Row): string {
  return JSON.stringify([...TEXT.map((c) => txt(r[c])), ...NUM.map((c) => num(r[c]))]);
}
