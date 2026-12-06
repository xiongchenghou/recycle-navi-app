// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { PhonePad, ProfileFace, ScanFace, SignatureFace } from './CounterFaces';
import { CounterOfflineFace } from './CounterWaitFaces';
import { CounterTakeBackOverlay } from './CounterTakeBack';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { scanShowsCameraErrorCard } from '../../utils/counterScanFace';
import { translate } from '../../i18n';
import pressCss from '../../styles/index.css?raw';
import signCss from '../../styles/counter-sign-pad.css?raw';

/**
 * OCR 平板 UI 精修 第二批（草稿 4AmkLeVaXUdgquVfKN1Bo2・大王 11-03「照这版做」・⑦「いらっしゃいませ」は不加）。
 * 見た目のうち、戻すと意味が変わる物（二つに分けた副釦・処理中の主釦・頂部帯の下の鍵盤・取り戻しの輪・
 * 地の無い案内・カメラの案内カード・断線の「つなぎ直しています」・押した一瞬・透明度だけの入場）を固定する。
 */
vi.mock('../../hooks/useMeasuredBox', () => ({
  useMeasuredBox: () => [() => {}, { width: 880, height: 400 }],
}));
beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(cleanup);
const noop = () => {};

function profile(props: Partial<React.ComponentProps<typeof ProfileFace>> = {}) {
  return render(
    <ProfileFace
      registrationKind="INDIVIDUAL" name="架空 太郎" address="架空県架空市1-2-3" phone="09000001111"
      plate={{ region: '', plateClass: '', kana: '', plateNo: '8888' }} fromIdDoc strict
      onChangeAddress={noop} onConfirm={noop} onBack={noop} onNotMe={noop} onSkipPhone={noop}
      onSkipAddress={noop} onChangePhone={noop} onChangeAge={noop} onChangeName={noop}
      {...props}
    />,
  );
}

describe('① 「私ではありません」「証明書を読み直す」は別々の白い釦', () => {
  it('外の共通の枠を外し、2 つともそれぞれ枠を持つ', () => {
    profile();
    const notMe = screen.getByTestId('counter-profile-not-me');
    const rescan = screen.getByTestId('counter-profile-rescan');
    expect(notMe.className).toContain('border-slate-300');
    expect(rescan.className).toContain('border-slate-300');
    const wrap = notMe.closest('[data-split]') as HTMLElement;
    expect(wrap).not.toBeNull();
    expect(wrap.className).not.toContain('border-2');
  });
});

describe('② 処理中は主釦が青いまま、中で回って「保存しています…」', () => {
  it('保存中: 押せない・青のまま・回る輪と字', () => {
    profile({ registrationBusy: true });
    const ok = screen.getAllByTestId('counter-profile-ok')[0] as HTMLButtonElement;
    expect(ok.disabled).toBe(true);
    expect(ok.getAttribute('aria-busy')).toBe('true');
    expect(ok.className).not.toContain('disabled:bg-neutral-200');
    const busy = within(ok).getByTestId('counter-profile-ok-busy');
    expect(busy.textContent).toBe(translate('ja-JP', 'counterTablet.busy.saving'));
    expect(busy.querySelector('.counter-spin')).not.toBeNull();
  });
  it('平常: 回る輪は無い', () => {
    profile();
    expect(screen.queryByTestId('counter-profile-ok-busy')).toBeNull();
  });
  it('署名の送信中は「送信しています…」', () => {
    render(<SignatureFace consentText="…" busy onSubmit={noop} onBack={noop} />);
    expect(screen.getByTestId('counter-sign-submit-busy').textContent).toBe(translate('ja-JP', 'counterTablet.busy.sending'));
  });
});

