/**
 * 端末ID（仮番の端末記号の元）は「このファイル × この PC」のもの。
 *
 * 端末ID は工作簿の _端末 に入っているので、ファイルをコピーすると 2 冊が同じ端末記号で仮番を切り、
 * 同じ仮番が 2 枚できる（後端は両方収めて要確認）。そこで発行したときの
 * 「場所（Office.context.document.url）」と「PC（アドインのブラウザ保存に置いた印）」を一緒に書いておき、
 * どちらかが今と違えば 新しい端末ID を取り直す（号池は大王 11-18 に撤去・押さえ番号はもう無い）。
 *
 * 未同期の行はそのまま送れる（後端は clientId で 1 回分にまとめる）。
 * 分からないとき（未保存で場所が空・ブラウザ保存が使えない）は取り直さない。
 */
export interface Bound { deviceId?: string; place?: string; machine?: string }
export interface Here { place: string; machine: string }
export type Verdict = { kind: 'keep' } | { kind: 'adopt' } | { kind: 'issue' } | { kind: 'reissue'; why: 'place' | 'machine' };

export function judge(b: Bound, h: Here): Verdict {
  if (!b.deviceId) return { kind: 'issue' };
  if (b.place && h.place && b.place !== h.place) return { kind: 'reissue', why: 'place' };
  if (b.machine && h.machine && b.machine !== h.machine) return { kind: 'reissue', why: 'machine' };
  if ((!b.place && h.place) || (!b.machine && h.machine)) return { kind: 'adopt' };
  return { kind: 'keep' };
}

/** 同じファイルの書き方の揺れ（大文字小文字・\ と /・?web=1 等・%エンコード）を 1 つに */
export function normPlace(url: string | undefined | null): string {
  let s = String(url ?? '').trim().replace(/[?#].*$/, '');
  try { s = decodeURIComponent(s); } catch { /* そのまま */ }
  return s.replace(/\\/g, '/').toLowerCase();
}

export const REISSUE_NOTE: Record<'place' | 'machine', string> = {
  place: 'この工作簿は別の場所から来た（コピー・別名で保存）ので、仮番の端末記号を取り直しました',
  machine: 'この工作簿は別の PC から来たので、仮番の端末記号を取り直しました',
};

interface DeviceStore {
  readDevice(): Promise<Bound>;
  writeDevice(deviceId: string, at?: Here): Promise<void>;
}

/** 工作簿の端末ID を今の場所・PC に結び付ける（コピーなら新しい端末ID） */
export async function bindDevice(book: DeviceStore, at: Here, newId: () => string) {
  const h = await book.readDevice();
  const verdict = judge(h, at);
  if (verdict.kind === 'keep') return { deviceId: h.deviceId!, verdict };
  const deviceId = verdict.kind === 'adopt' ? h.deviceId! : newId();
  await book.writeDevice(deviceId, at);
  return { deviceId, verdict };
}
