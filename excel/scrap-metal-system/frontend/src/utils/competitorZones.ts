import type { CompetitorPriceDTO } from '../api/competitorPrices';

/** 後端と同じ 8%。片方だけ直すと画面と通知で言うことが変わる */
const THRESHOLD_PERCENT = 8;

export type Zone = 'A' | 'B' | 'C';

/** 正規化後価格と自社価格の差（%）。null は「そもそも比べようがない」 */
function diffPercentOf(ourPrice: number | null, normalizedPrice: number | null): number | null {
  if (ourPrice == null || ourPrice === 0 || normalizedPrice == null) return null;
  return ((normalizedPrice - ourPrice) / ourPrice) * 100;
}

/**
 * A = 6 つのゲートを全部通り、かつ ±8% 以上離れている（今日判断するもの）
 * B = 全部通ったが差は小さい
 * C = どれかのゲートを落ちた（表示はするが、値段の根拠にはしない）
 */
export function zoneOf(row: CompetitorPriceDTO): Zone {
  if (!row.comparable) return 'C';
  const diffPercent = diffPercentOf(row.ourPrice, row.normalizedPrice);
  if (diffPercent == null) return 'C';
  return Math.abs(diffPercent) >= THRESHOLD_PERCENT ? 'A' : 'B';
}

/**
 * 差の向き。
 *
 * <p>大王裁定（2026-08-30）: 「競合が高い＝掉貨源リスク」「自社が高い＝耗利潤リスク」の
 * <b>両方向をリスクとして扱う</b>。以前 {@code ComparisonSummary} は自社が高い側を
 * 「自社有利」（青・好意的）と表示しており、日報の ±8% 両方向アラート方針と矛盾していた
 * （画面と通知が同じ乖離を「良い」「悪い」で逆に言っていた）。この関数と、それを消費する
 * 画面側は<b>日報と同じ口径</b>で統一する。</p>
 */
export type Direction = 'competitor_higher' | 'we_higher' | 'even';

export function directionOf(ourPrice: number | null, normalizedPrice: number | null): Direction | null {
  if (ourPrice == null || normalizedPrice == null) return null;
  if (normalizedPrice > ourPrice) return 'competitor_higher';
  if (normalizedPrice < ourPrice) return 'we_higher';
  return 'even';
}

/** C 区の各行に「なぜ比較できないか」を書くための文言 */
export function gateLabel(gate: string): string {
  switch (gate) {
    case 'REGION':     return '地域が違う（県外の相場は根拠にできません）';
    case 'MAPPING':     return '等級の対応が未確認';
    case 'FRESHNESS':   return '相手の更新が 10 日以上前';
    case 'PRICE_FORM':  return '下限表示（確定価格ではありません）';
    case 'TAX_BASIS':   return '税込／税抜が不明';
    case 'UNIT':        return '単位が違う（円/kg と 円/本 は比べられません）';
    default:            return gate;
  }
}

/** 1 つの競合の、1 つの自社品目に対する代表見積もり */
export interface ProductCell {
  /** 正規化後価格が最も高いもの（客は一番高い方へ持って行くため、これを代表にする） */
  quote: CompetitorPriceDTO;
  /** 同じ競合から同じ品目に他にも見積もりがあれば、選ばれなかった分（表示は行側の任意） */
  extra: CompetitorPriceDTO[];
}

/** 品目単位に畳んだ 1 行。画面はこれを並べるだけにする */
export interface ProductRow {
  productName: string;
  ourProductId: number | null;
  ourPrice: number | null;
  cells: Record<string, ProductCell | null>;
  /** 判断の根拠にした見積もり。比較できるものが 1 つも無ければ null（C 区） */
  driver: CompetitorPriceDTO | null;
  zone: Zone;
  direction: Direction | null;
  diffPercent: number | null;
  /** C 区のときだけ意味を持つ。全見積もりの failedGates の和集合 */
  failedGates: string[];
}

/**
 * {@link quotesByOurProduct} が束ねた「自社品目名 → 見積もり群」を、画面の 1 行（品目）に畳む。
 *
 * <p>複数の競合が同じ品目を指しているとき、判断の根拠は
 * <b>「比較可能な中で正規化後価格が最も高いもの」</b>（客は一番高く買う相手へ持って行く）。
 * 比較不可（ゲート落ち）の見積もりがどれだけ高くても根拠には使わない —
 * ここが {@link zoneOf} と揃っていないと、表の色と ±8% 判定が食い違う。</p>
 */
export function buildProductRows(
  byProduct: Map<string, CompetitorPriceDTO[]>,
  competitorCodes: readonly string[]
): ProductRow[] {
  const rows: ProductRow[] = [];

  for (const [productName, quotes] of byProduct) {
    const ourPrice = quotes.find((q) => q.ourPrice != null)?.ourPrice ?? null;
    const ourProductId = quotes.find((q) => q.ourProductId != null)?.ourProductId ?? null;

    const cells: Record<string, ProductCell | null> = {};
    for (const code of competitorCodes) {
      const forCode = quotes
        .filter((q) => q.competitorCode === code)
        .sort((a, b) => (b.normalizedPrice ?? -Infinity) - (a.normalizedPrice ?? -Infinity));
      cells[code] = forCode.length === 0 ? null : { quote: forCode[0], extra: forCode.slice(1) };
    }

    const comparable = quotes.filter((q) => q.comparable);
    const driver = comparable.length === 0 ? null : comparable.reduce((best, q) =>
      (q.normalizedPrice ?? -Infinity) > (best.normalizedPrice ?? -Infinity) ? q : best
    );

    const diffPercent = driver ? diffPercentOf(ourPrice, driver.normalizedPrice) : null;
    const direction = driver ? directionOf(ourPrice, driver.normalizedPrice) : null;
    const zone: Zone = driver && diffPercent != null
      ? (Math.abs(diffPercent) >= THRESHOLD_PERCENT ? 'A' : 'B')
      : 'C';

    const failedGates = [...new Set(quotes.flatMap((q) => q.failedGates ?? []))];

    rows.push({ productName, ourProductId, ourPrice, cells, driver, zone, direction, diffPercent, failedGates });
  }

  return rows;
}
