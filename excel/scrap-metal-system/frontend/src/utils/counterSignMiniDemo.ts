import type { TranslationKey } from '../i18n';
import type { SignNameDemoKind, SignNameWriteTiming } from './counterSignNameDemo';

/**
 * 署名頁の案内（D 草稿 AHmg1BUZx5oQRxmDovgBJu A・大王 2026-10-30「照 A 做」）。
 *
 * <p>① 枠の上の行は青い大字「↓ 下の白い枠の中に…」（矢印がゆっくり上下）。8 秒書かなければ浅い青の地・枠の光を強く。
 * 触れた瞬間に同じ場所で「書き終わったら、右下の『同意して送信』…↘」へ、手が止まれば「書き直すときは…」。
 * ② 指のお手本は枠の中（署名の線の下の層）で淡い青の線と半透明の手が一回だけ書く（約 2.9 秒）。触れれば 0.15 秒で消える。
 * もう一度は「お手本を見る」。「ペンでも書けます」は今までどおり枠の上の小窓でペン（裁定 130）。
 * ③ 枠の中に薄い大きな透かし「ご署名」と ×（何も書いていない間だけ）。旧「ここにお名前を」と印は廃止。</p>
 *
 * <p>🔴 案内は全部浮いた層（pointer-events: none）。署名の canvas には描かない（裁定 3）・他の物を 1px も動かさない（裁定 111）。</p>
 */

/** 小窓の寸法（pt = CSS px） */
export const SIGN_MINI_W = 330;
export const SIGN_MINI_H = 116;
/** 小窓の中の下線の高さ。字の下端をここへ揃える */
export const SIGN_MINI_BASELINE_Y = 90;
/** 字の高さ（「佐藤 金属」全体の外接箱） */
export const SIGN_MINI_GLYPH_H = 52;
/** 薄い灰色 */
export const SIGN_MINI_INK = '#a1a1a6';
/** 線の太さ（pt）。指はほぼ一定、ペンは起筆・収筆で細る（signNameWidthAt を掛ける） */
export const SIGN_MINI_LINE: Record<SignNameDemoKind, number> = { finger: 1.6, pen: 1.8 };

export const SIGN_MINI_FADE_IN_MS = 250;
export const SIGN_MINI_WRITE: SignNameWriteTiming = { writeMs: 3100, gapMs: [30, 90, 150], strokeBaseMs: 30 };
export const SIGN_MINI_HOLD_MS = 250;
export const SIGN_MINI_FADE_OUT_MS = 400;
/** 一回の長さ。親はこの時間で小窓を外す（CSS の animation-duration と同じ値） */
export const SIGN_MINI_TOTAL_MS = SIGN_MINI_FADE_IN_MS + SIGN_MINI_WRITE.writeMs + SIGN_MINI_HOLD_MS + SIGN_MINI_FADE_OUT_MS;
/** 字の外接箱を小窓へ: 高さ SIGN_MINI_GLYPH_H・左右中央・下端を下線へ。点 p を小窓の座標へ移す */
export function signMiniFit(strokes: readonly { pts: readonly (readonly [number, number])[] }[]) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const s of strokes) for (const [x, y] of s.pts) {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  const k = SIGN_MINI_GLYPH_H / (y1 - y0);
  const ox = (SIGN_MINI_W - (x1 - x0) * k) / 2 - x0 * k;
  const oy = SIGN_MINI_BASELINE_Y - y1 * k;
  return { k, ox, oy };
}

/** 小窓の下端と枠の上端の間（矢印の分） */
export const SIGN_MINI_GAP = 10;
/** 小窓を画面の端から離す最小の余白 */
export const SIGN_MINI_EDGE = 8;

/**
 * 小窓の置き場（画面の座標・position: fixed）。枠の上辺の中央の上に置き、画面の外へははみ出さない。
 * 🔴 枠の親の内容域は overflow: auto なので、枠の中の absolute で上へ出すと上端が切れた（2026-10-27 実測 16px）。
 * だから画面の座標で置く（body へ portal）。
 */
export function signMiniPlace(pad: { left: number; top: number; width: number }, viewportWidth: number): { left: number; top: number } {
  const left = Math.min(Math.max(SIGN_MINI_EDGE, pad.left + pad.width / 2 - SIGN_MINI_W / 2), Math.max(SIGN_MINI_EDGE, viewportWidth - SIGN_MINI_W - SIGN_MINI_EDGE));
  const top = Math.max(SIGN_MINI_EDGE, pad.top - SIGN_MINI_GAP - SIGN_MINI_H);
  return { left: Math.round(left), top: Math.round(top) };
}

