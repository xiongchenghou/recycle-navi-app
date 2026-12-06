import type { CounterDevice } from '../api/counter';

/**
 * 受付端末の登録簿まわりの判断（V93・便 2）。
 *
 * <p>JSX に判断を書かないための置き場（並行窓口の作法 ⑦）。</p>
 */

/**
 * <b>この PC</b> が既定で使う iPad（裁定 4-1）。
 *
 * <p>🔴 サーバーに持たせない。「どの iPad を使うか」は<b>その PC が置かれている場所</b>の
 * 話であって、会社全体の設定ではない —— 事務所に 2 台の PC が在れば、それぞれ
 * 手前の iPad を使う。サーバーに 1 つだけ持たせると、必ずどちらかが他人の端末を叩く。</p>
 *
 * <p>⚠️ 操作員は端末一覧を引けない（`/counter/devices` は ADMIN）。だから
 * <b>ADMIN がこの PC で一度選んでおく</b>のが前提。選ばれていない PC では
 * 受付の釦が「まず 設定 → 受付端末 で選んでください」と言う。</p>
 */
export const DEFAULT_DEVICE_KEY = 'counter_default_device_id';

export function readDefaultCounterDevice(): string | null {
  try {
    const v = localStorage.getItem(DEFAULT_DEVICE_KEY);
    return v && v.trim() ? v : null;
  } catch {
    // プライベートブラウズ等。未選択として扱う
    return null;
  }
}

/** 選んだ登録端末の id（V166）。回の行 id は毎朝・入り直しで変わるので、登録端末はこれで同じ端末を見つける */
export const DEFAULT_TERMINAL_KEY = 'counter_default_terminal';

export function readDefaultCounterTerminal(): string | null {
  try {
    const v = localStorage.getItem(DEFAULT_TERMINAL_KEY);
    return v && v.trim() ? v : null;
  } catch {
    return null;
  }
}

/** @param terminalId 登録端末の id。無ければ前の id も消す（別の端末を覚えたままにしない） */
export function saveDefaultCounterDevice(deviceId: string | null, terminalId?: string | null): void {
  try {
    if (deviceId) localStorage.setItem(DEFAULT_DEVICE_KEY, deviceId);
    else localStorage.removeItem(DEFAULT_DEVICE_KEY);
    if (deviceId && terminalId) localStorage.setItem(DEFAULT_TERMINAL_KEY, terminalId);
    else localStorage.removeItem(DEFAULT_TERMINAL_KEY);
  } catch {
    /* 保存できなくてもその場の操作は通る */
  }
}

/**
 * この PC が一度でも送った（送る前に確かめた）端末（大王 2026-10-19 ③）。鍵は {@code dispatchConfirmKey}。
 *
 * <p>ここに無い端末は一覧で「新」と出し、初めて送るときに 1 回だけ確かめる。登録端末は登録簿の id なので
 * <b>翌日も確かめ済み</b>のまま。今日だけ・テストの端末は回の行 id なので日ごとに確かめ直す。</p>
 */
export const CONFIRMED_DEVICES_KEY = 'counter_confirmed_devices';
const CONFIRMED_DEVICES_MAX = 50;

export function readConfirmedCounterDevices(): string[] {
  try {
    const raw = localStorage.getItem(CONFIRMED_DEVICES_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string' && v.length > 0) : [];
  } catch {
    return [];
  }
}

export function markCounterDeviceConfirmed(deviceId: string): void {
  const next = [...readConfirmedCounterDevices().filter((id) => id !== deviceId), deviceId].slice(-CONFIRMED_DEVICES_MAX);
  try {
    localStorage.setItem(CONFIRMED_DEVICES_KEY, JSON.stringify(next));
  } catch {
    /* 保存できなければ次も確かめるだけ（安全側） */
  }
}

/**
 * いま使える端末か。
 *
 * <p>⚠️ <b>`status` だけで決めない</b> —— 当日限りの合鍵（DAY_PASS）は
 * `status='ACTIVE'` のまま期限だけ切れる（裁定 67-1②）。期限を見ないと、
 * 画面は「使える」と言うのに iPad は 401 で弾かれ、原因がどこにも出ない。</p>
 *
 * <p>判定は<b>端末の時計</b>で行う。後端の照合は後端の時計で行うので、
 * 深夜 0 時ちょうどに数秒ずれることは在り得る —— そのときは画面が使えると言い、
 * 後端が断る（安全側）。逆（画面が使えないと言うのに後端は通す）にはならない。</p>
 */
export function isCounterDeviceUsable(
  device: Pick<CounterDevice, 'status' | 'expiresAt'>,
  now: Date = new Date()
): boolean {
  if (device.status !== 'ACTIVE') return false;
  if (!device.expiresAt) return true;
  const expires = Date.parse(device.expiresAt);
  if (Number.isNaN(expires)) return true; // 読めない期限で締め出さない（後端が最終判断）
  return expires > now.getTime();
}

/**
 * 一覧から消してよい端末か（V115・大王 2026-09-26「没用的这些你得让我删除」）。
 *
 * <p><b>使えなくなった端末だけ</b>（無効化済み・期限切れ）。まだ使える端末は先に「無効にする」を
 * 押させる —— 動いている iPad をいきなり消せる釦を並べない。最終判断は後端
 * （{@code CounterDeviceService.delete} が 409 で断る）。</p>
 */
export function canDeleteCounterDevice(
  device: Pick<CounterDevice, 'status' | 'expiresAt'>,
  now: Date = new Date()
): boolean {
  return !isCounterDeviceUsable(device, now);
}

/**
 * その端末の「音の準備」が済んでいるか（⑩・2026-09-17）。
 *
 * <h2>🔴 これは<b>係員だけが読む</b></h2>
 *
 * <p>iOS は人が一度触るまで音を鳴らせない（裁定 28-1）。それまで待機画面に
 * 「音の準備（係員）」という釦を出していたが、<b>係員向けの技術の話が客の目の前に
 * 置かれていた</b>（大王 2026-09-17:「音的准备是啥意思啊？」）。釦は外し、
 * 解錠は<b>画面のどこかに触れれば済む</b>ようにした。</p>
 *
 * <p>ただし<b>釦を消すだけにはしない</b> —— 誰も触っていない日は客が来ても鳴らず、
 * そのことに誰も気づけなくなる（「黙って降格する設計は画面上で嘘になる」）。
 * iPad は輪詢のたびに既存の {@code agentNote} 欄で状態を名乗り、
 * <b>係員が見る端末管理の画面</b>がそれを読んで警告を出す。</p>
 *
 * <p>⚠️ 新しい端点は開けていない。{@code agentNote} は後端
 * `CounterDeviceService.touch` が既に `counter_devices.agent_note` へ書いている欄。</p>
 *
 * <p>⚠️ <b>知らない値・空は「警告しない」</b> —— 古い版の iPad（この名乗りを送らない）が
 * 繋がっているだけで毎日警告が出ると、本当に鳴らない日の警告が埋もれる。</p>
 */
export function counterSoundNotArmed(agentNote: string | null | undefined): boolean {
  return typeof agentNote === 'string' && agentNote.startsWith('sound:NOT-ARMED');
}
