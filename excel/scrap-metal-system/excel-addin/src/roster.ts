/**
 * 断網用の手元名簿（_顧客）。1 行 = 車号 × 客。
 *   - 档案の車号（/customers）
 *   - 伝票で使った別の車号（/excel/plate-roster: 法人の 2 台目・換車。オンラインの車号検索と同じ根拠）
 * 同じ車号に 2 人いれば 2 行（台帳の式も面板も「n 人該当・名前を入れて」になる＝オンラインと同じ扱い）。
 * 0 号（車号なしの印）と空は入れない。名簿に居ない客（休眠など）の伝票の車号は出さない。
 */
import type { CustomerCache } from './book';

interface ApiCustomer {
  id: number; name: string; plateNo?: string | null; region?: string | null; salesTaxRate?: number | null;
  corporate?: boolean | null; isSalesPartner?: boolean | null; hasSales?: boolean | null;
}
export interface PlateUse { plateNo: string; customerId: number }

/**
 * missing: 証件の写し（表・テスト以外）の無い客の id（顧客管理の /customers/search statusIdImage=MISSING と同じ判定）。
 * 印は個人だけ（法人・売り先・販売のある客は 107 と同じく対象外）。取れなかった（null）ときは前の名簿の印を引き継ぐ。
 */
export function buildRoster(list: ApiCustomer[], uses: PlateUse[], missing: Set<number> | null = null, prev: CustomerCache[] = []): CustomerCache[] {
  const byId = new Map(list.map((c) => [c.id, c]));
  const prevMissing = new Set(prev.filter((c) => c.idMissing).map((c) => c.id));
  const exempt = (c: ApiCustomer) => !!(c.corporate || c.isSalesPartner || c.hasSales);
  const isMissing = (c: ApiCustomer) => !exempt(c) && (missing ? missing.has(c.id) : prevMissing.has(c.id));
  const out: CustomerCache[] = [];
  const seen = new Set<string>();
  const add = (plate: string | null | undefined, c: ApiCustomer) => {
    const p = String(plate ?? '').trim();
    if (!p || p === '0') return;
    const k = `${p}\u0000${c.id}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ plateNo: p, name: c.name, id: c.id, region: c.region ?? '', salesTaxRate: c.salesTaxRate ?? null, ...(isMissing(c) ? { idMissing: true } : {}) });
  };
  for (const c of list) add(c.plateNo, c);
  for (const u of uses) {
    const c = byId.get(u.customerId);
    if (c) add(u.plateNo, c);
  }
  return out;
}

export function plateHits(roster: CustomerCache[], plate: string): CustomerCache[] {
  const p = plate.trim();
  return roster.filter((c) => c.plateNo === p);
}
