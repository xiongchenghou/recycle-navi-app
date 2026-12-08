/**
 * 大秤（トラックスケール）を大きい開単窓の右上の方块に出す。読み値は営業 PC の秤の機械が後端へ上げたもの
 * （`/scale/status`・`/scale/wait` の長ポーリング・Web の useScaleLive と同じ口）。
 *
 * 決まり（Web の scaleTruckEntry と同じ。違うのは雑音の門だけ）:
 *   - 🔴 自動で欄に入れない。F8＝総重量・F9＝皮重 を押した時だけ（裁定 215・228）。取るのは後端 `/scale/take`（安定・2 秒以内・一度だけ・切り下げ）
 *   - 揺れている間に押した＝予約。止まったら入る・20 秒・秤が空に戻った・つながらなくなったら取り消す
 *   - 🔴 雑音の門 200 kg（大王 11-17）: これ未満は「空」と出し、押しても取らない。重さは手で打てる。Excel の窓だけの決まり（Web・後端は 20 kg のまま）
 *   - 線が切れたら古い数字を出さない
 */
export const NOISE_KG = 200;
export const RESERVE_TIMEOUT_MS = 20_000;

/** 後端 ScaleStatusView.One（大秤の分だけ使う） */
export interface ScaleOne {
  enabled: boolean;
  connected: boolean;
  value: number | null;
  stable: boolean;
  seq: number | null;
  taken: boolean;
  ageMs?: number | null;
  step: number | null;
  line?: 'SEARCHING' | 'NOT_FOUND' | null;
  justLeft?: { value: number; seq: number; agoMs: number; remainMs: number } | null;
  swing?: { min: number; max: number; mode: number } | null;
}
export interface ScaleBoth { token: string; small: ScaleOne; truck: ScaleOne }

export type Field = 'gross' | 'tare';
export const FIELD_LABEL: Record<Field, string> = { gross: '総重量', tare: '皮重' };

export type BandKind = 'hidden' | 'offline' | 'stepUnset' | 'empty' | 'justLeft' | 'reserved' | 'moving' | 'taken' | 'ready';
export interface Band {
  kind: BandKind;
  /** 方块の大きい数（kg）。揺れ・予約中は今の生の値、安定は切り下げ後 */
  value?: number;
  /** 車が下りた直後の安定値（JUST_LEFT で取る） */
  recent?: { seq: number; value: number; remainMs: number };
}

/** 後端 ScaleTakeRules.floorToStep と同じ（小数 1 桁・浮動小数の誤差で 1 単位落とさない） */
export function floorToStep(value: number, step: number): number {
  const units = Math.floor(value / step + 1e-9);
  return Math.round(units * step * 10) / 10;
}

export function band(one: ScaleOne | null | undefined, reserved: boolean, noise = NOISE_KG): Band {
  if (!one?.enabled) return { kind: 'hidden' };
  if (!one.connected || one.value == null || one.seq == null) return { kind: 'offline' };
  if (one.step == null || !(one.step > 0)) return { kind: 'stepUnset' };
  if (one.value < noise) {
    const jl = !reserved ? one.justLeft : null;
    if (jl && jl.value >= noise && jl.remainMs > 0) return { kind: 'justLeft', value: floorToStep(jl.value, one.step), recent: { seq: jl.seq, value: jl.value, remainMs: jl.remainMs } };
    return { kind: 'empty', value: one.value };
  }
  if (reserved) return { kind: 'reserved', value: one.value };
  if (!one.stable) return { kind: 'moving', value: one.value };
  const value = floorToStep(one.value, one.step);
  return { kind: one.taken ? 'taken' : 'ready', value };
}

export type Press = { do: 'take'; justLeft?: { seq: number } } | { do: 'reserve' } | { do: 'say'; text: string } | { do: 'none' };

/** F8 / F9 を押したとき何をするか */
export function pressAction(b: Band, hasTarget: boolean): Press {
  switch (b.kind) {
    case 'hidden': return { do: 'none' };
    case 'offline': return { do: 'say', text: '秤とつながっていません。重さは手で打ってください' };
    case 'stepUnset': return { do: 'say', text: '大秤の刻み（切り下げ単位）が未設定です。管理者に設定を頼んでください' };
    case 'empty': return { do: 'say', text: `秤の上は空です（${NOISE_KG} kg 未満は雑音として取りません）` };
    case 'reserved': return { do: 'none' };
    case 'taken': return { do: 'say', text: 'この読み値はもう入れました。次の車を載せてください（入れ直すなら、その欄を消してから）' };
  }
  if (!hasTarget) return { do: 'say', text: '入れる行がありません' };
  if (b.kind === 'moving') return { do: 'reserve' };
  if (b.kind === 'justLeft') return { do: 'take', justLeft: { seq: b.recent!.seq } };
  return { do: 'take' };
}

