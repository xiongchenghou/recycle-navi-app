/**
 * 受付で客が申告した連絡先を、顧客主档の<b>空欄へ埋めに行くかどうか</b>だけを決める
 * （便6・2026-09-20）。
 *
 * <h2>🔴 なぜこれが要るのか</h2>
 *
 * <p>V111 で {@code customers.phone} / {@code postal_code} の 2 列を足したのに、
 * <b>書き手を一度も作らなかった</b>。列は在る・税理士 CSV は読む・画面も端点も無い ——
 * つまり「客は iPad で電話を申告しているのに、その値はどこへも着かない」状態が
 * 便6 のあいだずっと続いていた（`last-hop-never-connected`）。</p>
 *
 * <h2>⚠️ 住所を個人から取らない</h2>
 *
 * <p>個人の受付が返す {@code declared.address} は、<b>客が直していなければ証件から読んだ住所</b>。
 * それを {@code customers.address} へ流すと税理士 CSV から社外へ出る（V96・裁定 C-0）。
 * 客が自分で打ち直した便だけ拾う道は有り得るが、<b>それは大王の裁定 14-2 待ち</b>
 * （#210 も台帳側で同じ線を引いた: 証件が無い第④種だけ）。
 * だから個人からは<b>電話だけ</b>を取る —— 電話は証件に書いていないので、
 * 出どころが申告以外に有り得ない。</p>
 *
 * <p>法人の会社所在地は別。あれは iPad の会社の画面に出ている値で、証件由来ではない。</p>
 *
 * <h2>⚠️ 上書きの判断はここには無い</h2>
 *
 * <p>「既に値が入っていたら触らない」は<b>後端</b>が持つ（{@code fillDeclaredFields}）。
 * 前端は「申告が有って、いま画面が持っている値と違う」ときに送るだけ。
 * 判断を両側に置くと、片方だけ直った形が必ず生まれる。</p>
 */

/** 客が申告した連絡先のうち、主档へ持って行ってよい分 */
export interface CounterDeclaredContact {
  address?: string;
  phone?: string;
  /**
   * 客が答えた職業（V118・本人確認書 ②）。個人だけ。
   * 🔴 住所・電話と違い後端は<b>上書き</b>する（大王「客人改了就更新档案」）。
   */
  occupation?: string;
}

function trimmed(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/**
 * `submittedJson` から主档へ持って行ける連絡先を取り出す。
 *
 * <p>個人＝電話のみ。法人（{@code party === 'CORPORATE'}）＝会社の所在地と電話。</p>
 */
export function parseCounterDeclaredContact(submittedJson?: string | null): CounterDeclaredContact | null {
  if (!submittedJson || !submittedJson.trim()) return null;
  let raw: unknown;
  try { raw = JSON.parse(submittedJson); } catch { return null; }
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const declared = (raw as Record<string, unknown>)['declared'];
  if (declared == null || typeof declared !== 'object' || Array.isArray(declared)) return null;
  const d = declared as Record<string, unknown>;

  if (d['party'] === 'CORPORATE') {
    const company = d['company'];
    const c = company != null && typeof company === 'object' && !Array.isArray(company)
      ? company as Record<string, unknown> : {};
    const out: CounterDeclaredContact = { address: trimmed(c['address']), phone: trimmed(c['phone']) };
    return out.address || out.phone ? out : null;
  }
  // 🔴 個人では住所を見ない（上の注記）。鍵ごと作らない
  const phone = trimmed(d['phone']);
  const occupation = trimmed(d['occupation']);
  const out: CounterDeclaredContact = {};
  if (phone) out.phone = phone;
  if (occupation) out.occupation = occupation;
  return out.phone || out.occupation ? out : null;
}

/** 送る分。空なら送らない（往復しただけの値で後端を叩かない） */
export type CounterFillPlan = CounterDeclaredContact;

/**
 * 主档の現在値と突き合わせて、送る分を決める。
 *
 * @param current いま画面が持っている主档の値。<b>分からない項目は undefined を渡す</b>
 *                （空文字を渡すと「空欄だ」と見なして送ってしまう）
 */
export function planCounterDeclaredFill(
  declared: CounterDeclaredContact | null,
  current: { address?: string | null; phone?: string | null }
): CounterFillPlan | null {
  if (!declared) return null;
  const plan: CounterFillPlan = {};
  if (declared.address && declared.address !== (current.address ?? '').trim()) plan.address = declared.address;
  if (declared.phone && declared.phone !== (current.phone ?? '').trim()) plan.phone = declared.phone;
  // 職業は画面が主档の値を持っていないので送る。同じなら後端が何もしない
  if (declared.occupation) plan.occupation = declared.occupation;
  return plan.address || plan.phone || plan.occupation ? plan : null;
}