describe('③ 電話の鍵盤は頂部帯の下から（帯を消さない）・数字の鍵は 72px 以上', () => {
  it('上端は --counter-header-h', () => {
    profile({ phone: '' });
    fireEvent.click(screen.getByTestId('counter-row-phone-edit'));
    const pad = screen.getByTestId('counter-phone-pad');
    expect(pad.className.split(/\s+/)).toContain('top-[var(--counter-header-h,0px)]');
    expect(pad.className.split(/\s+/)).not.toContain('inset-0');
    expect(screen.getByTestId('counter-phone-key-5').style.minHeight).toContain('clamp(72px');
  });
  it('「とばす」の確かめの頁も頂部帯の下から（A 意見 #1301 ②）', () => {
    render(<PhonePad value="" onChange={noop} onClose={noop} onSkip={noop} />);
    fireEvent.click(screen.getByTestId('counter-phone-skip'));
    expect(screen.getByTestId('counter-phone-skip-notice')).toBeTruthy();
    const pad = screen.getByTestId('counter-phone-pad').className.split(/\s+/);
    expect(pad).toContain('top-[var(--counter-header-h,0px)]');
    expect(pad).not.toContain('inset-0');
  });
});

describe('④ 証明書の取り戻し: 白い卡の中で青い輪が 6 から数える', () => {
  it('輪の数が 1 秒ごとに減る', () => {
    vi.useFakeTimers();
    try {
      render(<CounterTakeBackOverlay onClosed={noop} />);
      const ring = () => screen.getByTestId('counter-take-back-overlay').querySelector('.ring');
      expect(ring()?.textContent).toBe('6');
      act(() => { vi.advanceTimersByTime(1000); });
      expect(ring()?.textContent).toBe('5');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('⑤ 署名頁: 案内に地を付けない・道具 3 つは同じ顔', () => {
  it('案内の行は地なし（促す段も）', () => {
    expect(signCss).not.toMatch(/\.counter-sign-line\[data-em="yes"\]\s*\{[^}]*background/);
  });
  it('一画戻す・書き直す・お手本を見る は同じ灰枠・白地', () => {
    render(<SignatureFace consentText="…" busy={false} onSubmit={noop} onBack={noop} />);
    for (const id of ['counter-sign-undo', 'counter-sign-clear', 'counter-sign-show-example']) {
      const c = screen.getByTestId(id).className;
      expect(c, id).toContain('border-slate-300');
      expect(c, id).toContain('bg-white');
      expect(c, id).not.toContain('counter-sign-pad__way');
    }
  });
});

describe('⑥ カメラが使えないときは枠いっぱいの案内カード', () => {
  it('純関数: 不許可・開けないだけ', () => {
    expect(scanShowsCameraErrorCard({ key: 'counterTablet.scan.cameraDenied', tone: 'warn' })).toBe(true);
    expect(scanShowsCameraErrorCard({ key: 'counterTablet.scan.cameraUnavailable', tone: 'warn' })).toBe(true);
    expect(scanShowsCameraErrorCard({ key: 'counterTablet.scan.retry', tone: 'warn' })).toBe(false);
    expect(scanShowsCameraErrorCard(null)).toBe(false);
  });
  it('カードに見出しと説明・「読み取る」は灰色で残る', () => {
    render(<ScanFace phase="IDLE" camera="UNAVAILABLE" testMode={false} onRead={noop} />);
    const card = screen.getByTestId('counter-scan-camera-card');
    expect(card.textContent).toContain(translate('ja-JP', 'counterTablet.scan.cameraUnavailable'));
    expect(card.textContent).toContain(translate('ja-JP', 'counterTablet.scan.cameraTapRetry'));
  });
  /** 第③便（草稿 52HLVbtL・大王 11-10「照这版做」）: 押せば開き直す・それでも使えなければ同じ席で「このままお待ちください」 */
  it('🔴 カードを押すとカメラを開き直し、まだ使えなければ同じ 2 行の席で差し替える（下の行は席を残す）', () => {
    const retry = vi.fn();
    render(<ScanFace phase="IDLE" camera="UNAVAILABLE" testMode={false} onRead={noop} onRetryCamera={retry} />);
    const tapLine = () => within(screen.getByTestId('counter-scan-camera-card')).getByText(translate('ja-JP', 'counterTablet.scan.cameraTapRetry'));
    expect(tapLine().className).not.toContain('invisible');
    fireEvent.click(screen.getByTestId('counter-scan-frame'));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('counter-scan-message').textContent).toBe(translate('ja-JP', 'counterTablet.scan.cameraBlockedAgain'));
    expect(tapLine().className).toContain('invisible');
  });
  it('🔴 頁が印を持つとき（声の p07_again と同じ印）: 押すと頁へ知らせ、頁の印で差し替える', () => {
    const retry = vi.fn();
    const marked = vi.fn();
    const { rerender } = render(<ScanFace phase="IDLE" camera="UNAVAILABLE" testMode={false} onRead={noop} onRetryCamera={retry} cameraRetried={false} onCameraRetried={marked} />);
    fireEvent.click(screen.getByTestId('counter-scan-frame'));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(marked).toHaveBeenCalledTimes(1);
    // 頁がまだ印を立てていなければ差し替えない（面の中で勝手に持たない）
    expect(screen.getByTestId('counter-scan-message').textContent).not.toBe(translate('ja-JP', 'counterTablet.scan.cameraBlockedAgain'));
    rerender(<ScanFace phase="IDLE" camera="UNAVAILABLE" testMode={false} onRead={noop} onRetryCamera={retry} cameraRetried onCameraRetried={marked} />);
    expect(screen.getByTestId('counter-scan-message').textContent).toBe(translate('ja-JP', 'counterTablet.scan.cameraBlockedAgain'));
  });
});

describe('⑦ 断線の面', () => {
  it('オフライン: 「自動でつなぎ直しています」を言う・押せる物は無い', () => {
    render(<CounterOfflineFace retrying />);
    const face = screen.getByTestId('counter-offline-face');
    expect(face.textContent).toContain(translate('ja-JP', 'counter.offline.title'));
    expect(screen.getByTestId('counter-offline-retrying').textContent).toContain(translate('ja-JP', 'counterTablet.offline.retrying'));
    // 第③便: 客から呼ばせない（裁定 71-7）—— 「係員がご案内します」。PC のタブは赤（第②便）
    expect(face.textContent).toContain(translate('ja-JP', 'counterTablet.offline.staff'));
    expect(face.querySelectorAll('button')).toHaveLength(0);
  });
  it('段が読めない受け皿: つなぎ直していないので言わない', () => {
    render(<CounterOfflineFace retrying={false} titleTestId="counter-unknown-step" />);
    expect(screen.queryByTestId('counter-offline-retrying')).toBeNull();
    expect(screen.getByTestId('counter-unknown-step')).toBeTruthy();
  });
  it('「いらっしゃいませ」は足さない（大王 11-03・裁定 94）', () => {
    for (const lang of ['ja-JP', 'zh-CN', 'en-US'] as const) {
      expect(translate(lang, 'counterTablet.offline.retrying')).not.toMatch(/いらっしゃいませ/);
    }
  });
});

describe('⑧⑨ 押した一瞬と入場', () => {
  it('押した一瞬: 0.1 秒・2% 縮む・色が深く', () => {
    const rule = pressCss.match(/\.counter-press:active:not\(:disabled\)\s*\{([^}]+)\}/)?.[1] ?? '';
    expect(rule).toMatch(/scale\(0\.98\)/);
    expect(rule).toMatch(/brightness\(0\.92\)/);
    expect(pressCss.match(/\.counter-press\s*\{([^}]+)\}/)?.[1]).toMatch(/transform 100ms/);
  });
  it('入場は透明度だけ・180ms（位置を動かさない）', () => {
    const kf = pressCss.match(/@keyframes counterFaceIn\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(kf).toContain('opacity');
    expect(kf).not.toMatch(/transform/);
    expect(pressCss).toMatch(/\.counter-face-in\s*\{\s*animation: counterFaceIn 180ms/);
  });
});