/**
 * 枠の中で一回だけ書いて見せる指のお手本（D 草稿 AHmg1BUZx5oQRxmDovgBJu A v2・大王 2026-10-30 評論）。
 * 0.3 秒で書き始め 1.8 秒で書き終え、2.9 秒で淡く消える。CSS（counter-sign-pad.css）と同じ値
 */
export const SIGN_BOX_DEMO_DELAY_MS = 300;
export const SIGN_BOX_DEMO_WRITE_MS = 1800;
export const SIGN_BOX_DEMO_TOTAL_MS = 2900;
/** 触れられたお手本が淡く消える長さ（CSS の transition と同じ） */
export const SIGN_BOX_DEMO_FADE_MS = 150;
/** まだ一画も書いていない時間がこれを超えたら案内を強める（8 秒・書き直して 0 画に戻れば数え直す） */
export const SIGN_NUDGE_MS = 8000;

/** お手本 1 回の長さ: 指＝枠の中（A v2）・ペン＝枠の上の小窓（裁定 130 の「ペンでも書けます」） */
export function signDemoTotalMs(kind: SignNameDemoKind): number {
  return kind === 'finger' ? SIGN_BOX_DEMO_TOTAL_MS : SIGN_MINI_TOTAL_MS;
}

export interface SignGuideState {
  /** 流れているお手本（seq が変われば頭から）。fading＝枠の中の指のお手本が触れられて 0.15 秒で消えている途中 */
  demo: { kind: SignNameDemoKind; seq: number; fading?: true } | null;
  seq: number;
  /** 枠に何か書いてあるか */
  inked: boolean;
  /** 書かないまま 8 秒経った（案内の行に浅い青の地・枠の光を強く） */
  nudge: boolean;
}

export type SignGuideEvent =
  | { type: 'DEMO_DONE'; seq: number }
  | { type: 'NUDGE' }
  | { type: 'TOUCH' }
  | { type: 'REPLAY'; kind: SignNameDemoKind }
  | { type: 'CLEAR' };

/** 入場した時: 指のお手本を枠の中で自動で 1 回 */
export const SIGN_GUIDE_ENTER: SignGuideState = { demo: { kind: 'finger', seq: 1 }, seq: 1, inked: false, nudge: false };

/** 入場の状態。熟客（`isFamiliarQuiet`・大王 10-28 v10）はお手本を流さない（押せば流れる） */
export function signGuideEnter(familiarQuiet: boolean): SignGuideState {
  return familiarQuiet ? { ...SIGN_GUIDE_ENTER, demo: null } : SIGN_GUIDE_ENTER;
}

export function signGuideReduce(state: SignGuideState, event: SignGuideEvent): SignGuideState {
  switch (event.type) {
    case 'DEMO_DONE':
      // 押し直された後の古い終わりは無視
      if (!state.demo || state.demo.seq !== event.seq) return state;
      return { ...state, demo: null };
    case 'NUDGE':
      return state.inked || state.nudge ? state : { ...state, nudge: true };
    case 'TOUCH':
      // 触れた瞬間にお手本を消す（流れている途中でも）。枠の中の指は 0.15 秒で淡く消し、終わりの時刻に外す
      return { ...state, demo: state.demo?.kind === 'finger' ? { ...state.demo, fading: true } : null, inked: true, nudge: false };
    case 'REPLAY': {
      const seq = state.seq + 1;
      return { ...state, demo: { kind: event.kind, seq }, seq };
    }
    case 'CLEAR':
      // 0 画へ戻った: 8 秒は数え直す。お手本は流さない
      return { ...state, inked: false, nudge: false };
  }
}

/** 枠の上の大きい案内の段（A）: 入った／8 秒書かない／書いている／書き終えて手が止まった */
export type SignLinePhase = 'enter' | 'nudge' | 'writing' | 'done';

export function signLinePhase(guide: Pick<SignGuideState, 'inked' | 'nudge'>, cueSettled: boolean): SignLinePhase {
  if (!guide.inked) return guide.nudge ? 'nudge' : 'enter';
  return cueSettled ? 'done' : 'writing';
}

/** 段ごとの文言の鍵（{submit}・{clear} は釦の名前を差し込む） */
export const SIGN_LINE_KEY: Record<SignLinePhase, TranslationKey> = {
  enter: 'counterTablet.sign.lineEnter',
  nudge: 'counterTablet.sign.lineNudge',
  writing: 'counterTablet.sign.lineWriting',
  done: 'counterTablet.sign.lineDone',
};
