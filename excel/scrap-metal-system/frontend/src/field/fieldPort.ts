/**
 * 外場の画面 ↔ 後端の継ぎ目。画面はこの形だけを知り、本物（/field-agent/*・X-Field-Key）と
 * 草稿・截图用の偽物（fakeFieldPort）を差し替えられるようにする。
 */
import type { FieldHistoryOutcome } from './realFieldLaunch';
import type { FieldNamedProduct } from './fieldDataI18n';
import type { FieldCell, FieldPlateValue, FieldRow, FieldTab } from './fieldModel';
import type { FieldScaleClient } from './realFieldScale';

/** /field-agent/catalog の 1 品（単価は持たない —— 外場には値段を一切渡さない・大王 10-17） */
export type FieldCatalogItem = FieldNamedProduct & {
  id: string;
  category: string | null;
  unit: string | null;
  defaultDustRate: string | null;
  defaultDeduction: string | null;
};

export type FieldHistoryEntry = {
  workId: string;
  sentAt: string; // HH:mm
  vehicleNo: string;
  plate: FieldPlateValue;
  itemCount: number;
  netTotal: number;
  /** その来場がいまどうなったか（後端 field-launch/1 の履歴）。無ければ印刷済みとして出す（前の作り） */
  outcome?: FieldHistoryOutcome;
  /** 内場が「同じ荷」で閉じたときの伝票番号 */
  closedSlipNo?: number | null;
  /** その来場の日（JST・7日間の見出し用） */
  dateJst?: string;
  /** 印刷した伝票の番号・その伝票が作廃されたか（D 草稿 v5「作廃（内場）」） */
  slipNo?: number | null;
  voided?: boolean;
  /** 誰が消したか（外場の端末名・管理者の名）。引けなければ null */
  deletedBy?: string | null;
  /** 外場がまだ入力中のうちに内場が印刷した：そのとき外場に入っていた中身（「外場で入力中だった内容 ›」） */
  typed?: { productName: string; net: number }[] | null;
};

export type FieldPortEvent =
  | { kind: 'tabs'; tabs: FieldTab[] }
  /** 内場が印刷して採用した（⑤ タブを閉じて黒い通知） */
  | {
    kind: 'printed'; workId: string; vehicleNo: string;
    /** 戻されたまま内場が署名なしで強制印刷した（D 草稿 v2 f）。消える通知ではなく「わかった」まで残す */
    forced?: boolean;
    /** 戻された後に外場が直した行の数（伝票には入っていない） */
    unsent?: number;
    printedAt?: number;
    /** 伝票番号（「1234 は伝票 No.101500 になりました」・旧い後端は無い） */
    slipNo?: number | null;
  }
  /** 内場の管理者が消した（D 草稿 v5：タブを消して「車番 N は内場で削除されました」）。office＝戻した札を内場が閉じた（「内場で N を閉じました」・10-24） */
  | { kind: 'deleted'; workId: string; vehicleNo: string; office?: true }
  /** 内場から戻ってきた（④ チン） */
  | { kind: 'returned'; workId: string }
  /** 班次が閉じた・事務所がこの端末を外した（接続コード画面へ戻る・⑤） */
  | { kind: 'ended' };

/** 車番候補 1 件（後端は車牌だけを返す・客の名前／住所／電話は持たない・裁定 仮番） */
export type FieldPlateCandidate = { number: string; region: string | null; class: string | null; kana: string | null };
/** 車番候補の答え: 読めた（0 件は items=[]）／通信失敗／取り消された（車番が変わった・時間切れ） */
export type FieldPlateCandidatesResult =
  | { ok: true; number: string; items: FieldPlateCandidate[] }
  | { ok: false; status?: number }
  | { aborted: true };
/** この車のいつもの（GET /field-agent/usual-products・裁定 162〔仮番〕）。vehicle＝この車の最近 5 枚・shop＝全店 90 日。どちらも枚数の多い順・最大 6 */
export type FieldUsualProduct = { productId: string; count: number };
export type FieldUsualProductsResult =
  | { ok: true; number: string; vehicle: readonly FieldUsualProduct[]; shop: readonly FieldUsualProduct[] }
  | { ok: false; status?: number }
  | { aborted: true };

/** 品目選びの大分類（GET /field-agent/product-categories）。PC の商品管理の分類を同じ並びで・名前と色だけ（color は '' か #rrggbb） */
export type FieldProductCategory = { name: string; color: string };
export type FieldProductCategoriesResult =
  | { ok: true; categories: readonly FieldProductCategory[] }
  | { ok: false; status?: number }
  | { aborted: true };

