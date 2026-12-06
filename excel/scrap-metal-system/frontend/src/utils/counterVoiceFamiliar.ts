/**
 * OCR の「熟練モード」＝熟客には案内の声を黙る（大王 2026-10-28 草稿 v10・後端 V186 CounterVoiceFamiliarService）。
 *
 * 判定はサーバが PC の「OCR へ渡す」瞬間に受付の display へ `voiceFamiliar` として書く。
 * 書かれていない受付（人が決まらない・機能が切ってある）は今までどおり全部言う。
 * 黙っても<b>言う</b>のは関うべき声だけ: 缺項と誤り・飲み物（特典を含む）・蓝钮 16 秒の一言（署名の案内は 2026-11-06 に黙る側へ）。
 * 🔴 <b>刻意の静音</b>（PC の喇叭・一覧の一括で固定＝source PC/BULK かつ muted）は上の「言う」句も含めて全部黙る（大王 2026-11-06「一直静音」）。
 * 画面の案内（缺項の赤字・取り忘れの札・飲み物の頁）は残る。声と効果音だけが消える。
 * 逐句開関（counterVoiceSwitches）が上に立つ —— 会社設定で切った句は熟客でなくても言わない。
 *
 * 改版の保護: 頁の案内を作り直したら下の版を 1 上げる。熟客もその頁だけ 1 回全部聞き、聞き終えたら次から黙る。
 * 控えはサーバ（/counter-agent/voice-familiar/page-seen）。控えの無い頁は版 1 を聞いた扱い（配布した日に熟客が全部聞き直さない）。
 */

/** サーバが display に書く形 */
export interface CounterVoiceFamiliarState {
  muted: boolean;
  source?: 'AUTO' | 'PC' | 'BULK' | 'ONCE' | string;
  personKind?: 'CUSTOMER' | 'CONTACT' | string;
  personId?: number;
  guideSeen?: Record<string, number>;
}

/** 自動の熟練モードでも言う句（缺項・誤り・飲み物・押す場所の一言）。名前は counterPageVoice の CUES。s2 は販売の署名で、販売は熟練の印が付かないので影響しない */
export const COUNTER_FAMILIAR_KEEP_CUES: ReadonlySet<string> = new Set([
  'p05', 'p05_third', 'p07', 'p07_again',
  'p10_phone', 'p10_address', 'p10_name', 'p10_name_mismatch', 'p10_age', 'p10_done',
  // 今回は証明書不要（大王 11-27「熟客也说」）: この句を聞かせたい相手がまさに熟客
  'p10_noid',
  'p15', 's2',
  'p17_drink_cash', 'p17_drink_slip',
  'p17_special_open', 'p17_special_open_item', 'p17_special_ok_cash', 'p17_special_ok_slip',
  'p17_special_ok_item_cash', 'p17_special_ok_item_slip', 'p17_special_no_cash', 'p17_special_no_slip',
  'p_press_here',
  // 分けた伝票: 渡す相手が変わる案内は熟練でも言う（滅多に無い場面で、聞き慣れて飛ばせる案内ではない）。split_mine は確認の案内なので黙る
  'split_next', 'split_same', 'split_first',
]);

/** 頁（＝句・動画）の案内の版。作り直した頁だけ 1 上げる。書いていない頁は 1 */
export const COUNTER_PAGE_GUIDE_VERSION: Readonly<Record<string, number>> = {};

export function counterPageGuideVersion(page: string): number {
  return COUNTER_PAGE_GUIDE_VERSION[page] ?? 1;
}

/** 受付の display（JSON 文字列でも物でも）から読む。読めなければ null ＝全部言う */
export function parseVoiceFamiliar(display: unknown): CounterVoiceFamiliarState | null {
  let d: unknown = display;
  if (typeof d === 'string') {
    try { d = JSON.parse(d); } catch { return null; }
  }
  const v = (d as { voiceFamiliar?: unknown } | null)?.voiceFamiliar;
  if (!v || typeof v !== 'object') return null;
  const s = v as CounterVoiceFamiliarState;
  return typeof s.muted === 'boolean' ? s : null;
}

/** 熟練モードか（動画・手の案内を飛ばすかどうかも、まずこれ） */
export function isFamiliarQuiet(display: unknown): boolean {
  return parseVoiceFamiliar(display)?.muted === true;
}

/** 刻意の静音か＝人が喇叭・一覧で黙らせた客。自動の熟練（AUTO）と違い、声と効果音を全部止める */
export function isFamiliarSilent(display: unknown): boolean {
  const s = parseVoiceFamiliar(display);
  // ONCE＝証明書で認めない人を PC の喇叭で今回だけ黙らせた（大王 2026-11-08・人に結ばない）
  return s?.muted === true && (s.source === 'PC' || s.source === 'BULK' || s.source === 'ONCE');
}

/**
 * この頁の案内（声・動画）を出すか。熟客でも、版の上がった頁はまだ聞いていなければ出す。
 * 🔴 OCR改善の動画・手の案内の飛ばしもこれを使う（自分で判断を書かない）
 */
export function shouldPlayGuide(display: unknown, page: string): boolean {
  const s = parseVoiceFamiliar(display);
  if (!s?.muted) return true;
  if (isFamiliarSilent(display)) return false; // 改版の 1 回も出さない
  const seen = s.guideSeen?.[page] ?? 1;
  return seen < counterPageGuideVersion(page);
}

/** 熟練モードでこの句を言うか（逐句開関は別に見る） */
export function familiarAllowsCue(display: unknown, cue: string): boolean {
  if (isFamiliarSilent(display)) return false;
  return COUNTER_FAMILIAR_KEEP_CUES.has(cue) || shouldPlayGuide(display, cue);
}

// ── いまの受付（受付頁が受付の替わるたびに入れる）──────────────────────

let current: { sessionId: string; display: CounterVoiceFamiliarState | null } | null = null;
let reporter: ((sessionId: string, page: string, guideVersion: number) => void) | null = null;
const reported = new Set<string>();

export function setCounterVoiceFamiliar(sessionId: string | null | undefined, displayJson: unknown): void {
  if (!sessionId) { current = null; return; }
  current = { sessionId, display: parseVoiceFamiliar(displayJson) };
}

/** いまの受付は刻意の静音か（頁の声を通らない声 —— 取り忘れ・スロット —— が見る口） */
export function isCurrentFamiliarSilent(): boolean {
  return !!current?.display && isFamiliarSilent({ voiceFamiliar: current.display });
}

/** 聞き終えた頁をサーバへ控える口（受付頁が api を差し込む。試験では差し込まない） */
export function setCounterVoiceFamiliarReporter(fn: typeof reporter): void {
  reporter = fn;
}

/** いまの受付でこの句を言ってよいか。人の決まった受付で案内を言うときは「聞いた」をサーバへ控える */
export function claimFamiliarCue(cue: string): boolean {
  const c = current;
  if (!c?.display) return true;
  const allowed = familiarAllowsCue({ voiceFamiliar: c.display }, cue);
  if (allowed && !COUNTER_FAMILIAR_KEEP_CUES.has(cue) && reporter) {
    const version = counterPageGuideVersion(cue);
    const key = `${c.sessionId}:${cue}:${version}`;
    if (!reported.has(key)) {
      reported.add(key);
      if (reported.size > 200) reported.delete(reported.values().next().value as string);
      try { reporter(c.sessionId, cue, version); } catch { /* 控えられなくても言うのは止めない */ }
    }
  }
  return allowed;
}

export function resetCounterVoiceFamiliarForTest(): void {
  current = null;
  reporter = null;
  reported.clear();
}
