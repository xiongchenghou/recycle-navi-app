// @vitest-environment jsdom
import { useRef, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CounterNextActionScope } from './CounterNextAction';
import { DetailsFace, FacePrimary, ProfileFace, ScanFace, SignatureFace } from './CounterFaces';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { translate, type Locale } from '../../i18n';
import { COUNTER_SIGN_CUE_SETTLE_MS, counterNextActionKey } from '../../utils/counterNextAction';
import cueCss from '../../styles/counter-next-action.css?raw';

vi.mock('../../hooks/useMeasuredBox', () => ({ useMeasuredBox: () => [() => {}, { width: 980, height: 400 }] }));
const canvasContext = { setTransform: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo:vi.fn(), quadraticCurveTo:vi.fn(), arc:vi.fn(), fill:vi.fn(), stroke: vi.fn(), clearRect: vi.fn() };
const profile = { name: '合成 太郎', address: '合成市1-2', phone: '09000000000',
  plate: { region: '相模', plateClass: '300', kana: 'さ', plateNo: '1234' }, fromIdDoc: true,
  onChangeName: vi.fn(), onChangeAddress: vi.fn(), onChangePhone: vi.fn(),
  onConfirm: vi.fn(), onBack: vi.fn() };
const items = [{ productName: '上銅', netWeight: '12.4', unitPrice: '1500', amount: '18600' }];

function Scope({ children, blocked = false, scopeKey = 'synthetic:DETAILS', onCueVoice }: {
  children: ReactNode; blocked?: boolean; scopeKey?: string; onCueVoice?: (target: string) => void;
}) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  return <CounterNextActionScope rootRef={rootRef} blocked={blocked} scopeKey={scopeKey} onCueVoice={onCueVoice}>
    <div ref={rootRef}>{children}</div>
  </CounterNextActionScope>;
}
function primary(target = 'counter-details-ok', disabled = false, onClick = vi.fn()) {
  return <FacePrimary testId={target} disabled={disabled} onClick={onClick}><span>合成主操作</span></FacePrimary>;
}
function cue(target = 'counter-details-ok') {
  return screen.getByTestId(target).closest('[data-next-action]') as HTMLElement;
}
function pointer(type: string, id = 1, x = 50, y = 50) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, { pointerId: { value: id }, clientX: { value: x }, clientY: { value: y },
    pressure: { value: 0.5 }, pointerType: { value: 'touch' } });
  fireEvent(screen.getByTestId('counter-sign-canvas'), event);
}

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(canvasContext as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,synthetic-signature');
  vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0,
    width: 900, height: 309, right: 900, bottom: 309, x: 0, y: 0, toJSON: () => {} });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); useLayoutStore.setState({ locale: 'ja-JP' }); });

