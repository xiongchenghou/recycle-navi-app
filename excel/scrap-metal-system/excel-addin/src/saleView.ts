/**
 * 「売鉄を送る」面板の言い方（草稿 v1・大王「照这版做」）。状態 → 見出し・本文・行・釦。DOM は触らない。
 * 結果の枠は送る釦の下に 1 つだけ（中身が変わっても上の物は動かない・裁定 111）。
 */
import type { Line, Summary } from './saleLedger';
import type { Last } from './saleSend';

export type SaleState =
  | { k: 'idle' }
  | { k: 'first'; step: string }
  | { k: 'sending'; rows?: number; retry?: boolean }
  | { k: 'done'; s: Summary; rows: number }
  | { k: 'net' | 'login' | 'busy' }
  | { k: 'bad'; message: string }
  | { k: 'notSent'; reason: string };

export interface View {
  tone: '' | 'ok' | 'wn' | 'bad';
  title: string;
  body: string;
  lines: Line[];
  /** 結果の枠の釦: resend＝さっきと同じ内容で / login＝ログイン画面へ */
  button?: 'resend' | 'login';
  /** 送る釦を押せない間 */
  busy: boolean;
}

const v = (p: Partial<View>): View => ({ tone: '', title: '', body: '', lines: [], busy: false, ...p });

export function viewOf(st: SaleState, path = ''): View {
  switch (st.k) {
    case 'idle': return v({});
    case 'first': return v({ title: '初回だけ準備します', body: st.step, busy: true });
    case 'sending': return v({ title: '送っています…', body: st.retry ? '少し待って自動でもう一度送ります' : st.rows == null ? '表を読んでいます' : `${st.rows} 行を読みました`, busy: true });
    case 'net': return v({ tone: 'bad', title: '送れませんでした', body: '系統につながりません。何も反映していません。つながったらもう一度押してください', button: 'resend' });
    case 'login': return v({ tone: 'bad', title: 'ログインしてから送れます', body: 'ログインし直すと、さっきの内容をそのまま送ります', button: 'login' });
    case 'busy': return v({ tone: 'wn', title: '系統が混んでいます', body: '少し待ってからもう一度押してください', button: 'resend' });
    case 'bad': return v({ tone: 'bad', title: '送れませんでした', body: st.message });
    case 'notSent': return v({ tone: 'bad', title: '送っていません', body: st.reason });
    case 'done': {
      const s = st.s;
      if (s.kind === 'copy') {
        return v({ tone: 'wn', title: 'このファイルは写しかもしれません', body: `前と別の場所から届きました。今回は何も反映していません。Web の「売鉄記録」で「同じ本／写し」を選んでください${path ? `\n今の場所: ${path}` : ''}` });
      }
      const c = s.counts;
      if (s.kind === 'ok') return v({ tone: 'ok', title: `送りました ${st.rows} 行`, body: `新しい ${c.added}・変わった ${c.changed}・そのまま ${c.unchanged}・空の行 ${c.ignoredBlank}` });
      const lines: Line[] = [...s.review];
      if (s.deleted) lines.push({ excelRow: undefined, text: `Excel から消えた行 ${s.deleted}` });
      for (const r of s.rejected) lines.push({ excelRow: r.excelRow, text: `送れなかった ${r.text}` });
      const title = s.reviewCount ? `送りました・Web で確認 ${s.reviewCount} 件` : `送れなかった行 ${s.rejected.length}`;
      const n = s.rejected.length;
      const arrived = n && c.accepted ? `${s.reviewCount ? `送れなかった ${n} 行の` : ''}ほかの ${c.accepted} 行は届いています。` : '';
      const body = s.reviewCount
        ? `Web の「売鉄記録」の「要確認」で選んでください。送り直しでは直りません${arrived && `\n${arrived}送れなかった行は直してから、もう一度押してください`}`
        : `${arrived}送れなかった行を直してから、もう一度押してください`;
      return v({ tone: s.reviewCount ? 'wn' : 'bad', title, body, lines });
    }
  }
}

/** 「前回 12/08 14:05・310 行」（日本時間） */
export function lastText(l: Last | null): string {
  if (!l) return '前回 なし';
  const d = new Date(new Date(l.at).getTime() + 9 * 3600_000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `前回 ${p(d.getUTCMonth() + 1)}/${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}・${l.rows} 行`;
}

/** 押されたキー → Office の近道の書き方（Ctrl/Alt/⌘ のどれか＋英数字 1 つ）。受けないキーは null */
export function comboOf(e: { key: string; code: string; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean }, mac: boolean): string | null {
  let ch = '';
  const m = /^(?:Key([A-Z])|Digit(\d))$/.exec(e.code || '');
  if (m) ch = m[1] ?? m[2];
  else if (/^[a-z0-9]$/i.test(e.key)) ch = e.key.toUpperCase();
  if (!ch) return null;
  const mods: string[] = [];
  if (mac ? e.metaKey : e.ctrlKey) mods.push(mac ? 'Command' : 'Ctrl');
  if (mac && e.ctrlKey) mods.push('Ctrl');
  if (e.altKey) mods.push('Alt');
  if (!mods.length) return null; // Shift だけ・修飾なしは文字入力とぶつかる
  if (e.shiftKey) mods.push('Shift');
  return [...mods, ch].join('+');
}
