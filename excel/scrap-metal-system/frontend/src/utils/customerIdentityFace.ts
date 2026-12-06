import { splitFeatures } from './featureChips';
import { resolveCustomerKind, type CustomerKind } from './customerKind';
import { isCustomerFirstVisit } from './customerFirstVisit';

/**
 * 取引履歴の行で「この人は誰か」を見分けるための、画面に出す形。
 *
 * <h3>なぜ行にこれを出すのか</h3>
 * <p>本番の実測（後端 `CustomerService` の HARD_TO_TELL_SQL と V80 移行の頭注）では、
 * 活きている顧客 9,254 人の <b>67%</b> が「同じ車号に他人も居る」側に居り、一年 20,501 枚の
 * 伝票の <b>57%</b> がその車号に落ちて、うち <b>21%</b> は<b>その番号の常連ではない客</b>に
 * 切られていた。見分けがつかない顧客は 5,757 人。車号と名前だけでは足りない。</p>
 *
 * <p>開単画面の車号候補にはこの材料が既に出ている（`CustomerSearchDropdown`）。
 * 取引履歴には出ていなかった —— <b>機能が消えたのではなく、繋がっていなかった</b>。</p>
 *
 * <h3>判断をここに集める理由</h3>
 * <p>この画面群には行の描画テストがほとんど無い。条件を JSX に書くと誰も守れない
 * （このリポジトリが繰り返し踏んでいる形）。JSX は下の型を<b>読むだけ</b>にする。</p>
 */
export interface CustomerIdentityFace {
  /** 顧客マスタに紐付いているか。VBA 同期の古い伝票は紐付いていない */
  linked: boolean;
  /**
   * 後端の見分け材料がこの行に届いているか。
   *
   * <p>🔴 <b>これが無いと「情報が無い」と「取れなかった」を取り違える。</b>
   * 後端の充填は失敗しても一覧を返す設計（区分も特徴も null のまま）なので、
   * 素朴に「copiedAt が無い＝未コピー」と書くと、<b>充填が落ちた日に全行が赤い
   * 「免許証 未」になる</b>。判定材料は `customerHasPhoto` —— SQL の
   * `(NULLIF(photo,'') IS NOT NULL)` は必ず真偽を返すので、
   * <b>届いていれば必ず値が在る</b>。</p>
   */
  factsLoaded: boolean;
  /** 写真の在否。`unlinked` = 紐付いていないので置き場所が無い */
  photo: 'has' | 'none' | 'unlinked';
  /** その場で撮って足せるか（紐付いていて、まだ 1 枚も無いときだけ） */
  canAddPhoto: boolean;
  /** その顧客の通算何回目か。`unknown` は紐付いていないか VOID */
  seq: { kind: 'first' } | { kind: 'nth'; n: number } | { kind: 'unknown' };
  /** 特徴メモ（先頭から数個）。色チップも車型チップも<b>文字として</b>扱う */
  features: string[];
  /** 表示しきれなかった特徴の数 */
  featuresOverflow: number;
  /**
   * 身分証の控え。
   * <p>`missing` は<b>「無いと確かめられたとき」だけ</b>。材料が届いていなければ `unknown`。</p>
   */
  idDocument: 'missing' | 'copied' | 'unknown';
  /**
   * 行に札を出す顧客区分。<b>個人には札を出さない</b> —— 大多数が個人なので、
   * 全行に灰色の札が並ぶだけで何の情報にもならない（配色憲法の「一屏 5 箇所」も食い潰す）。
   */
  kindBadge: Exclude<CustomerKind, 'INDIVIDUAL'> | null;
  /** その札が人の申告か機械の推定か（ツールチップの文言が変わる） */
  kindSource: 'chosen' | 'inferred';
}

/** 行に出す特徴の数。4 つ目からは「+N」に畳む */
export const IDENTITY_FEATURES_SHOWN = 3;

/** {@link customerIdentityFace} が読む項目だけを抜き出した形（テストが伝票全体を作らずに済む） */
export interface CustomerIdentityInput {
  customerId?: number | null;
  customerSeq?: number | null;
  customerFirstVisit?: boolean | null;
  customerFeatures?: string | null;
  customerHasPhoto?: boolean | null;
  customerIdDocumentCopiedAt?: string | null;
  customerKind?: string | null;
  customerCategory?: string | null;
  customerCategoryCertain?: boolean | null;
  customerCategoryBasis?: string | null;
}

export function customerIdentityFace(slip: CustomerIdentityInput): CustomerIdentityFace {
  const linked = slip.customerId != null;
  // 後端が「この顧客を引けた」ことの唯一の印。上の factsLoaded の注記を見よ。
  const factsLoaded = linked && slip.customerHasPhoto != null;

  const allFeatures = factsLoaded ? splitFeatures(slip.customerFeatures) : [];
  const features = allFeatures.slice(0, IDENTITY_FEATURES_SHOWN);

  let photo: CustomerIdentityFace['photo'];
  if (!linked) photo = 'unlinked';
  else if (slip.customerHasPhoto === true) photo = 'has';
  else if (slip.customerHasPhoto === false) photo = 'none';
  else photo = 'unlinked'; // 材料が届いていない — 撮る先が確かめられないので誘わない

  let idDocument: CustomerIdentityFace['idDocument'] = 'unknown';
  if (factsLoaded) {
    idDocument = slip.customerIdDocumentCopiedAt ? 'copied' : 'missing';
  }

  let seq: CustomerIdentityFace['seq'] = { kind: 'unknown' };
  // 「初回」は first_visit だけで決める。seq==1 でも前から主档のある客は「1回目」（初回の札は出さない）
  if (isCustomerFirstVisit(slip)) seq = { kind: 'first' };
  else if (typeof slip.customerSeq === 'number' && slip.customerSeq >= 1) {
    seq = { kind: 'nth', n: slip.customerSeq };
  }

  // 区分の合成は既存の 1 か所に任せる。前端で 3 つ目の推定を書かない
  // （2026-09-05 に実際に書いてしまい、同日の便で消した事故がある）。
  const kindView = resolveCustomerKind({
    stored: slip.customerKind,
    inferred: factsLoaded ? slip.customerCategory : null,
    basis: slip.customerCategoryBasis,
    certain: slip.customerCategoryCertain,
  });
  const kindBadge =
    kindView.value === 'CORPORATE' || kindView.value === 'SOLE_PROPRIETOR'
      ? kindView.value
      : null;
  // 消去法で「個人」に落ちたものは札を出さない側なので、ここに来る推定は
  // どのみち法人か個人事業主 —— それでも source は区別して渡す（文言が違う）。
  const kindSource = kindView.source === 'chosen' ? 'chosen' : 'inferred';

  return {
    linked,
    factsLoaded,
    photo,
    canAddPhoto: photo === 'none',
    seq,
    features,
    featuresOverflow: Math.max(0, allFeatures.length - features.length),
    idDocument,
    kindBadge,
    kindSource,
  };
}