describe('現在の主操作の案内', () => {
  it.each(['counter-yes', 'counter-scan-read', 'counter-profile-ok', 'counter-contact-ok',
    'counter-sign-submit', 'counter-details-ok'])('%s の実際の操作名を案内する', target => {
    render(<Scope>{primary(target)}</Scope>);
    const key = counterNextActionKey(target)!;
    expect(cue(target).getAttribute('data-cue-active')).toBe('true');
    expect(cue(target).querySelector('p')?.textContent).toBe(translate('ja-JP', 'counterTablet.nextAction.press', { action: translate('ja-JP', key) }));
    // 🔴 大王 10-11「小箭头太搞笑」: 1 行に矢印は出さない。手は釦の中（字の右）に居る
    expect(cue(target).querySelector('p svg')).toBeNull();
    expect(screen.getByTestId(target).querySelector('.counter-tap svg')).toBeTruthy();
  });
  it.each(['ja-JP', 'zh-CN', 'en-US'] as Locale[])('%s に切り替えると案内も現在の言語になる', locale => {
    render(<Scope>{primary()}</Scope>);
    act(() => useLayoutStore.getState().setLocale(locale));
    expect(cue().textContent).toContain(translate(locale, 'counterTablet.nextAction.press', { action: translate(locale, 'counterTablet.details.ok') }));
  });
  it('禁止中も案内の席と釦を保持し、操作の可否を変えない', () => {
    const view = render(<Scope>{primary()}</Scope>);
    const button = screen.getByTestId('counter-details-ok');
    const hint = cue().querySelector('p');
    view.rerender(<Scope blocked>{primary()}</Scope>);
    expect(cue().getAttribute('data-cue-active')).toBe('false');
    expect(cue().querySelector('p')).toBe(hint);
    expect(hint?.getAttribute('aria-hidden')).toBe('true');
    expect(screen.getByTestId('counter-details-ok')).toBe(button);
    expect(button).toHaveProperty('disabled', false);
    view.rerender(<Scope>{primary()}</Scope>);
    expect(cue().getAttribute('data-cue-active')).toBe('true');
  });
  it('無効な釦は案内も操作も止まり、有効になってから案内する', () => {
    const click = vi.fn();
    const view = render(<Scope>{primary('counter-details-ok', true, click)}</Scope>);
    expect(cue().getAttribute('data-cue-active')).toBe('false');
    fireEvent.click(screen.getByTestId('counter-details-ok'));
    expect(click).not.toHaveBeenCalled();
    view.rerender(<Scope>{primary('counter-details-ok', false, click)}</Scope>);
    expect(cue().getAttribute('data-cue-active')).toBe('true');
  });
  it('手の合図（動効 2）は押せるようになって 1 秒で始まり、押されるまで続く。時間経過では確認を実行しない', () => {
    vi.useFakeTimers();
    const click = vi.fn(); const view = render(<Scope>{primary('counter-details-ok', false, click)}</Scope>);
    expect(cue().getAttribute('data-cue-motion')).toBe('off');
    act(() => vi.advanceTimersByTime(999)); expect(cue().getAttribute('data-cue-motion')).toBe('off');
    act(() => vi.advanceTimersByTime(1)); expect(cue().getAttribute('data-cue-motion')).toBe('on');
    act(() => vi.advanceTimersByTime(60_000)); expect(cue().getAttribute('data-cue-motion')).toBe('on');
    expect(click).not.toHaveBeenCalled(); expect(vi.getTimerCount()).toBe(0);
    view.rerender(<Scope blocked>{primary('counter-details-ok', false, click)}</Scope>);
    expect(cue().getAttribute('data-cue-motion')).toBe('off');
  });
  it('🔴 久しく押さないと段階で強める: 1 秒 三層 → 8 秒 光の輪を強く → 16 秒 声 1 回（全客同じ・草稿 v10）', () => {
    vi.useFakeTimers();
    const voice = vi.fn();
    const view = render(<Scope onCueVoice={voice}>{primary()}</Scope>);
    expect(cue().getAttribute('data-cue-level')).toBe('off');
    act(() => vi.advanceTimersByTime(1_000)); expect(cue().getAttribute('data-cue-level')).toBe('gentle');
    act(() => vi.advanceTimersByTime(6_999)); expect(cue().getAttribute('data-cue-level')).toBe('gentle');
    act(() => vi.advanceTimersByTime(1)); expect(cue().getAttribute('data-cue-level')).toBe('strong');
    expect(voice).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(7_999)); expect(voice).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1)); expect(voice).toHaveBeenCalledTimes(1);
    expect(voice).toHaveBeenCalledWith('counter-details-ok');
    // 声は 1 回だけ。それ以上は強めない・時計を残さない
    act(() => vi.advanceTimersByTime(120_000)); expect(voice).toHaveBeenCalledTimes(1);
    expect(cue().getAttribute('data-cue-level')).toBe('strong'); expect(vi.getTimerCount()).toBe(0);
    // 押せなくなったら止まり、押せるようになったら最初から
    view.rerender(<Scope blocked onCueVoice={voice}>{primary()}</Scope>);
    expect(cue().getAttribute('data-cue-level')).toBe('off');
    view.rerender(<Scope onCueVoice={voice}>{primary()}</Scope>);
    act(() => vi.advanceTimersByTime(1_000)); expect(cue().getAttribute('data-cue-level')).toBe('gentle');
  });
  it('客が押したら強める前に止まり、声も出さない', () => {
    vi.useFakeTimers();
    const voice = vi.fn();
    render(<Scope onCueVoice={voice}>{primary()}</Scope>);
    act(() => vi.advanceTimersByTime(3_000));
    fireEvent.click(screen.getByText('合成主操作'));
    expect(cue().getAttribute('data-cue-level')).toBe('off');
    act(() => vi.advanceTimersByTime(60_000)); expect(voice).not.toHaveBeenCalled();
  });
  it('押せない釦は手も光も出さない（缺项は 1 行の理由だけ）', () => {
    vi.useFakeTimers();
    const voice = vi.fn();
    render(<Scope onCueVoice={voice}>{primary('counter-details-ok', true)}</Scope>);
    act(() => vi.advanceTimersByTime(60_000));
    expect(cue().getAttribute('data-cue-level')).toBe('off'); expect(voice).not.toHaveBeenCalled();
  });
  it('手は絵だけで、釦の文字を変えない', () => {
    render(<Scope>{primary()}</Scope>);
    expect(screen.getByTestId('counter-details-ok').textContent).toBe('合成主操作');
    expect(screen.getByTestId('counter-details-ok').querySelector('.counter-tap')?.getAttribute('aria-hidden')).toBe('true');
  });
  it('案内自体は押せず、釦の元の操作を一回だけ呼び、次の受付で再開する', () => {
    vi.useFakeTimers();
    const click = vi.fn(); const child = primary('counter-details-ok', false, click);
    const view = render(<Scope>{child}</Scope>);
    fireEvent.click(cue().querySelector('p')!); expect(click).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('合成主操作'));
    expect(click).toHaveBeenCalledTimes(1); expect(cue().getAttribute('data-cue-active')).toBe('false');
    act(() => vi.advanceTimersByTime(60_000)); expect(click).toHaveBeenCalledTimes(1);
    view.rerender(<Scope scopeKey="synthetic-next:DETAILS">{child}</Scope>);
    expect(cue().getAttribute('data-cue-active')).toBe('true');
  });
  it.each(['input', 'textarea', 'contenteditable'])('%s の入力・変換中は止まり、焦点が離れると再開する', async editor => {
    render(<Scope>{editor === 'input' ? <input aria-label="合成入力" /> : editor === 'textarea'
      ? <textarea aria-label="合成入力" /> : <div contentEditable role="textbox" tabIndex={0} aria-label="合成入力" />}{primary()}</Scope>);
    const input = screen.getByLabelText('合成入力');
    act(() => input.focus()); fireEvent.compositionStart(input);
    expect(cue().getAttribute('data-cue-active')).toBe('false');
    fireEvent.compositionEnd(input); expect(cue().getAttribute('data-cue-active')).toBe('false');
    await act(async () => { input.blur(); await Promise.resolve(); });
    expect(cue().getAttribute('data-cue-active')).toBe('true');
  });
  it('閉じた編集欄の古い焦点で案内を止め続けない', () => {
    const view = render(<Scope><input aria-label="合成入力" />{primary()}</Scope>);
    act(() => screen.getByLabelText('合成入力').focus()); expect(cue().getAttribute('data-cue-active')).toBe('false');
    view.rerender(<Scope>{primary()}</Scope>);
    expect(cue().getAttribute('data-cue-active')).toBe('true');
  });
  it('入力を終えて直接主釦を押した時も、その操作後に案内を再点灯しない', async () => {
    const click = vi.fn();
    render(<Scope><input aria-label="合成入力" />{primary('counter-details-ok', false, click)}</Scope>);
    const input = screen.getByLabelText('合成入力');
    act(() => input.focus()); expect(cue().getAttribute('data-cue-active')).toBe('false');
    fireEvent.click(screen.getByTestId('counter-details-ok'));
    await act(async () => { input.blur(); await Promise.resolve(); });
    expect(click).toHaveBeenCalledTimes(1);
    expect(cue().getAttribute('data-cue-active')).toBe('false');
  });
  it('背景の画面は光らず、戻った時も自動操作せず、アンマウントで計時を消す', () => {
    vi.useFakeTimers(); const visibility = vi.spyOn(document, 'visibilityState', 'get');
    const click = vi.fn(); const view = render(<Scope>{primary('counter-details-ok', false, click)}</Scope>);
    visibility.mockReturnValue('hidden'); fireEvent(document, new Event('visibilitychange'));
    expect(cue().getAttribute('data-cue-active')).toBe('false'); expect(vi.getTimerCount()).toBe(0);
    visibility.mockReturnValue('visible'); fireEvent(document, new Event('visibilitychange'));
    expect(cue().getAttribute('data-cue-active')).toBe('true'); expect(click).not.toHaveBeenCalled();
    view.unmount(); expect(vi.getTimerCount()).toBe(0);
  });
  it('専用画面外には包みを足さない。編集の「決定」は手だけ（1 行の席を足さない）。押させない釦には何も付けない', () => {
    const view = render(primary()); expect(screen.getByTestId('counter-details-ok').parentElement?.tagName).toBe('DIV');
    expect(document.querySelector('[data-next-action]')).toBeNull();
    view.rerender(<Scope>{primary('counter-edit-save')}</Scope>);
    expect(cue('counter-edit-save').getAttribute('data-cue-hint')).toBe('false');
    expect(cue('counter-edit-save').getAttribute('data-cue-active')).toBe('true');
    expect(cue('counter-edit-save').querySelector('p')).toBeNull();
    view.rerender(<Scope><FacePrimary testId="counter-not-me-confirm" cue={false} onClick={vi.fn()}>合成</FacePrimary></Scope>);
    expect(document.querySelector('[data-next-action]')).toBeNull();
  });
  it('押せない理由は釦の上の 1 行に出す（直す＝赤・次にすること＝青・待つ＝灰）。押せるようになったら案内へ戻る', () => {
    const view = render(<Scope><FacePrimary testId="counter-details-ok" disabled onClick={vi.fn()}
      reason={{ key: 'counterTablet.details.waiting', tone: 'wait' }}>合成</FacePrimary></Scope>);
    expect(cue().getAttribute('data-cue-reason')).toBe('wait');
    expect(cue().querySelector('p')?.textContent).toBe(translate('ja-JP', 'counterTablet.details.waiting'));
    expect(cue().querySelector('p')?.getAttribute('aria-hidden')).toBe('false');
    view.rerender(<Scope><FacePrimary testId="counter-details-ok" onClick={vi.fn()}
      reason={{ key: 'counterTablet.details.waiting', tone: 'wait' }}>合成</FacePrimary></Scope>);
    expect(cue().getAttribute('data-cue-reason')).toBeNull();
    expect(cue().querySelector('p')?.textContent).toContain(translate('ja-JP', 'counterTablet.details.ok'));
  });
  it('合図は寸法を動かさず（席は visibility・釦は scale）、動きを減らす設定では止まる', () => {
    expect(cueCss).toContain('visibility: hidden');
    expect(cueCss).toContain('@media (prefers-reduced-motion: reduce)');
    expect(cueCss).toContain('animation: none');
    // 釦の縮みは transform ではなく scale（`.counter-press:active` の沈みを潰さない）
    const press = cueCss.slice(cueCss.indexOf('@keyframes counterTapPress'), cueCss.indexOf('@keyframes counterTapHand'));
    expect(press).toMatch(/scale:\s*0\.97/);
    expect(press).not.toMatch(/transform\s*:/);
    // 繰り返すのは手の合図（2.8 秒）と、直す釦の明滅（1 秒・大王 10-18「要强提醒，一闪一闪的」）だけ
    // 強い合図（10-28 v10）は手と同じ 2.8 秒の巡りで息をし、強めた後の光だけ 2 秒
    // 精修 v1 ⑦（11-03）: 店員待ちの呼吸する丸は 1.8 秒（scale だけ・寸法は動かさない）
    // 精修 v2 ⑦（11-03）: 待機・断線の点 3 つは 1.2 秒（不透明度だけ）
    for (const line of cueCss.split('\n').filter(l => l.includes('infinite'))) expect(line).toMatch(/counterTap(Press|Hand|Ripple) 2800ms|counterFixBlink 1000ms|counterCue(Breathe|Glow)(Gentle|Strong) (2800|2000)ms|counterWaitBreath 1800ms|counterWaitDot 1200ms/);
    // 光の輪は box-shadow・息は scale —— どちらも寸法を変えない（裁定 111）
    const glow = cueCss.slice(cueCss.indexOf('@keyframes counterCueGlowGentle'));
    expect(glow).toMatch(/box-shadow/);
    expect(cueCss).not.toMatch(/@keyframes counterCue[^{]*\{[^@]*(width|height|margin|padding)\s*:/);
  });
  it('🔴 動きを減らす設定では、繰り返す動き（手・波紋・釦の縮み・青い光の息 gentle/strong・赤の明滅）が全部止まる（A 10-30）', () => {
    const at = cueCss.indexOf('@media (prefers-reduced-motion: reduce)');
    const reduced = cueCss.slice(at);
    const outside = cueCss.slice(0, at);
    // 属性の値は問わずに比べる（`[data-cue-level]` で gentle も strong も止める）
    const norm = (sel: string) => sel.replace(/="[^"]*"/g, '').replace(/\s+/g, ' ').trim();
    const stopped = new Set<string>();
    for (const m of reduced.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (/animation:\s*none/.test(m[2])) m[1].split(',').forEach(s => stopped.add(norm(s)));
    }
    const moving: string[] = [];
    for (const m of outside.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (/infinite/.test(m[2]) && !m[1].includes('@keyframes')) m[1].split(',').forEach(s => moving.push(norm(s)));
    }
    expect(moving.length).toBeGreaterThanOrEqual(6);
    expect(moving).toContain('.counter-next-action[data-cue-level] > button');
    for (const sel of moving) expect(stopped, sel).toContain(sel);
  });
});

