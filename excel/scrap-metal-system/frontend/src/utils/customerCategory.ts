/**
 * 顧客区分（法人 / 個人事業主 / 個人）の表示。
 *
 * <p><b>この値は推定である。</b> 顧客マスタに区分の列は無く、後端が社名と
 * インボイス登録番号から毎回導出している（CustomerCategoryResolver）。
 * 大王の裁定（2026-08-12）は「既存データから推定する」で、
 * 「推定は外れるし外れても気づきにくい」という懸念を承知の上での判断。</p>
 *
 * <p>だから画面の役目は、<b>断定できているものと消去法とを見た目で分けること</b>。
 * 実測では 9 割近く（8,932 件中 7,765 件）が消去法の「個人」に落ちる。
 * ここを法人と同じ濃さで描くと、確かめていない判定が確かめた顔をしてしまう。</p>
 */

import type { Slip } from '../types';
import type { TranslateParams, TranslationKey } from '../i18n';

/** 画面から渡す訳し手（util は文案を持たない — 大王の裁定 2026-09-17「中英日页面要一定分开」） */
type CategoryTranslate = (key: TranslationKey, params?: TranslateParams) => string;

export type CustomerCategory = 'CORPORATE' | 'SOLE_PROPRIETOR' | 'INDIVIDUAL';

export interface CustomerCategoryFace {
  /** 行に出す短い区分名。'—' 以外は i18n のキー（画面が t() を通す） */
  label: TranslationKey | '—';
  /** 配色の役割名。実クラスは画面側が持つ（色の正本は画面） */
  tone: 'corporate' | 'sole' | 'individual' | 'unknown';
  /** ツールチップ。何を根拠にそう出しているかを必ず含める */
  title: string;
  /** 断定できているか。false は控えめに描く */
  certain: boolean;
  /**
   * true = 取引した時点の控え（当時の事実）。false = 現在のマスタからの推定。
   *
   * <p>推定側は「顧客が今どうなっているか」を過去の伝票に映しているだけなので、
   * 顧客が会社になっていれば、個人と取引した当時の伝票も法人と出る。
   * 画面はこれを見分けられるように描くこと。</p>
   */
  fromSnapshot: boolean;
}

const LABELS: Record<CustomerCategory, TranslationKey> = {
  CORPORATE: 'history.customerCategory.corporate',
  SOLE_PROPRIETOR: 'history.customerCategory.sole',
  INDIVIDUAL: 'history.customerCategory.individual',
};

const TONES: Record<CustomerCategory, CustomerCategoryFace['tone']> = {
  CORPORATE: 'corporate',
  SOLE_PROPRIETOR: 'sole',
  INDIVIDUAL: 'individual',
};

/**
 * 顧客区分の顔。
 *
 * <p>区分が来ていない（顧客が紐付いていない／後端が古い）ときは「—」。
 * <b>ここで「個人」に倒さない</b> — 「分からない」と「個人だと判定した」は違う。
 * 倒すと、顧客リンクの切れた伝票が全部個人として集計に混ざる。</p>
 */
export function customerCategoryFace(
  slip: Pick<Slip,
    'customerCategory' | 'customerCategoryBasis' | 'customerCategoryCertain' | 'customerCategoryFromSnapshot'>,
  t: CategoryTranslate
): CustomerCategoryFace {
  const c = slip.customerCategory;
  if (c !== 'CORPORATE' && c !== 'SOLE_PROPRIETOR' && c !== 'INDIVIDUAL') {
    return {
      label: '—',
      tone: 'unknown',
      title: t('history.customerCategory.unlinked'),
      certain: false,
      fromSnapshot: false,
    };
  }
  const fromSnapshot = slip.customerCategoryFromSnapshot === true;
  const certain = slip.customerCategoryCertain !== false;
  const basis = slip.customerCategoryBasis || '';
  // 控えは「当時の記録」、控えが無ければ「今の情報からの推定」。
  // ここを混ぜると、顧客が会社になった瞬間に過去の伝票まで法人だったことにされる。
  const head = t(
    fromSnapshot ? 'history.customerCategory.headSnapshot' : 'history.customerCategory.headInferred',
    { label: t(LABELS[c]) }
  );
  // ⚠️ `basis` は**後端が組み立てた文**（日本語）。前端に訳す材料が無いのでそのまま出す。
  const tail = basis || t(
    fromSnapshot ? 'history.customerCategory.tailSnapshot' : 'history.customerCategory.tailInferred'
  );
  return {
    label: LABELS[c],
    tone: TONES[c],
    title: `${head} — ${tail}`,
    certain,
    fromSnapshot,
  };
}

/** 絞り込みの選択肢。値域の正本はここ。 */
export const CUSTOMER_CATEGORY_FILTER_OPTIONS: readonly {
  value: '' | CustomerCategory;
  label: string;
}[] = [
  { value: '', label: '全顧客区分' },
  { value: 'CORPORATE', label: '法人' },
  { value: 'SOLE_PROPRIETOR', label: '個人事業主' },
  { value: 'INDIVIDUAL', label: '個人' },
];
