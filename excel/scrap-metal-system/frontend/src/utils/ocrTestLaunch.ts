import type { CounterShift } from '../api/counter';
import type { CounterShiftMode } from './counterShift';
import type { CounterEnterResult } from '../api/counterAgent';

/**
 * 開単の「更多」→「OCR テスト」（大王 2026-11-02 問答卡「开单页一键」）。
 *
 * <p>カメラの無い MacBook でも、その場で OCR の画面を通しで試すための入口。押すと:
 * テストの回を開く（自分のテストの回が開いていればそれ）→ このブラウザを「N 台目」として入れる →
 * この PC の送り先をその端末にする → 別窓で `/counter` を開く。6 桁のコードも名前も打たない。</p>
 *
 * <p>🔴 入るのは<b>テストの回だけ</b>。作った伝票・客・証件の写しは全部テストの印が付く（後端が回の mode で決める）。
 * 🔴 このブラウザが<b>本番の OCR 端末</b>（登録端末の鍵・営業の回の資格）なら上書きしない —— 別窓は同じ localStorage を
 * 使うので、ここで資格を書き換えると本物の受付端末が翌朝コードを聞き直すことになる。</p>
 */

/** 入口を出すか（大王 11-02：管理員だけ・PC だけ。手機には別窓が無い） */
export function canLaunchOcrTest(role: string | null | undefined, isMobile: boolean): boolean {
  return !isMobile && role === 'ADMIN';
}

export type OcrTestBlockReason = 'PRODUCTION_TABLET';

/**
 * このブラウザが「OCR テスト」で入ったときの控え。名前（「1 台目」）は回ごとに振り直されるので身元にならない ——
 * 回の id・端末の id・そのときの資格の 3 つが揃って初めて「この端末」と言える。
 */
export interface OcrTestLaunchRecord {
  shiftId: string;
  deviceId: string;
  credential: string;
}

export interface OcrTestLocalState {
  terminalKey: string | null;
  credential: string | null;
  mode: CounterShiftMode | null;
  deviceName: string | null;
  launch: OcrTestLaunchRecord | null;
}

const LAUNCH_KEY = 'ocr_test_launch';

export function readOcrTestLaunch(): OcrTestLaunchRecord | null {
  try {
    const raw = localStorage.getItem(LAUNCH_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<OcrTestLaunchRecord>;
    return v && typeof v.shiftId === 'string' && typeof v.deviceId === 'string' && typeof v.credential === 'string'
      ? { shiftId: v.shiftId, deviceId: v.deviceId, credential: v.credential } : null;
  } catch {
    return null;
  }
}

export function saveOcrTestLaunch(rec: OcrTestLaunchRecord): void {
  try {
    localStorage.setItem(LAUNCH_KEY, JSON.stringify(rec));
  } catch {
    // 保存できなければ次も新しく入るだけ
  }
}

/** 本番の受付端末として使われているブラウザか。資格はあるのに mode が無い＝旧い営業の資格（mode を保存する前の版） */
export function ocrTestBlockReason(local: OcrTestLocalState): OcrTestBlockReason | null {
  if (local.terminalKey) return 'PRODUCTION_TABLET';
  if (local.credential && local.mode !== 'TEST') return 'PRODUCTION_TABLET';
  return null;
}

/**
 * 前に入れたこのブラウザの端末が、いまのテストの回にまだ居るならそれを使う（押すたびに「N 台目」を増やさない）。
 * 🔴 名前では照合しない —— 別のブラウザが新しい回へ入ると同じ「1 台目」が生まれ、古い資格のまま送り先だけ他人の端末になる。
 * 控えの資格が今の資格と同じ・控えの回がいまの回・控えの端末 id がその回に居る、の 3 つが揃ったときだけ。
 */
export function reusableTestDevice(local: OcrTestLocalState, shift: CounterShift | undefined): { id: string; name: string } | null {
  const rec = local.launch;
  if (!shift || !rec || !local.credential || local.mode !== 'TEST') return null;
  if (rec.credential !== local.credential || rec.shiftId !== shift.id) return null;
  const hit = shift.devices.find((d) => d.id === rec.deviceId);
  return hit ? { id: hit.id, name: hit.name } : null;
}

export interface OcrTestLaunchDeps {
  readLocal: () => OcrTestLocalState;
  openShift: (mode: CounterShiftMode) => Promise<CounterShift>;
  listShifts: () => Promise<CounterShift[]>;
  submitCode: (code: string) => Promise<CounterEnterResult>;
  saveCredential: (credential: string, deviceName: string | null, mode: CounterShiftMode) => void;
  saveLaunch: (rec: OcrTestLaunchRecord) => void;
  chooseDevice: (device: { id: string; registeredTerminalId: null; testMode: true }) => void;
  refresh: () => Promise<void>;
}

export type OcrTestLaunchResult =
  | { ok: true; deviceName: string | null; reused: boolean }
  | { ok: false; reason: OcrTestBlockReason | 'NO_CODE' | 'NOT_JOINED' };

/** 窓を開く前までの段取り（窓は呼び出し側が同期で開いておく —— await の後に開くとポップアップを止められる） */
export async function prepareOcrTest(deps: OcrTestLaunchDeps): Promise<OcrTestLaunchResult> {
  const local = deps.readLocal();
  const blocked = ocrTestBlockReason(local);
  if (blocked) return { ok: false, reason: blocked };

  const opened = await deps.openShift('TEST');
  const current = (await deps.listShifts()).find((s) => s.id === opened.id && s.mode === 'TEST');
  const reuse = reusableTestDevice(local, current);
  if (reuse) {
    deps.chooseDevice({ id: reuse.id, registeredTerminalId: null, testMode: true });
    await deps.refresh();
    return { ok: true, deviceName: reuse.name, reused: true };
  }

  if (!opened.code) return { ok: false, reason: 'NO_CODE' };
  const entered = await deps.submitCode(opened.code);
  if (entered.status !== 'OPEN' || !entered.credential) return { ok: false, reason: 'NOT_JOINED' };
  deps.saveCredential(entered.credential, entered.deviceName ?? null, 'TEST');

  const after = (await deps.listShifts()).find((s) => s.id === opened.id);
  const device = after?.devices.find((d) => d.name === entered.deviceName);
  if (!device) return { ok: false, reason: 'NOT_JOINED' };
  deps.saveLaunch({ shiftId: opened.id, deviceId: device.id, credential: entered.credential });
  deps.chooseDevice({ id: device.id, registeredTerminalId: null, testMode: true });
  await deps.refresh();
  return { ok: true, deviceName: entered.deviceName ?? null, reused: false };
}
