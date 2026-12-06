/**
 * 受付の「回」（営業の回・テストの回）の判断（V123・大王 2026-09-21 / 09-27 草稿 G・BOARD #66）。
 * 🔴 2026-10-19 から登録した端末（V166）は鍵で営業の回へ入る。6 桁は後備（登録・今日だけ・テスト）。
 *
 * <p>JSX に判断を書かないための置き場（並行窓口の作法 ⑦）。</p>
 */

export type CounterShiftMode = 'LIVE' | 'TEST';

/** PC と平板が同じネットワークから来ているか（後端 {@code CounterNetworkMatch}・番地は出さない） */
export type CounterNetwork = 'SAME' | 'OTHER' | 'UNKNOWN';

/** 送り先を決めるのに要る分だけ（{@code GET /counter/shifts} の 1 件） */
export interface ShiftForDispatch {
  mode: CounterShiftMode;
  devices: Array<{
    id: string;
    name?: string;
    joinedAt?: string | null;
    lastSeenAt?: string | null;
    network?: CounterNetwork | null;
    /** 登録端末の id（V166）。翌日・入り直しで行が変わっても同じ端末だと判る */
    registeredTerminalId?: string | null;
    /** 今日だけ使う端末（0:00 で切れる） */
    todayOnly?: boolean | null;
  }>;
}

export interface DispatchDevice {
  deviceId: string;
  /** テストの回の iPad へ送る（受付・伝票・顧客に「テスト」の印が付く） */
  testMode: boolean;
  /** 登録端末なら登録簿の id（確かめ済みかを日を跨いで覚える鍵） */
  terminalId?: string | null;
}

/** この PC が覚えている送り先（端末の行 id と登録端末の id） */
export interface SavedDispatchDevice {
  deviceId: string | null;
  terminalId: string | null;
}

/**
 * 🔴 「この PC から一度送った（確かめた）」を覚える鍵（大王 2026-10-19 ③「初めて送るときだけ確かめる」）。
 * 登録端末は登録簿の id（毎朝変わる回の行 id ではない —— 翌日また確かめさせない）。
 * 今日だけ・テストの端末は行 id（翌日は別の端末として確かめ直す）。
 */
export function dispatchConfirmKey(device: { id?: string; deviceId?: string; registeredTerminalId?: string | null;
  terminalId?: string | null }): string {
  return device.registeredTerminalId ?? device.terminalId ?? device.id ?? device.deviceId ?? '';
}

/** 平板の並ぶ回。テストの回に平板が居ればそちらだけ、居なければ営業の回 */
function dispatchShift(shifts: ShiftForDispatch[]): ShiftForDispatch | null {
  const ordered = [
    ...shifts.filter((s) => s.mode === 'TEST'),
    ...shifts.filter((s) => s.mode === 'LIVE'),
  ];
  return ordered.find((s) => s.devices.length > 0) ?? null;
}

/**
 * この PC の「OCR へ渡す」の送り先。
 *
 * <ol>
 *   <li>🔴 <b>自分のテストの回に平板が居れば、そちらだけを見る</b>。{@code GET /counter/shifts} が返すテストの回は
 *       自分が開いた物だけなので、テスト中の人が本物の平板へ送ってしまう形を作らない</li>
 *   <li>その回に、この PC で選んだ平板（行 id）が居ればそれ</li>
 *   <li>行が変わっていても（翌日・入り直し）、同じ登録端末ならその端末（いちばん新しく入った行）</li>
 * </ol>
 *
 * <p>🔴 <b>どれにも当たらなければ null</b> —— 1 台しか居なくても自分では選ばない（大王 2026-10-19）。
 * 二段の上線の第 1 段の間は営業の回のコードでも入れるので、「いちばん最近の平板」へ黙って送ると、
 * 知らない端末へ証明書や住所が流れ得る。選ぶのは操作員（{@link dispatchCandidates} の枠）。</p>
 *
 * @returns 送り先が決まらなければ {@code null}
 */
export function resolveDispatchDevice(
  shifts: ShiftForDispatch[],
  saved: SavedDispatchDevice | null
): DispatchDevice | null {
  const shift = dispatchShift(shifts);
  if (!shift || !saved) return null;
  const testMode = shift.mode === 'TEST';
  const pick = (d: ShiftForDispatch['devices'][number]): DispatchDevice =>
    ({ deviceId: d.id, testMode, terminalId: d.registeredTerminalId ?? null });
  const byId = saved.deviceId ? shift.devices.find((d) => d.id === saved.deviceId) : undefined;
  if (byId) return pick(byId);
  if (saved.terminalId) {
    const byTerminal = shift.devices
      .filter((d) => d.registeredTerminalId === saved.terminalId)
      .sort((a, b) => timeOf(b.joinedAt) - timeOf(a.joinedAt))[0];
    if (byTerminal) return pick(byTerminal);
  }
  return null;
}

