/**
 * 受付で客が申告した値と、顧客マスタに入っていた値の<b>食い違い</b>を 1 枚のカードにまとめる
 * （BOARD #43・Q-20260926-08・草稿 https://claude.ai/artifact/K9knPDbNf5gHof5m9YgvuN）。
 *
 * <h2>なぜ要るのか</h2>
 * 以前は 3 項目が 3 通りに扱われ、どれも「前は何だったか」が残らなかった:
 * 電話は 8 秒で消えるトースト、氏名は別人の疑いがあるときだけ出る弾窓、
 * 住所は画面のどこにも出ない。大王「老客の情報が変わっても、変わる前が見えない」。
 *
 * <h2>大王の裁定（2026-09-26 15:4x 問答卡）</h2>
 * <ol>
 *   <li>電話は顧客を選べば常に見せる（このカードとは別。{@code SlipForm} の見出し行）</li>
 *   <li>見せるのは<b>今回の受付の食い違いだけ</b>。履歴は取らない（移行なし）</li>
 *   <li>住所は<b>今の扱いのまま</b>、カードで前後を見せる</li>
 * </ol>
 *
 * <h2>🔴 このカードは顧客マスタを 1 列も書かない</h2>
 * 何が書かれたかは後端の {@code fillDeclaredFields}（空欄だけ埋める）が決め、ここはその結果を
 * <b>言葉にするだけ</b>。特に個人の住所は証件から読んだ値かもしれず、{@code customers.address}
 * へ書くと税理士 CSV から社外へ出る（V96・裁定 C-0）—— だから個人の住所は
 * 「この伝票の記録にだけ載る」と言い、マスタへは行かない。
 */

export type CounterChangeField = 'phone' | 'name' | 'address' | 'birthDate';

/**
 * マスタがどうなったか。
 * <ul>
 *   <li>{@code filled} … 空欄だったので申告の値を入れた</li>
 *   <li>{@code kept} … マスタの値を残した（申告の値はマスタへ入っていない）</li>
 *   <li>{@code slipOnly} … マスタへは行かない値。この伝票の記録にだけ載る（個人の住所）</li>
 *   <li>{@code pending} … まだ書き戻していない（「受け取る」の前）</li>
 *   <li>{@code fromIdOnSave} … 証件で確かめたお客様なので、保存のときに証件の内容で揃う（裁定表 #352・2026-09-27）</li>
 *   <li>{@code fromId} … 保存で証件の内容に揃えた（後端 attach-slip の返り）</li>
 * </ul>
 */
export type CounterChangeOutcome = 'filled' | 'kept' | 'slipOnly' | 'pending' | 'fromIdOnSave' | 'fromId';

export interface CounterChangeRow {
  field: CounterChangeField;
  /** マスタに入っていた値。空なら ''（画面は「未登録」と出す） */
  before: string;
  /** 客が今回申告した値 */
  after: string;
  outcome: CounterChangeOutcome;
}