describe('実際の受付画面との接続', () => {
  it('読取りはカメラが使える通常状態だけを案内し、拒否・処理中・失敗時は止める', () => {
    const read = vi.fn(); const props = { testMode: true, onRead: read };
    const view = render(<Scope><ScanFace {...props} phase="IDLE" camera="READY" /></Scope>);
    // 入った直後は開場動画（10-26）が流れる間、手は待つ（代わりに ③ から釦が脈打つ）
    expect(cue('counter-scan-read').getAttribute('data-cue-active')).toBe('false');
    view.rerender(<Scope><ScanFace {...props} phase="READING" camera="READY" /></Scope>);
    // 読み取り中から置く段へ戻っても動画は流し直さない＝元の手へ戻る
    view.rerender(<Scope><ScanFace {...props} phase="IDLE" camera="READY" /></Scope>);
    expect(cue('counter-scan-read').getAttribute('data-cue-active')).toBe('true');
    view.rerender(<Scope><ScanFace {...props} phase="IDLE" camera="DENIED" /></Scope>);
    expect(document.querySelector('[data-cue-active="true"]')).toBeNull();
    view.rerender(<Scope><ScanFace {...props} phase="READING" camera="READY" /></Scope>);
    expect(document.querySelector('[data-cue-active="true"]')).toBeNull();
    view.rerender(<Scope><ScanFace {...props} phase="RETRY" camera="READY" /></Scope>);
    expect(cue('counter-scan-read').getAttribute('data-cue-active')).toBe('false');
    expect(read).not.toHaveBeenCalled();
  });
  it('🔴 10-11「姓名先做成硬必填」: 氏名が空なら主釦は灰色の「この内容で進む」、上の 1 行に赤で「赤い枠 1 か所」。手の合図は出さない', () => {
    render(<Scope><ProfileFace {...profile} name="" /></Scope>);
    const ok = screen.getByTestId('counter-profile-ok') as HTMLButtonElement;
    expect(ok.disabled).toBe(true);
    expect(ok.textContent).toBe(translate('ja-JP', 'counterTablet.confirm.yes'));
    expect(cue('counter-profile-ok').getAttribute('data-cue-reason')).toBe('fix');
    expect(cue('counter-profile-ok').getAttribute('data-cue-active')).toBe('false');
    expect(cue('counter-profile-ok').querySelector('p')?.textContent).toBe(translate('ja-JP', 'counterTablet.profile.fixCount', { count: 1 }));
    expect(screen.getByTestId('counter-row-name').getAttribute('data-fix')).toBe('yes');
  });
  it('本人確認は必須情報と復元が揃ってから案内し、編集中は主操作を案内しない', () => {
    // v3.2: 電話・住所はとばせるので、止まる形は打ちかけの電話番号で見る
    const view = render(<Scope><ProfileFace {...profile} phone="0901" /></Scope>);
    expect(cue('counter-profile-ok').getAttribute('data-cue-active')).toBe('false');
    view.rerender(<Scope><ProfileFace {...profile} registrationBusy registrationCanConfirm={false} /></Scope>);
    expect(cue('counter-profile-ok').getAttribute('data-cue-active')).toBe('false');
    view.rerender(<Scope><ProfileFace {...profile} /></Scope>);
    expect(cue('counter-profile-ok').getAttribute('data-cue-active')).toBe('true');
    fireEvent.click(screen.getByTestId('counter-row-phone-edit'));
    expect(cue('counter-profile-ok').getAttribute('data-cue-active')).toBe('false');
    // 電話の「完了」は手の合図だけ（1 行の席は足さない —— 鍵盤の頁の高さを変えない）
    expect(cue('counter-phone-done').getAttribute('data-cue-hint')).toBe('false');
    expect(cue('counter-phone-done').querySelector('p')).toBeNull();
    fireEvent.click(screen.getByTestId('counter-phone-done'));
    expect(cue('counter-profile-ok').getAttribute('data-cue-active')).toBe('true');
  });
  it('署名の合図は書き終えて手が止まってから 1 度だけ点け、書き足しても消さない（10-10「确认按钮一直在乱跳」）。未完成・処理中は止まる', () => {
    vi.useFakeTimers();
    try {
      const submit = vi.fn(); const props = { consentText: '合成同意文', onSubmit: submit, onBack: null };
      const view = render(<Scope><SignatureFace {...props} busy={false} /></Scope>);
      const active = () => cue('counter-sign-submit').getAttribute('data-cue-active');
      const send = () => screen.getByTestId('counter-sign-submit') as HTMLButtonElement;
      expect(active()).toBe('false');
      pointer('pointerdown'); pointer('pointermove', 1, 120, 100);
      expect(active()).toBe('false');
      pointer('pointerup');
      expect(active()).toBe('false');   // 離した瞬間には点けない（一画ごとに点け消ししない）
      expect(send().disabled).toBe(false);   // 釦そのものは署名が在れば押せる
      act(() => { vi.advanceTimersByTime(COUNTER_SIGN_CUE_SETTLE_MS - 100); });
      pointer('pointerdown', 2);   // 続きを書き始めた —— 待ち直す
      act(() => { vi.advanceTimersByTime(COUNTER_SIGN_CUE_SETTLE_MS); });
      expect(active()).toBe('false');
      pointer('pointermove', 2, 150, 100); pointer('pointerup', 2);
      act(() => { vi.advanceTimersByTime(COUNTER_SIGN_CUE_SETTLE_MS); });
      expect(active()).toBe('true');
      pointer('pointerdown', 3); pointer('pointermove', 3, 170, 110);
      expect(active()).toBe('true');   // 点いた後は書き足しても消さない
      expect(send().disabled).toBe(false);
      pointer('pointerup', 3);
      view.rerender(<Scope><SignatureFace {...props} busy /></Scope>);
      expect(active()).toBe('false');
      view.rerender(<Scope><SignatureFace {...props} busy={false} /></Scope>);
      fireEvent.click(send());
      expect(submit).toHaveBeenCalledTimes(1); expect(submit.mock.calls[0][0].strokes).toHaveLength(3);
      expect(active()).toBe('false');
    } finally {
      vi.useRealTimers();
    }
  });
  it('書き直すと合図は消え、書き直した署名でもう一度待つ', () => {
    vi.useFakeTimers();
    try {
      render(<Scope><SignatureFace consentText="合成" busy={false} onSubmit={vi.fn()} onBack={null} /></Scope>);
      const active = () => cue('counter-sign-submit').getAttribute('data-cue-active');
      pointer('pointerdown'); pointer('pointermove', 1, 120, 100); pointer('pointerup');
      act(() => { vi.advanceTimersByTime(COUNTER_SIGN_CUE_SETTLE_MS); });
      expect(active()).toBe('true');
      fireEvent.click(screen.getByTestId('counter-sign-clear'));
      expect(active()).toBe('false');
      pointer('pointerdown', 2); pointer('pointermove', 2, 150, 100); pointer('pointerup', 2);
      expect(active()).toBe('false');
      act(() => { vi.advanceTimersByTime(COUNTER_SIGN_CUE_SETTLE_MS); });
      expect(active()).toBe('true');
    } finally {
      vi.useRealTimers();
    }
  });
  it('明細の撤回中は釦の上の理由が「係員が明細を直しています」（staff・橙）。普段の待ちは灰', () => {
    const props = { onConfirm: vi.fn(), onBack: vi.fn() };
    const view = render(<Scope><DetailsFace {...props} items={[]} /></Scope>);
    expect(cue().getAttribute('data-cue-reason')).toBe('wait');
    view.rerender(<Scope><DetailsFace {...props} items={[]} withdrawn /></Scope>);
    expect(cue().getAttribute('data-cue-reason')).toBe('staff');
    expect(cue().querySelector('p')?.textContent).toBe(translate('ja-JP', 'counterTablet.details.withdrawn'));
    expect(cueCss).toMatch(/\[data-cue-reason="staff"\] \.counter-next-action__hint \{[^}]*visibility: visible[^}]*color: #b45309/);
  });
  it('明細確認は最終送信を兼ね、空明細とPC待機は案内せず、クリック一回だけを送る', () => {
    vi.useFakeTimers(); const confirm = vi.fn(); const props = { total: '¥18,600', onConfirm: confirm, onBack: vi.fn() };
    const view = render(<Scope><DetailsFace {...props} items={[]} /></Scope>);
    expect(cue().getAttribute('data-cue-active')).toBe('false');
    view.rerender(<Scope><DetailsFace {...props} items={items as never} /></Scope>);
    expect(cue().getAttribute('data-cue-active')).toBe('true');
    fireEvent.click(screen.getByTestId('counter-details-ok')); expect(confirm).toHaveBeenCalledTimes(1);
    expect(cue().getAttribute('data-cue-active')).toBe('false');
    view.rerender(<Scope><DetailsFace {...props} items={items as never} awaitingPc /></Scope>);
    expect(screen.queryByTestId('counter-details-ok')).toBeNull();
    expect(document.querySelector('[data-next-action]')).toBeNull();
    act(() => vi.advanceTimersByTime(60_000)); expect(confirm).toHaveBeenCalledTimes(1);
  });
});