/** 備考の「よく使う備考」（GET /field-agent/remarks）。PC 開単の備考の▼と同じ一覧・同じ順・字だけ（12 件まで） */
export type FieldCommonRemarksResult =
  | { ok: true; remarks: readonly string[] }
  | { ok: false; status?: number }
  | { aborted: true };

export interface FieldPort {
  catalog(): Promise<FieldCatalogItem[]>;
  /** いま開いているタブ（今日・未採用）。並びは開いた順 */
  openTabs(): Promise<FieldTab[]>;
  createWork(vehicleNo: string): Promise<FieldTab>;
  /** vehicleNo は「車番はあとで」の来場に後から車番を入れるとき（10-26 裁定 140）。省けば今の車番のまま */
  amendPlate(tab: FieldTab, plate: FieldPlateValue, vehicleNo?: string): Promise<FieldTab>;
  /** この車番で前に来た車の車両詳細（無い端末では候補を出さず今のまま車両詳細へ）。投げずに 3 種の答えを返す */
  plateCandidates?(vehicleNo: string, opts: { signal: AbortSignal }): Promise<FieldPlateCandidatesResult>;
  /** 品目を選ぶ層の上段「この車のいつもの」の材料。無い端末では上段を全店の枠のまま空で出す（下の 12 分類は動く）。投げない */
  usualProducts?(vehicleNo: string, opts: { signal: AbortSignal }): Promise<FieldUsualProductsResult>;
  /** 鍵盤を開いた行に「現場が触っている」札を出す（enter→25 秒ごとに renew→閉じたら leave・#1478）。無い端末では出さない。投げない */
  presence?(workId: string, lineId: string, action: 'enter' | 'renew' | 'leave'): void;
  /** 大分類の名前と並び（PC の商品管理と同じ）。無い端末・読めないときは品目の分類名を出てきた順に並べる。投げない */
  productCategories?(opts: { signal: AbortSignal }): Promise<FieldProductCategoriesResult>;
  /** 備考の面板の「よく使う備考」。無い端末・読めないときは釦を出さない（字を打つ欄だけ・従来どおり）。投げない */
  commonRemarks?(opts: { signal: AbortSignal }): Promise<FieldCommonRemarksResult>;
  /** 行を書く（新しい行は readingId が null）。返り値は後端が確かめた後のタブ */
  saveRow(tab: FieldTab, row: FieldRow): Promise<FieldTab>;
  /** この行（新しい行の仮キー）で試した読取（書けた・書けずに止まった）。無ければ null。書けなかった行に覚えて、作り直した画面で結ぶ */
  attemptOf?(tab: FieldTab, row: FieldRow): string | null;
  removeRow(tab: FieldTab, row: FieldRow): Promise<FieldTab>;
  saveRemark(tab: FieldTab, remark: string): Promise<FieldTab>;
  send(tab: FieldTab): Promise<FieldTab>;
  /** 来場を外場で削除（伝票になっていなければ送信済み・戻り後・内場にタブがあっても消せる・大王 10-23。後端が最後に判定） */
  discard(tab: FieldTab): Promise<void>;
  /** ⑥「結果を確認」：つながったら前回の送信が届いたかを読み直す（二重に送らない） */
  recheck(): Promise<FieldTab[]>;
  history(dateJst: string): Promise<FieldHistoryEntry[]>;
  subscribe(listener: (e: FieldPortEvent) => void, onOnline: (online: boolean) => void): () => void;
  /** 強制印刷の知らせで「わかった」を押した（覚えている知らせを消す。画面を作り直しても出し続けるのはそれまで） */
  ackForced?(workId: string): void;
  /** 外場がこの行の欄で「決定」した＝外場の数を採った: 「内場が変更」の札を外す（裁定 278〔仮番〕）。残った札（officeMarkedCells）を返す。知らない車は null */
  ackOfficeChanged?(workId: string, readingId: string, cells: FieldCell[]): string[] | null;
  /** 秤の自動読取（重量鍵盤の「↓」）。無ければ秤は無い＝鍵盤は今までどおり */
  scale?: FieldScaleClient;
}

export class FieldPortError extends Error {
  constructor(public readonly code: string, public readonly retryable: boolean) {
    super(code);
  }
}