/** 「どの端末へ送りますか？」の枠に並べる平板。並ぶ平板が無ければ null（今日の受付がまだ始まっていない） */
export function dispatchCandidates(shifts: ShiftForDispatch[]):
  { testMode: boolean; devices: ShiftForDispatch['devices'] } | null {
  const shift = dispatchShift(shifts);
  return shift ? { testMode: shift.mode === 'TEST', devices: shift.devices } : null;
}

function timeOf(iso: string | null | undefined): number {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(t) ? -Infinity : t;
}

export const JOIN_CODE_LENGTH = 6;

/** 今日のコードの入力を「数字だけ・6 桁まで」にする（全角数字・空白も受ける） */
export function normalizeJoinCode(raw: string): string {
  return raw
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/\D/g, '')
    .slice(0, JOIN_CODE_LENGTH);
}

/** PC の画面に出す形（3 桁ずつ）。表示だけの整形で、打つのは 6 桁のまま */
export function formatJoinCode(code: string): string {
  return code.length === JOIN_CODE_LENGTH ? `${code.slice(0, 3)} ${code.slice(3)}` : code;
}

/** 「今日の受付」の画面に出す 2 枠。営業の回と、自分のテストの回（後端が他人のテストの回を返さない） */
export function splitTodayShifts<T extends { mode: CounterShiftMode }>(shifts: T[]): { live: T | null; test: T | null } {
  return {
    live: shifts.find((s) => s.mode === 'LIVE') ?? null,
    test: shifts.find((s) => s.mode === 'TEST') ?? null,
  };
}

/**
 * テストの回を<b>新しく開く</b>口を出してよいか。管理者だけ（権限監査 F5・大王 2026-11-13「后端也只准管理员」）。
 * 後端 {@code POST /counter/shifts} も TEST は ADMIN 以外 403 —— 操作員に出すと押した瞬間に断られるので出さない。
 * 既に開いているテストの回（自分の回）は従来どおり見せて閉じられる。
 */
export function canOpenTestShift(role: string | null | undefined): boolean {
  return role === 'ADMIN';
}

/** 「HH:mm」。読めない時刻は空（「いつ」を捏造しない） */
export function shiftClock(iso: string | null | undefined): string {
  if (!iso) return '';
  const m = /T(\d{2}):(\d{2})/.exec(iso);
  return m ? `${m[1]}:${m[2]}` : '';
}

/** 一覧・枠に出すネットワークの語（番地は出さない）。古い後端（network 無し）は「不明」 */
export function counterNetworkLabelKey(network: CounterNetwork | null | undefined):
  'counterNetwork.SAME' | 'counterNetwork.OTHER' | 'counterNetwork.UNKNOWN' {
  return network === 'SAME' ? 'counterNetwork.SAME' : network === 'OTHER' ? 'counterNetwork.OTHER' : 'counterNetwork.UNKNOWN';
}

/** この PC からまだ送っていない平板か（一覧の「新」）。鍵は {@link dispatchConfirmKey} */
export function isNewDispatchDevice(confirmKey: string, confirmed: readonly string[]): boolean {
  return !confirmed.includes(confirmKey);
}

/** 送り先の一覧で黄色に出すか（別のネットワーク・今日だけの端末）。草稿 v2「今日だけの端末は黄色」 */
export function isCautionDispatchDevice(device: { network?: CounterNetwork | null; todayOnly?: boolean | null }): boolean {
  return device.network === 'OTHER' || device.todayOnly === true;
}

/** 「最後の応答」。1 時間を超えたら時刻（HH:mm）。読めなければ空（「いつ」を捏造しない） */
export function lastSeenAgo(iso: string | null | undefined, nowMs: number):
  { key: 'counterToday.agoNow' | 'counterToday.agoSeconds' | 'counterToday.agoMinutes'; n: number } | { clock: string } {
  const t = iso ? Date.parse(iso) : NaN;
  if (Number.isNaN(t)) return { clock: '' };
  const sec = Math.max(0, Math.floor((nowMs - t) / 1000));
  if (sec < 10) return { key: 'counterToday.agoNow', n: 0 };
  if (sec < 60) return { key: 'counterToday.agoSeconds', n: sec };
  if (sec < 3600) return { key: 'counterToday.agoMinutes', n: Math.floor(sec / 60) };
  return { clock: shiftClock(iso) };
}