export type Step = { do: 'wait' } | { do: 'fire' } | { do: 'cancel'; text: string };

/** 予約の行方。読み値が変わるたび・時間切れで聞く */
export function reservationStep(one: ScaleOne | null | undefined, elapsedMs: number, noise = NOISE_KG): Step {
  if (!one?.enabled || !one.connected || one.value == null) return { do: 'cancel', text: '秤とつながらなくなったので予約を取り消しました' };
  if (one.value < noise) return { do: 'cancel', text: '秤が空に戻ったので予約を取り消しました' };
  if (elapsedMs >= RESERVE_TIMEOUT_MS) return { do: 'cancel', text: '20 秒止まらなかったので予約を取り消しました。止まってからもう一度押してください' };
  if (!one.stable) return { do: 'wait' };
  return one.taken ? { do: 'cancel', text: 'この読み値はもう入っています' } : { do: 'fire' };
}

export interface WeightRow { gross: number; tare: number }

/**
 * F8（総重量）・F9（皮重）の行き先（Web truckTargetFor・裁定 228）。光標の行のその欄が空か、光標がその欄の上なら光標の行。
 * 埋まっていれば消さずに下へ: 総重量は最初の空き、皮重は「総重量があって皮重が空」→「両方空」の順
 */
export function targetFor(field: Field, rows: WeightRow[], focus: { row: number; col: string } | null): number | null {
  const v = (r: WeightRow) => (field === 'gross' ? r.gross : r.tare);
  if (focus && rows[focus.row] && (focus.col === field || !v(rows[focus.row]))) return focus.row;
  const find = (t: (r: WeightRow) => boolean) => { const i = rows.findIndex(t); return i >= 0 ? i : null; };
  if (field === 'gross') return find((r) => !r.gross);
  return find((r) => r.gross > 0 && !r.tare) ?? find((r) => !r.gross && !r.tare);
}

/** 秤から入れた直後の光標: 総重量 → 同じ行の皮重、皮重 → ダスト（Web truckNextCol・買取） */
export function nextAfterTake(field: Field): 'tare' | 'dust' {
  return field === 'gross' ? 'tare' : 'dust';
}

/** 取り入れの返事の言い分け（後端 ScaleTakeRules の code） */
export function takeRefusal(code: string): string {
  const m: Record<string, string> = {
    DISABLED: '大秤の読取が OFF になっています', NO_READING: 'まだ読み値がありません', OFFLINE: '秤とつながっていません',
    MOVED: '読み値が変わりました。もう一度押してください', TAKEN: 'この読み値はもう入れました', UNSTABLE: 'まだ揺れています',
    STALE: '読み値が古くなりました（2 秒以上前）。もう一度押してください', NEGATIVE: 'マイナスの値は取りません',
    STEP_UNSET: '大秤の刻みが未設定です',
  };
  return m[code] ?? `取れませんでした（${code}）`;
}

/** 秤の姿を読む口（PC の窓は JWT の fetch）。first は待たずに今の姿、wait は変わるまで最大 25 秒待つ */
export interface Feed {
  first(signal: AbortSignal): Promise<ScaleBoth>;
  wait(after: string, signal: AbortSignal): Promise<ScaleBoth>;
}

export const OFF_RECHECK_MS = 60_000;
const RETRY_MS = 3_000;
const MISSING_PAUSE_MS = 5 * 60_000;

/**
 * 待ちの輪（Web startScaleLoop と同じ）。OFF の間は 60 秒に 1 回だけ聞く。失敗は姿を null（古い値を見せない）にして 3 秒後、
 * 404・403（口が無い・権限が無い）は 5 分あける。返り値で止める
 */
export function startScaleLoop(feed: Feed, set: (both: ScaleBoth | null, err?: number) => void,
  sleep: (ms: number, signal: AbortSignal) => Promise<void> = defaultSleep): () => void {
  const abort = new AbortController();
  void (async () => {
    let token: string | null = null;
    while (!abort.signal.aborted) {
      try {
        const both: ScaleBoth = token == null ? await feed.first(abort.signal) : await feed.wait(token, abort.signal);
        if (abort.signal.aborted) return;
        set(both);
        if (!both.truck?.enabled) { token = null; await sleep(OFF_RECHECK_MS, abort.signal); }
        else token = both.token;
      } catch (e) {
        if (abort.signal.aborted) return;
        const code = (e as { status?: number })?.status;
        set(null, code);
        token = null;
        await sleep(code === 404 || code === 403 ? MISSING_PAUSE_MS : RETRY_MS, abort.signal);
      }
    }
  })();
  return () => abort.abort();
}

function defaultSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
  });
}
