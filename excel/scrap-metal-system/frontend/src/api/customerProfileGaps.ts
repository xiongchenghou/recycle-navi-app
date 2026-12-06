import client from './client';
import type { DocumentSide } from './idDocuments';

/**
 * 「顧客資料 未完成」の待办一覧（計画 §2.5 / §2.11 / §5.3）。
 *
 * <p>⚠️ 返るのは<b>顧客名・車号・時刻だけ</b>。画像も証件番号も含まない
 * （それらはログイン中の両ロール + 閲覧監査の口からしか出ない）。</p>
 *
 * <p>⚠️ Jackson の `non_null` で null の項目は<b>欄ごと消える</b>ので型は全部 optional。</p>
 */
export type ProfileGapKind = 'ID_DOCUMENT_UNREVIEWED' | 'ID_DOCUMENT_FAILED' | 'ADDRESS_MISSING';

export interface ProfileGapItem {
  kind: ProfileGapKind;
  customerId: number;
  customerName?: string;
  plateNo?: string;
  /**
   * 未確認の面。<b>画面はこれを使って確認の面を開く</b> ——
   * 「表」に固定すると、裏だけ未確認のとき空の面が開いて琥珀が降りない。
   */
  side?: DocumentSide;
  /** その写しが出来た時刻（＝いつから待っているか） */
  since?: string;
  /** 法人の司機の写しなら、その担当者（司機ごとに 1 行）。確認・反映にはこれを添える */
  contactId?: number;
  contactName?: string;
  lastTransactionAt?: string;
}

export interface ProfileGapView {
  /** 読んだが未確認の<b>顧客数</b>（人がやるのは「見比べて確認」） */
  unreviewedCount?: number;
  /**
   * 読み取りに<b>失敗</b>した顧客数（人がやるのは「撮り直すか手で入れる」）。
   * ⚠️ {@link unreviewedCount} と混ぜない —— 作業が違うので、混ぜると
   * 「確認」を押しても減らない数になる。
   */
  failedCount?: number;
  /**
   * 住所が空で<b>最近取引した</b>顧客数（＝画面に出す数・大王の裁定 2026-09-05 B 案）。
   * 全体を出すと動かない数になり、隣の「ゼロにできる数」まで無視される。
   */
  addressMissingCount?: number;
  /**
   * 住所が空の顧客数の<b>全体</b>。窓の外は消さずに「ほかに N 人」として小さく出す ——
   * 消すと「見えない＝無い」に化けて、帳簿要件の欠落が画面から蒸発する。
   */
  addressMissingTotal?: number;
  /** いちばん古い未確認の写しが出来た時刻。件数だけだと慣れるので経過日数を出す */
  oldestUnreviewedAt?: string;
  items?: ProfileGapItem[];
}

export const customerProfileGapApi = {
  /** @param kind 区分で絞る（省略なら全部）。数は絞っても全体のまま */
  list: (kind?: ProfileGapKind) =>
    client.get<ProfileGapView>('/customer-profile-gaps', kind ? { params: { kind } } : undefined),
};
