import client from './client';
import { LONG_API_TIMEOUT_MS } from './apiTimeouts';

/**
 * 便4 法定台帳。全エンドポイント <b>ADMIN のみ</b>。
 *
 * ⚠️ 後端が未デプロイの間は 404 が返る。呼び出し側はエラーバナーではなく
 * 「まだ利用できません」の空表示に落とすこと（syncHealth と同じ作法）。
 *
 * ⚠️ この通路から証件セット（証件の氏名・住所・番号）は 1 文字も出てこない。
 * 台帳の表にそもそも入っていない（裁定 C-0 / G4b）。
 */
/** 欠けの内訳（伝票の今の状態）。合計は欠けの件数と一致する */
export interface LedgerGapBreakdown {
  purchase: number;
  sale: number;
  saved: number;
  voided: number;
  deleted: number;
}

export interface ComplianceGap {
  /** 数えた窓の始まり（直近 12 か月） */
  from: string;
  to: string;
  /** 窓の中の母数。0 のときは「異常なし」ではなく「まだ何も無い」 */
  total: number;
  copperTotal: number;
  copperMissingId: number;
  highValueTotal: number;
  highValueMissingId: number;
  withAddress: number;
  withOccupation: number;
  /** 写しは在るが期限切れ。「欠け」とは別に数える */
  expiredId: number;
  /** 写しは在るが期限が読めない。期限切れとは別 */
  unreadableExpiry: number;
  /** 年齢が無いために台帳の判定が要対応の行（年齢があれば確認済・v3.2 T2b②。判定は台帳と同じ関数） */
  missingAge: number;
  /** false = 職業はそもそも集めていない（0 件と言い分けるための印） */
  occupationColumnExists: boolean;
  /** 銅で写しなしの内訳（旧後端には無い） */
  copperMissingBreakdown?: LedgerGapBreakdown;
  /** 1 万円以上で写しなしの内訳（旧後端には無い） */
  highValueMissingBreakdown?: LedgerGapBreakdown;
}

/**
 * これまでに刷った物 1 件。<b>PDF のバイト列は返ってこない</b>
 * （一覧に数 MB を混ぜない設計）。指紋と条件だけで、古い紙そのものは取り出せない。
 * 後端は JdbcTemplate の生の列名で返すので snake_case。
 */
export interface LedgerArchive {
  id: number;
  book_kind: string;
  criteria_json: string;
  row_count: number;
  /** 🔴 実際に出来た枚数（2026-09-18 以降。それ以前は行数から割った嘘の値） */
  page_count: number;
  sha256: string;
  printed_by: string;
  printed_at: string;
}

/** 裁定 92: 強制印刷で「未確認・要補完」の 1 行。伝票が物理削除された行は slipId・slipStatus が null */
export interface LedgerNeedsCompletionRow {
  slipId: number | null;
  slipNo: number;
  transactedOn: string;
  counterpartyName: string | null;
  totalAmount: number;
  slipStatus: string | null;
  reasonText: string;
}

/** 署名を結んだ後に台帳を書き直せなかった行の 1 行（番号と結んだ時刻だけ・客の資料は返らない） */
export interface StaleAfterSignRow {
  slipNo: number;
  /** 受付（署名）を伝票に結んだ時刻（JST の ISO・秒以下あり） */
  attachedAt: string | null;
}

/** `GET /legal-ledger/stale-after-sign` と `POST /legal-ledger/refresh-stale-after-sign` の返事 */
export interface StaleAfterSign {
  count: number;
  slipNos: number[];
  applied: boolean;
  rewritten: number;
  remaining: number;
  /** 一覧（最大 200 行）。書き直した後は「まだ当たる行」。旧い後端には無い */
  rows?: StaleAfterSignRow[];
}

export const legalLedgerApi = {
  needsCompletion: () => client.get<LedgerNeedsCompletionRow[]>('/legal-ledger/needs-completion'),
  complianceGap: () => client.get<ComplianceGap>('/legal-ledger/compliance-gap'),
  pending: () => client.get<{ pending: number }>('/legal-ledger/pending'),
  backfill: () => client.post<{ filled: number; pending: number }>('/legal-ledger/backfill', null, { timeout: LONG_API_TIMEOUT_MS }),

  /**
   * 署名後の台帳補い（監査 2026-11-13 08-swallow P1・大王 11-14「做小画面，管理员自己点」）。
   * 数えるだけ（書かない）。{@code from} は結んだ日がこの日以降（yyyy-MM-dd）。
   */
  staleAfterSign: (from: string) =>
    client.get<StaleAfterSign>('/legal-ledger/stale-after-sign', { params: { from } }),
  /** 上の行を 1 行ずつ書き直す。⚠️ 生産の台帳を書く（前の内容は変更の記録に残る）。押す前に必ず確認を出す */
  refreshStaleAfterSign: (from: string) =>
    client.post<StaleAfterSign>('/legal-ledger/refresh-stale-after-sign', null,
      { params: { from }, timeout: LONG_API_TIMEOUT_MS }),

  /** 刷る前に母数だけ数える（裁定 18: 母数を見せてから刷らせる） */
  count: (params: Record<string, string>) =>
    client.get<{ count: number }>('/legal-ledger/count', { params }),

  archives: () => client.get<LedgerArchive[]>('/legal-ledger/archives'),

  /**
   * 紙を刷る。⚠️ <b>この呼び出しには副作用がある</b> —— 後端は同じ便で
   * 刷った物を凍結して保管する（裁定 18）。「とりあえず押してみる」が
   * 保管を 1 件増やすので、画面は押す前に母数を見せること。
   */
  printPdf: (params: Record<string, string>) =>
    client.get('/legal-ledger/print', { params, responseType: 'blob', timeout: LONG_API_TIMEOUT_MS }),
  /**
   * 保管した 1 枚を<b>そのバイト列のまま</b>取り出す（裁定 18）。
   *
   * <p>🔴 刷り直しは代わりにならない —— 生成時刻が PDF に埋まるので指紋が必ず変わり、
   * 顧客名の訂正や作廃があれば中身まで変わる。取り出せなければ保管は<b>書くだけの箱</b>。</p>
   *
   * <p>⚠️ これは<b>保管を増やさない</b>（`/print` と違って archive し直さない）——
   * 増やすと「何回出したか」が数えられなくなる。</p>
   */
  archivedPdf: (id: number) =>
    client.get(`/legal-ledger/archives/${id}/pdf`, { responseType: 'blob', timeout: LONG_API_TIMEOUT_MS }),

  /**
   * 調べるための Excel。<b>紙とは役割が違う</b> —— こちらは凍結も保管もしない
   * （だから押しても保管は 1 件も増えない）。
   */
  exportXlsx: (params: Record<string, string>) =>
    client.get('/legal-ledger/export.xlsx', { params, responseType: 'blob', timeout: LONG_API_TIMEOUT_MS }),

  /** 明細だけの CSV（UTF-8 BOM + LF）。税理士や他の系へ渡す用 */
  exportCsv: (params: Record<string, string>) =>
    client.get('/legal-ledger/export.csv', { params, responseType: 'blob', timeout: LONG_API_TIMEOUT_MS }),
};
