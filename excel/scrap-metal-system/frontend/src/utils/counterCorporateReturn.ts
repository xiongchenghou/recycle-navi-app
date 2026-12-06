import type { CustomerContact, CustomerContactUpsertRequest } from '../types';

/**
 * 法人の受付から<b>返って来た物</b>を、どこへ書くかだけを決める（便5）。
 *
 * <h2>🔴 「返って来た＝客が確かめた」</h2>
 *
 * <p>ナンバーの裁定 71-1 と同じ作法 —— iPad は<b>客が触った物だけ</b>を返す。
 * 往復しただけの値で主档を上書きしない。ここで「空なら主档の値を使う」ような
 * 補完をすると、客が消した値が黙って生き返る。</p>
 *
 * <p>⚠️ 判断はここだけ。`SlipForm` に if を書くと、同じ規則が 2 か所に増える。</p>
 */

export interface CounterDeclaredCorporate {
  company: { name?: string; address?: string; phone?: string };
  contact: { id?: number; name?: string; furigana?: string; birthDate?: string; phone?: string };
}

/** `submittedJson` から法人の申告を取り出す。法人の便でなければ null。 */
export function parseCounterDeclaredCorporate(
  submittedJson?: string | null
): CounterDeclaredCorporate | null {
  if (!submittedJson || !submittedJson.trim()) return null;
  let raw: unknown;
  try { raw = JSON.parse(submittedJson); } catch { return null; }
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const declared = (raw as Record<string, unknown>)['declared'];
  if (declared == null || typeof declared !== 'object' || Array.isArray(declared)) return null;
  const d = declared as Record<string, unknown>;
  // 🔴 法人の印はこの 1 つ。company が入っているかどうかで判定しない
  //    （会社名を客が消した便で、法人の受付が個人として書き込まれる）
  if (d['party'] !== 'CORPORATE') return null;

  const obj = (key: string): Record<string, unknown> => {
    const v = d[key];
    return v != null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {};
  };
  const str = (o: Record<string, unknown>, key: string): string | undefined => {
    const v = o[key];
    if (typeof v !== 'string') return undefined;
    return v.trim() || undefined;
  };
  const company = obj('company');
  const contact = obj('contact');
  const id = typeof contact['id'] === 'number' && Number.isInteger(contact['id']) && (contact['id'] as number) > 0
    ? contact['id'] as number : undefined;
  return {
    company: { name: str(company, 'name'), address: str(company, 'address'), phone: str(company, 'phone') },
    contact: {
      id,
      name: str(contact, 'name'),
      furigana: str(contact, 'furigana'),
      birthDate: str(contact, 'birthDate'),
      phone: str(contact, 'phone'),
    },
  };
}

export interface CorporateWritePlan {
  /** 担当者の行。id が有れば更新、無ければ新規 */
  contact: { id?: number; body: CustomerContactUpsertRequest } | null;
}

/** The contact endpoint replaces the whole row; missing iPad fields must retain stored values. */
export function preserveContactFields(body: CustomerContactUpsertRequest,
  stored: CustomerContact): CustomerContactUpsertRequest {
  return {
    ...body,
    phone: body.phone ?? stored.phone ?? undefined,
    furigana: body.furigana ?? stored.furigana ?? undefined,
    birthDate: body.birthDate ?? stored.birthDate ?? undefined,
    primary: stored.primary,
  };
}

/**
 * 何を書くかを決める。
 *
 * <p>🔴 <b>会社の所在地はここでは決めない</b>（2026-09-20 に移した）。主档の列
 * （住所・電話）へ持って行くかどうかは `counterDeclaredFill.ts` が 1 か所で決める ——
 * 以前はここが「違えば書く」と言い、呼び出し側の書き込みが<b>後端に無視されていて</b>
 * 実際には一度も書かれなかった。規則が 2 か所に在ると、こういう食い違いが見えない。</p>
 *
 * <p>🔴 <b>会社の電話は担当者の行へ書かない</b>（需求書 17-1）。会社の電話は
 * 会社の連絡先（`is_primary`）で、担当者個人の番号ではない —— 混ぜると、
 * 次に来た運転手の行に前任者の会社番号が付く。</p>
 *
 * <p>⚠️ 担当者の氏名が空なら<b>何も書かない</b>。名無しの行を名簿へ生やさない。</p>
 */
export function planCorporateWrite(declared: CounterDeclaredCorporate | null): CorporateWritePlan | null {
  if (!declared) return null;

  const name = declared.contact.name;
  const contact = name
    ? {
        id: declared.contact.id,
        body: {
          name,
          // 空なら鍵を送らず、名簿に残る旧電話を消さない。
          ...(declared.contact.phone ? { phone: declared.contact.phone } : {}),
          furigana: declared.contact.furigana,
          birthDate: declared.contact.birthDate,
          primary: false,
        } satisfies CustomerContactUpsertRequest,
      }
    : null;

  return contact ? { contact } : null;
}