/** 後端 {@code fillDeclaredFields} の返り（必要な分だけ） */
export interface CounterFillOutcome {
  filled: string[];
  kept: string[];
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** 比べるための形。空白・区切り・ハイフンの違いは食い違いと見なさない */
function comparable(field: CounterChangeField, value: string): string {
  const base = value.normalize('NFKC').replace(/[\s\u3000・,，.．]/g, '');
  return field === 'phone' ? base.replace(/[-‐－ー−()（）]/g, '') : base;
}

/** 受付の申告から、カードに載せる 3 項目を取り出す（読めなければ全部空） */
export function readCounterDeclaredForChanges(submittedJson?: string | null): {
  corporate: boolean;
  name: string;
  phone: string;
  address: string;
} {
  const empty = { corporate: false, name: '', phone: '', address: '' };
  if (!submittedJson || !submittedJson.trim()) return empty;
  let raw: unknown;
  try { raw = JSON.parse(submittedJson); } catch { return empty; }
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return empty;
  const declared = (raw as Record<string, unknown>)['declared'];
  if (declared == null || typeof declared !== 'object' || Array.isArray(declared)) return empty;
  const d = declared as Record<string, unknown>;
  if (d['party'] === 'CORPORATE') {
    const company = d['company'];
    const c = company != null && typeof company === 'object' && !Array.isArray(company)
      ? company as Record<string, unknown> : {};
    return { corporate: true, name: text(c['name']), phone: text(c['phone']), address: text(c['address']) };
  }
  return { corporate: false, name: text(d['name']), phone: text(d['phone']), address: text(d['address']) };
}

/**
 * 食い違っている項目だけを返す。無ければ空配列（＝カードを出さない）。
 *
 * <p>🔴 <b>申告が空の項目は載せない。</b>証件が読めなかった・客が電話を言わなかった便で
 * 「→ 空」を並べると、毎回鳴るカードになり誰も読まなくなる。</p>
 *
 * <p>🔴 <b>氏名は片方がもう片方を含んでも載せる</b>（「佐藤」→「佐藤 健一」）。
 * 別人の疑いの弾窓（{@code findCounterNameMismatch}）はそこで黙るが、
 * 「前は何だったか」を見せるこのカードの仕事はまさにその差。</p>
 */
export function buildCounterChanges(input: {
  submittedJson?: string | null;
  /** 伝票が選んでいる顧客（マスタ）の値。分からない項目は undefined */
  master: { name?: string | null; phone?: string | null; address?: string | null };
  /** 書き戻しの結果。まだなら undefined */
  fill?: CounterFillOutcome | null;
  /**
   * 証件で一意に確かめたお客様で、伝票の顧客もその人（{@link counterAutoTranscribeApplies}）。
   * 真なら氏名・住所は「保存で証件の内容に揃う」と言う（大王 2026-09-27「自动替换」）
   */
  autoFromId?: boolean;
}): CounterChangeRow[] {
  const declared = readCounterDeclaredForChanges(input.submittedJson);
  const rows: CounterChangeRow[] = [];
  const consider = (field: CounterChangeField, before: string | null | undefined, after: string,
                    outcome: CounterChangeOutcome) => {
    if (before === undefined) return; // マスタの値を知らない項目は比べない（推測で「変わった」と言わない）
    const b = (before ?? '').trim();
    if (!after) return;
    if (comparable(field, b) === comparable(field, after)) return;
    rows.push({ field, before: b, after, outcome });
  };
  const fillOutcome = (key: 'phone' | 'address'): CounterChangeOutcome => {
    if (!input.fill) return 'pending';
    if (input.fill.filled.includes(key)) return 'filled';
    return 'kept';
  };

  consider('phone', input.master.phone, declared.phone, fillOutcome('phone'));
  // 氏名・個人の住所: 証件で確かめたお客様なら保存で自動に揃う（裁定表 #352）。そうでなければ主档は変えない
  const auto = input.autoFromId === true && !declared.corporate;
  consider('name', input.master.name, declared.name, auto ? 'fromIdOnSave' : 'kept');
  consider('address', input.master.address, declared.address,
    declared.corporate ? fillOutcome('address') : auto ? 'fromIdOnSave' : 'slipOnly');
  return rows;
}

/**
 * いまのタブの顧客に属するカードの行だけ返す。顧客を選び直したら出さない
 * —— 別の客の「前後」を見せると、人違いを気づかせるどころか作ってしまう。
 */
export function counterChangesFor(
  state: { customerId: number; rows: CounterChangeRow[] } | null,
  customerId: number | null | undefined
): CounterChangeRow[] {
  if (!state || customerId == null || state.customerId !== customerId) return [];
  return state.rows;
}

/**
 * 証件で一意に確かめた人（後端の ONE）が、いまの伝票の顧客そのものか —— 保存で自動転記が走る条件の前端の写し。
 * 判断の本体は後端 {@code CounterIdAutoTranscribeService}（こちらは「保存で揃います」と先に言うためだけ）。
 */
export function counterAutoTranscribeApplies(
  resolution: { outcome?: string; customerId?: number | null; pickedCustomerId?: number | null } | null | undefined,
  sessionCustomerId: number | null | undefined,
  tabCustomerId: number | null | undefined,
): boolean {
  if (tabCustomerId == null || resolution?.outcome !== 'ONE' || resolution.customerId == null) return false;
  // 手選びの受付は写さない（後端 CounterIdAutoTranscribeService と同じ・09-27 裁定「手選びへ広げない」・④）
  if (resolution.pickedCustomerId != null) return false;
  // 顧客統合は受付の customer_id を統合先へ移すが JSON の id は旧いまま —— どちらでも同じ人
  return tabCustomerId === resolution.customerId || tabCustomerId === sessionCustomerId;
}

/**
 * 護欄で自動では揃えなかった便（裁定 190〔仮番〕）: 「保存で証明書の内容に更新」はもう本当ではないので外す。
 * 隣の護欄カードが「自動では直していません」と言うので、残すと正反対の説明が並ぶ。残りが無ければカードごと閉じる。
 */
export function changesAfterAutofillHeld<T extends { rows: CounterChangeRow[] }>(state: T | null): T | null {
  if (!state) return null;
  const rows = applyTranscribedToChanges(state.rows, []);
  return rows.length > 0 ? { ...state, rows } : null;
}

/**
 * 保存で後端が揃えた結果をカードへ反映する。揃えた項目は「更新しました」、保存で揃うと言っていたのに
 * 揃わなかった項目（正規化すると同じだった）は外す。生年月日は保存で初めて判るので、ここで行が生える。
 */
export function applyTranscribedToChanges(
  rows: CounterChangeRow[],
  transcribed: ReadonlyArray<{ field: 'name' | 'address' | 'birthDate'; before: string; after: string }>,
): CounterChangeRow[] {
  const done = new Map(transcribed.map((c) => [c.field, c]));
  const out: CounterChangeRow[] = [];
  for (const row of rows) {
    const t = row.field === 'phone' ? undefined : done.get(row.field);
    if (t) {
      out.push({ field: row.field, before: t.before, after: t.after, outcome: 'fromId' });
      done.delete(t.field);
    } else if (row.outcome !== 'fromIdOnSave') {
      out.push(row);
    }
  }
  for (const t of done.values()) out.push({ field: t.field, before: t.before, after: t.after, outcome: 'fromId' });
  return out;
}
