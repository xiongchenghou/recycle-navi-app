// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { FaceBack, ProfileFace, ScanFace, SignatureFace, WaitForOperatorFace } from './CounterFaces';
import DrinkPerkFace from './DrinkPerkFace';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { counterFixActionTone, counterScanKinds } from '../../utils/counterFlow';
import { translate } from '../../i18n';

/**
 * OCR 平板 UI 精修 v1（草稿 7oSU7kRc6imEYhoC3V6HsR・大王 11-03「照这版做」）。
 * 見た目の変更のうち、戻ると意味が変わる物（電話だけ青・証件の札・店員待ちの丸・戻るの矢印・署名の道具の行）を固定する。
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

describe('⑤ 電話だけが欠けた頁は「電話番号を入力」が青の主釦', () => {
  it('純関数: 電話だけ → primary／他の欄と一緒・電話以外 → alert', () => {
    expect(counterFixActionTone('phone', new Set(['phone']))).toBe('primary');
    expect(counterFixActionTone('phone', new Set(['phone', 'name']))).toBe('alert');
    expect(counterFixActionTone('address', new Set(['address']))).toBe('alert');
  });

  function profile(props: Partial<React.ComponentProps<typeof ProfileFace>>) {
    render(
      <ProfileFace
        registrationKind="INDIVIDUAL" name="架空 太郎" address="架空県架空市1-2-3" phone=""
        plate={{ region: '', plateClass: '', kana: '', plateNo: '8888' }} fromIdDoc strict
        onChangeAddress={noop} onConfirm={noop} onBack={noop} onNotMe={noop} onSkipPhone={noop}
        onSkipAddress={noop} onChangePhone={noop} onChangeAge={noop} onChangeName={noop}
        {...props}
      />,
    );
  }

  it('電話だけ: 青（赤い明滅なし）・行の赤枠は残る', () => {
    profile({});
    const row = screen.getByTestId('counter-row-phone');
    expect(row.getAttribute('data-fix')).toBe('yes');
    expect(row.getAttribute('data-fix-tone')).toBe('primary');
    const edit = screen.getByTestId('counter-row-phone-edit');
    expect(edit.className).toContain('bg-[#0071e3]');
    expect(edit.className).not.toContain('counter-fix-halo');
  });

  it('氏名も直す頁: 電話も従来どおり赤', () => {
    profile({ name: '根本', idName: '根本 太郎', onUseIdName: noop });
    expect(screen.getByTestId('counter-row-phone').getAttribute('data-fix-tone')).toBe('alert');
    expect(screen.getByTestId('counter-row-phone-edit').className).toContain('counter-fix-halo');
  });
});

describe('④ 使える証明書は 1 つずつの札', () => {
  it('3 語とも区切りで割れる', () => {
    for (const lang of ['ja-JP', 'zh-CN', 'en-US'] as const) {
      expect(counterScanKinds(translate(lang, 'counterTablet.scan.accepted'))).toHaveLength(4);
    }
    expect(counterScanKinds('パスポート')).toEqual(['パスポート']);
  });
  it('読み取り頁に札が 4 枚', () => {
    render(<ScanFace phase="IDLE" camera="READY" testMode onRead={noop} />);
    expect(within(screen.getByTestId('counter-scan-kinds')).getAllByText(/./)).toHaveLength(4);
  });
});

describe('⑦ 店員待ちは真ん中で息をする丸 1 つ', () => {
  it('丸が在り、押せる物は無い', () => {
    render(<WaitForOperatorFace />);
    expect(screen.getByTestId('counter-wait-breath').className).toContain('counter-wait-breath');
    expect(within(screen.getByTestId('counter-wait-operator')).queryAllByRole('button')).toHaveLength(0);
  });
});

describe('② 戻るは白地・濃い字・頭に「←」', () => {
  it('矢印と配色', () => {
    render(<FaceBack onClick={noop} testId="x-back">もどる</FaceBack>);
    const b = screen.getByTestId('x-back');
    expect(b.textContent).toBe('← もどる');
    expect(b.className).toContain('bg-white');
    expect(b.className).toContain('text-slate-800');
  });
});

describe('⑥ 署名の道具（一画戻す・書き直す・お手本）は同意文の行', () => {
  it('道具の組は署名枠の外', () => {
    render(<SignatureFace consentText="…" busy={false} onSubmit={noop} onBack={noop} />);
    const tools = screen.getByTestId('counter-sign-tools');
    expect(screen.getByTestId('counter-sign-pad').contains(tools)).toBe(false);
    expect(within(tools).getByTestId('counter-sign-undo')).toBeTruthy();
    expect(within(tools).getByTestId('counter-sign-clear')).toBeTruthy();
  });
});

describe('⑧ 飲み物の頁', () => {
  it('「お飲み物をどうぞ」は 48px・進度条は唯一の青', () => {
    render(<DrinkPerkFace durationMs={15000} />);
    expect(screen.getByText(translate('ja-JP', 'counter.drinkPerk.title')).className).toContain('text-5xl');
    expect(screen.getByTestId('counter-drink-perk-progress').className).toContain('bg-[#0071e3]');
    expect(screen.getByTestId('counter-drink-perk').className).toContain('h-full');
  });
});
