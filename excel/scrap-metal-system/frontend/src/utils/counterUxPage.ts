/**
 * OCR 平板の使用統計の「いまどの頁か」（大王 2026-10-18）。
 *
 * <p>頁の番号は声の頁（`utils/counterPageVoice.ts` の p03〜p18・s1/s2）と揃える —— 看板と声の裁定表を同じ番号で読めるように。
 * 声は黙る頁（待機・取消・置くのを待つ・取り忘れの合図の便の署名など）があるが、統計は<b>全部の姿に名前を付ける</b>。</p>
 *
 * <p>持ち場は声と同じ 2 つ: 受付頁（{@link counterUxPage}）と確認頁の内側（{@link counterProfileUxPage}）。
 * 確認頁が出ている間、受付頁の側は null（内側が持つ）。判断はここだけ（JSX に書かない・並行窓口の作法⑦）。</p>
 */
import { uxControlName } from './counterUxVocabulary';
import { counterPageCue, counterProfileCue, type CounterPageCueInput, type CounterProfileCueInput } from './counterPageCue';

export function counterUxPage(i: CounterPageCueInput): string | null {
  if (i.face === 'done') return 'p18';
  if (i.face !== 'serving') return i.face;
  if (i.sale) return i.saleSigning ? 's2' : i.saleItemsReady ? 's1' : 's0';
  if (i.companyFace) return i.companyFace === 'waiting' ? 'p15_company_wait' : 'p15_company';
  if (i.step === 'SIGNATURE') return 'p16';
  if (i.step === 'DETAILS') return 'p17';
  if (i.step !== 'PROFILE') return `step_${i.step.toLowerCase()}`;
  if (i.quick) return 'quick';
  if (i.profilePage !== 'scan') return null;
  if (i.scanPhase === 'WAITING_STAFF') return 'p03_staff';
  return counterPageCue({ ...i, takeBackApplies: false }) ?? 'p03';
}

/**
 * 統計の事象に付ける受付 ID。🔴 完了画面（p18）は {@code finish()} が受付を手放した<b>後</b>に出るので、
 * いまの受付は無い —— そのままだと p18 が受付 ID なしで届き、看板の「完了した受付」が 0 件になる
 * （本番 10-18〜22 の p18 は 264 件全部が ID なし・2026-10-22 実測）。完了画面の間だけ、手放した受付の ID を使う。
 */
export function counterUxSessionId(face: CounterPageCueInput['face'], sessionId: string | null | undefined,
                                   finishedSessionId: string | null): string | null {
  if (sessionId) return sessionId;
  return face === 'done' ? finishedSessionId : null;
}

export function counterProfileUxPage(i: CounterProfileCueInput): string {
  const cue = counterProfileCue(i);
  // 声は欠けた欄ごとに分かれる（p10_name・p10_phone…・直し終えた p10_done）が、統計の頁は
  // 「欠けがある間＝p10／揃った＝p09」の 2 つに束ねる（どの欄を直したかは FIELD_EDIT が持つ）
  if (cue && !cue.startsWith('p10')) return cue;
  if (!i.canGo) return 'p10';
  return 'p09';
}

/**
 * 押された釦（`data-testid`）→ 統計の事象。受付の釦は全部 `counter-` で始まる testid を持つので、
 * 画面の部品へ 1 行も足さずに数えられる（受付頁の根で拾う）。控件名は接頭を外した testid。
 * 灰色の釦を押した＝校验に止められた（VALIDATION_BLOCK）。
 */
export function counterUxControl(testId: string | null | undefined, disabled: boolean):
  { type: 'TAP' | 'BACK' | 'CALL_STAFF' | 'VALIDATION_BLOCK'; control: string } | null {
  if (!testId || !testId.startsWith('counter-')) return null;
  // 語彙に無い名前は送らない。鍵盤の 1 字・番号つきの釦は鍵盤の名前へ束ねる（電話・年齢を押した順で復元させない）
  const control = uxControlName(testId.slice('counter-'.length));
  if (control == null) return null;
  if (disabled) return { type: 'VALIDATION_BLOCK', control };
  if (/(^|-)no-id$/.test(control) || /(^|-)ask-staff$/.test(control)) return { type: 'CALL_STAFF', control };
  if (/(^|-)back$/.test(control) && !control.startsWith('take-back')) return { type: 'BACK', control };
  return { type: 'TAP', control };
}

/**
 * 読めなかった回数 → 統計の控件名（OCR 改版 2026-11-11・第①便）。同じ受付の中で数え、3 回目以降は
 * まとめて `scan-retry-third`。「3 回目は係員がご案内します」に変える前に、何人が何回目で止まるかを数える。
 * 控件名に数字は入れない（語彙の規則）。0 以下は送らない。
 */
export function counterScanRetryControl(failCount: number): 'scan-retry-first' | 'scan-retry-second' | 'scan-retry-third' | null {
  if (!Number.isFinite(failCount) || failCount < 1) return null;
  if (failCount === 1) return 'scan-retry-first';
  if (failCount === 2) return 'scan-retry-second';
  return 'scan-retry-third';
}

/**
 * 電話の鍵盤を開いたとき、欄にもう番号が入っていたか（主档・PC から来た番号）→ 統計の控件名。
 * 「PC が客を挂けたのに、なぜ平板で電話を打つのか」を 2 週間分けて数えるため（番号そのものは送らない）。
 */
export function counterPhoneOpenControl(value: string | null | undefined): 'phone-open-prefilled' | 'phone-open-empty' {
  return (value ?? '').trim() ? 'phone-open-prefilled' : 'phone-open-empty';
}