describe('署名欄の案内（大王 10-11 草稿 ③「客户经常不知道这里是干什么的」）', () => {
  const props = { consentText: '合成同意文', onSubmit: vi.fn(), onBack: null, busy: false };
  it('🔴 A（D 草稿 AHmg1BUZx5oQRxmDovgBJu）: 枠の中は透かし・× と指のお手本だけ。「ペンでも書けます」は枠の外。触れたら透かしは淡く消え、全部消すと戻る（お手本は戻さない）', () => {
    render(<Scope><SignatureFace {...props} /></Scope>);
    const pad = screen.getByTestId('counter-sign-pad');
    expect(pad.getAttribute('data-pad')).toBe('empty');
    // 精修 v1 ⑥: 枠の名前の札「ご署名欄」は外した（透かしと重複）
    expect(screen.getByTestId('counter-sign-guide').textContent)
      .toBe(translate('ja-JP', 'counterTablet.sign.watermark') + '×');
    expect(pad.contains(screen.getByTestId('counter-sign-canvas'))).toBe(true);
    expect(screen.getByTestId('counter-sign-box-demo')).toBeTruthy();
    const ways = screen.getByTestId('counter-sign-ways');
    expect(pad.contains(ways)).toBe(false);
    expect(ways.textContent).toBe(translate('ja-JP', 'counterTablet.sign.byPen'));
    pointer('pointerdown');
    expect(pad.getAttribute('data-pad')).toBe('inked');
    expect(screen.getByTestId('counter-sign-box-demo').getAttribute('data-fading')).toBe('yes');
    pointer('pointermove', 1, 120, 100); pointer('pointerup');
    fireEvent.click(screen.getByTestId('counter-sign-clear'));
    expect(pad.getAttribute('data-pad')).toBe('empty');
    expect(screen.getByTestId('counter-sign-watermark')).toBeTruthy();
  });
  it('一画戻すで 0 画になったら枠は「書く前」へ戻る（透かしが戻る）', () => {
    render(<Scope><SignatureFace {...props} /></Scope>);
    pointer('pointerdown'); pointer('pointermove', 1, 120, 100); pointer('pointerup');
    expect(screen.getByTestId('counter-sign-pad').getAttribute('data-pad')).toBe('inked');
    fireEvent.click(screen.getByTestId('counter-sign-undo'));
    expect(screen.getByTestId('counter-sign-pad').getAttribute('data-pad')).toBe('empty');
    expect(screen.queryByTestId('counter-sign-mini')).toBeNull();
  });
  it('🔴 案内は絵だけ: 触れるのは canvas だけで、案内は署名の画像（canvas）に描かない', () => {
    canvasContext.stroke.mockClear();   // 前の例の筆跡を数えない（描き手の lineWidth 等も同じ物に載るので stroke だけ）
    render(<Scope><SignatureFace {...props} /></Scope>);
    const guide = screen.getByTestId('counter-sign-guide');
    expect(guide.getAttribute('aria-hidden')).toBe('true');
    expect(guide.contains(screen.getByTestId('counter-sign-canvas'))).toBe(false);
    expect(canvasContext.stroke).not.toHaveBeenCalled();
  });
  it('未署名の送信釦は送信の名のまま灰色で、押せない理由は上の 1 行（青）', () => {
    render(<Scope><SignatureFace {...props} /></Scope>);
    const send = screen.getByTestId('counter-sign-submit') as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    expect(send.textContent).toBe(translate('ja-JP', 'counterTablet.sign.submit'));
    expect(cue('counter-sign-submit').getAttribute('data-cue-reason')).toBe('todo');
    expect(cue('counter-sign-submit').querySelector('p')?.textContent).toBe(translate('ja-JP', 'counterTablet.sign.needSignature'));
  });
  it('販売の確認署名では、合図も釦と同じ「確認して完了」と言う（「同意して送信」と食い違わせない）', () => {
    vi.useFakeTimers();
    try {
      render(<Scope><SignatureFace {...props} sale /></Scope>);
      pointer('pointerdown'); pointer('pointermove', 1, 120, 100); pointer('pointerup');
      act(() => { vi.advanceTimersByTime(COUNTER_SIGN_CUE_SETTLE_MS); });
      const hint = cue('counter-sign-submit').querySelector('p')?.textContent ?? '';
      expect(screen.getByTestId('counter-sign-submit').textContent).toBe(translate('ja-JP', 'counterTablet.sale.sign.submit'));
      expect(hint).toContain(translate('ja-JP', 'counterTablet.sale.sign.submit'));
      expect(hint).not.toContain(translate('ja-JP', 'counterTablet.sign.submit'));
    } finally {
      vi.useRealTimers();
    }
  });
});
