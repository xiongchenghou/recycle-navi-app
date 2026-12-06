import { previousProfilePage, profilePages, type CounterPartyKind, type CounterProfilePage } from './counterFlow';

/**
 * iPad 受付の「戻る」の行き先 —— <b>唯一の出どころ</b>（大王 2026-09-26 18:2x
 * 「输入车牌详细时，点击返回后，应该仅返回到一个页面，但是返回到扫描页面了…要全系统分析检查修改」）。
 *
 * <h2>規則: 1 層だけ戻る</h2>
 * <ol>
 *   <li>画面の中で子の層（電話の鍵盤・ナンバーの面板・編集の枠）が開いていれば、<b>それを閉じるだけ</b>。
 *       鍵盤・面板は下から出るので頁の「戻る」釦がその上に残る —— それを押すと頁ごと戻り、
 *       常連なら読み取りの頁まで飛んでいた（大王が踏んだ形）</li>
 *   <li>何も開いていなければ頁を 1 つ戻る。読み取りの頁へ戻ってよいのは、読み取りの<b>直後の頁</b>からだけ</li>
 *   <li>署名 → 最後の資料頁（法人は担当者の頁）／明細 → 署名</li>
 * </ol>
 */

/** 画面の中で開いている子の層。何も開いていなければ null */
export type CounterOpenLayer = 'phonePad' | 'editor' | null;

/** 画面の「戻る」を押したときの動き。判断はここだけ —— 画面は結果に従う */
export function counterFaceBack(open: CounterOpenLayer): 'CLOSE_LAYER' | 'PAGE' {
  return open ? 'CLOSE_LAYER' : 'PAGE';
}

export type CounterBackStep = 'PROFILE' | 'SIGNATURE' | 'DETAILS';

/** 頁・段を 1 つ戻る先。戻る先が無ければ null（釦を出さない） */
export function counterBackDestination(where: {
  step: CounterBackStep | string;
  page: CounterProfilePage;
  kind: CounterPartyKind;
  firstVisit: boolean;
}): { step: CounterBackStep; page: CounterProfilePage } | null {
  if (where.step === 'DETAILS') return { step: 'SIGNATURE', page: where.page };
  if (where.step === 'SIGNATURE') {
    const pages = profilePages(where.kind, where.firstVisit);
    return { step: 'PROFILE', page: pages[pages.length - 1]! };
  }
  const prev = previousProfilePage(where.page, where.kind, where.firstVisit);
  return prev ? { step: 'PROFILE', page: prev } : null;
}
