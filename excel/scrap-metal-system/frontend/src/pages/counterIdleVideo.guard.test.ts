/**
 * 🔴 <b>待機中の説明短片が「業務の邪魔をしない形」であることを固定する</b>（裁定 2026-09-20）。
 *
 * <h2>なぜ描画テストではなくソースを読むのか</h2>
 *
 * <p>{@code CounterTabletPage} は資格・長ポーリング・canvas を抱えていて描画できない
 * （{@code counterTabletCancel.guard.test.ts} と同じ事情）。そして此処の壊れ方は
 * <b>「条件が緩む」「属性が 1 つ落ちる」</b>で、どちらも例外を出さず、
 * 画面を見ても<b>その日の運次第でしか再現しない</b>。</p>
 *
 * <h2>固定する 4 つ</h2>
 * <ol>
 *   <li><b>{@code muted}</b> —— iOS は人が触るまで音つき動画を自動再生しない。
 *       外すと、朝いちばんの板では<b>一度も始まらない</b>。</li>
 *   <li><b>待機の面でしか出さない</b> —— 判定は {@code shouldPlayIdleVideo} 一本に通す。
 *       頁側で {@code deskIdleMs > ...} を直に書くと、面の条件が抜けても誰も気づかない。</li>
 *   <li><b>待機の計測は接客の計測と別物</b> —— 1 本にまとめると接客中に短片が出る。</li>
 *   <li><b>動画のファイルが実在する</b> —— 綴りを間違えても例外は出ず、黒い画面が出るだけ。</li>
 * </ol>
 *
 * ⚠️ この試験を消さないこと。消すと、次に誰かが「音が出たほうが親切」と考えて
 * {@code muted} を外し、板は永久に待機の字のままになる。
 */
import { describe, expect, it } from 'vitest';

const files = import.meta.glob('/src/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }) as Record<
  string,
  string
>;

/**
 * public/ に実在する動画の一覧。
 *
 * <p>⚠️ <b>`node:fs` は使わない。</b> ここは前端の tsconfig（DOM だけ・`@types/node` 無し）で
 * 型検査される。手元では通ってしまうことがある —— このマシンの `~/node_modules/@types/node`
 * を tsc が拾うため。CI にはそれが無いので、`node:fs` を書くと<b>手元は緑・CI は赤</b>になる。</p>
 */
const publicVideos = Object.keys(
  import.meta.glob('/public/**/*.mp4', { query: '?url', import: 'default', eager: true }),
);

function source(suffix: string): string {
  const key = Object.keys(files).find((k) => k.endsWith(suffix));
  if (!key) throw new Error(`ソースが見つからない: ${suffix}（走査 ${Object.keys(files).length} 件）`);
  return files[key]!;
}

/** ⚠️ コメントを外してから見る。この repo は注意書きに禁止形そのものを書く */
function code(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

const page = code(source('pages/CounterTabletPage.tsx'));
const util = code(source('utils/counterTablet.ts'));
const anim = code(source('components/counter/IdleAnimFace.tsx'));
const animUtil = code(source('utils/counterIdleAnim.ts'));
const animCss = Object.values(
  import.meta.glob('/src/styles/counter-idle-anim.css', { query: '?raw', import: 'default', eager: true }),
)[0] as string | undefined;

describe('待機中の説明短片の配線（裁定 2026-09-20）', () => {
  it('陽性対照: 頁に短片の面が実在する', () => {
    expect(page).toContain('IdleVideoFace');
    expect(page).toContain('counter-idle.mp4');
  });

  it('🔴 muted が付いている —— 外すと iOS で一度も始まらない', () => {
    const tag = page.slice(page.indexOf('function IdleVideoFace'));
    const video = tag.slice(tag.indexOf('<video'), tag.indexOf('/>', tag.indexOf('<video')));
    expect(video).toMatch(/\bmuted\b/);
    expect(video).toMatch(/\bplaysInline\b/);
    expect(video).toMatch(/\bloop\b/);
  });

  it('🔴 出す出さないは shouldPlayIdleVideo 一本に通す（頁で直に時間を比べない）', () => {
    expect(page).toMatch(/shouldPlayIdleVideo\(face, deskIdleMs\) \? \(counterIdleFaceKind\(\) === 'video' \? <IdleVideoFace \/> : <IdleAnimFace \/>\) : <IdleFace \/>/);
    // 頁側で自前の閾値比較を持たないこと（持つと面の条件が抜けても気づけない）
    expect(page).not.toMatch(/deskIdleMs\s*[><]=?\s*\d/);
  });

  it('🔴 判定そのものが「待機の面」を要求している', () => {
    const fn = util.slice(util.indexOf('export function shouldPlayIdleVideo'));
    expect(fn.slice(0, 200)).toContain("face === 'idle'");
  });

  it('🔴 待機の計測は接客の計測とは別の state で、面が変われば 0 に戻る', () => {
    expect(page).toContain('const [deskIdleMs, setDeskIdleMs] = useState(0)');
    expect(page).toContain('const [idleMs, setIdleMs] = useState(0)');
    // 面が待機でなくなったら即 0（この 1 行が無いと前の待機時間が持ち越される）
    expect(page).toMatch(/if\s*\(face\s*!==\s*'idle'\)\s*\{\s*setDeskIdleMs\(0\);\s*return;\s*\}/);
  });

  it('🔴 動画のファイルが public に実在する（綴り違いは黒画面になるだけで例外が出ない）', () => {
    expect(publicVideos).toContain('/public/counter-idle.mp4');
  });
});

describe('待機の説明・第 3 版（程序動画・大王 11-21 裁定）', () => {
  it('陽性対照: 部品・時間割・CSS が読めている', () => {
    expect(anim).toContain('export function IdleAnimFace');
    expect(animUtil).toContain('IDLE_ANIM_SCENE_MS');
    expect(animCss?.length ?? 0).toBeGreaterThan(2000);
  });

  it('🔴 今は旧い AI の短片を出す（大王 11-23 暫定で戻す・程序動画の部品は残し、改版し直すときはここを anim にする）', () => {
    const fn = animUtil.slice(animUtil.indexOf('export function counterIdleFaceKind'));
    expect(fn.slice(0, 120)).toContain("return 'video'");
  });

  it('🔴 幕は幕ごとの setTimeout・後始末で clearTimeout（毎フレームの rAF を回さない）', () => {
    expect(anim).not.toMatch(/requestAnimationFrame|setInterval/);
    expect(anim).toMatch(/setTimeout\(/);
    expect(anim).toMatch(/return \(\) => window\.clearTimeout\(id\)/);
  });

  it('🔴 画面の言語へ直に従わない（既定は日本語・小字の交代は idleAnimLocales 一本）', () => {
    expect(anim).toContain('idleAnimLocales(chosen, step.loop)');
    expect(anim).not.toMatch(/\bt\(\s*'counter\.idleAnim/);
  });

  it('🔴 客の言語釦は頁の setLocale から直に知らせる（locale の変化から推し量らない・Codex #1802 P2）', () => {
    expect(page).toMatch(/setLocale: \(next: Locale\) => \{ setLocale\(next\); emitCounterLocalePick\(next\); \}/);
    expect(anim).toContain('onCounterLocalePick(setChosen)');
    expect(anim).not.toContain('mountLocale');
  });

  it('🔴 「動きを減らす」では動きを全部外す', () => {
    expect(animCss).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.cia \*, \.cia-scene \{ animation: none !important; transition: none !important; \}/);
  });
});

