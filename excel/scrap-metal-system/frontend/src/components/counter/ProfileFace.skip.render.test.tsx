// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProfileFace } from './CounterFaces';
import tabletSource from '../../pages/CounterTabletPage.tsx?raw';

/**
 * OCR 平板 v3.2 T2a（草稿 https://claude.ai/artifact/2RPDp2jGm2k5CKLnFps7ij ・大王 10-10 拍板・A 事前審査済み）。
 * 氏名は必ず書く（空なら主釦が「お名前を書く」）／電話・年齢はとばせる／確認頁から読み取り頁へは戻らず、
 * 左下は「私ではありません」と「証明書を読み直す」。
 */
vi.mock('../../i18n/useI18n', () => ({
  useI18n: () => ({ t: (k: string) => k, lang: 'ja-JP', setLang: () => {} }),
}));
vi.mock('../../hooks/useMeasuredBox', () => ({
  useMeasuredBox: () => [() => {}, { width: 880, height: 400 }],
}));
vi.mock('./AddressPicker', () => ({
  AddressPicker: ({ onSkip, onCancel, onPartialEdit }: { onSkip?: () => void; onCancel: () => void; onPartialEdit?: () => void }) => (
    <div data-testid="address-picker">
      {onSkip && <button type="button" data-testid="address-picker-skip" onClick={onSkip}>skip</button>}
      {onPartialEdit && <button type="button" data-testid="address-partial-edit" onClick={onPartialEdit}>partial</button>}
      <button type="button" data-testid="address-picker-cancel" onClick={onCancel}>back</button>
    </div>
  ),
}));
vi.mock('./NameHandwritingEditor', () => ({
  NameHandwritingEditor: () => <div data-testid="counter-name-editor-stub" />,
}));

beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); });
afterEach(cleanup);

type Props = Partial<React.ComponentProps<typeof ProfileFace>>;
function profile(props: Props = {}) {
  const handlers = {
    onConfirm: vi.fn(), onBack: vi.fn(), onNotMe: vi.fn(), onSkipPhone: vi.fn(), onSkipAddress: vi.fn(),
    onChangePhone: vi.fn(), onChangeAge: vi.fn(), onChangeName: vi.fn(),
  };
  render(
    <ProfileFace
      registrationKind="INDIVIDUAL"
      name="架空 太郎"
      address="架空県架空市1-2-3"
      phone="09000000000"
      plate={{ region: '', plateClass: '', kana: '', plateNo: '8888' }}
      fromIdDoc
      onChangeAddress={() => {}}
      {...handlers}
      {...props}
    />
  );
  return handlers;
}

describe('氏名は必ず書く（大王 10-10 → 10-11「姓名先做成硬必填」）', () => {
  it('🔴 空なら小額の便でも主釦は灰色で進めない。氏名の行が赤く、行の「入力」から書く頁が開く', () => {
    const h = profile({ name: '' });
    const ok = screen.getByTestId('counter-profile-ok') as HTMLButtonElement;
    expect(ok.disabled).toBe(true);
    fireEvent.click(ok);
    expect(h.onConfirm).not.toHaveBeenCalled();
    expect(screen.getByTestId('counter-row-name').getAttribute('data-fix')).toBe('yes');
    fireEvent.click(screen.getByTestId('counter-row-name-edit'));
    expect(screen.getByTestId('counter-name-editor-stub')).toBeTruthy();
  });

  it('姓だけなら「下のお名前も」と頼むが止めない。平板で書いた後は頼まない', () => {
    const h = profile({ name: '山田' });
    expect(screen.getByTestId('counter-row-name-hint').textContent).toBe('counterTablet.name.givenMissing');
    fireEvent.click(screen.getByTestId('counter-profile-ok'));
    expect(h.onConfirm).toHaveBeenCalledTimes(1);
    cleanup();
    profile({ name: '山田', nameEdited: true });
    expect(screen.queryByTestId('counter-row-name-hint')).toBeNull();
  });
});

describe('電話はとばせる', () => {
  it('🔴 空でも主釦は押せる。行は橙の「未入力」（赤い必須札は出さない）', () => {
    const h = profile({ phone: '' });
    expect(screen.getByTestId('counter-row-phone').getAttribute('data-missing')).toBe('yes');
    expect(screen.getByTestId('counter-row-phone-value').textContent).toContain('counterTablet.missing');
    expect(screen.queryByTestId('counter-row-phone-required')).toBeNull();
    fireEvent.click(screen.getByTestId('counter-profile-ok'));
    expect(h.onConfirm).toHaveBeenCalledTimes(1);
  });

  it('🔴 鍵盤の「電話がない・とばす」→ 説明の頁 →「このまま進む」で空にして閉じ、とばしたと知らせる', () => {
    const h = profile({ phone: '0901' });
    fireEvent.click(screen.getByTestId('counter-row-phone-edit'));
    fireEvent.click(screen.getByTestId('counter-phone-skip'));
    expect(screen.getByTestId('counter-phone-skip-notice')).toBeTruthy();
    expect(screen.queryByTestId('counter-phone-keys')).toBeNull();
    fireEvent.click(screen.getByTestId('counter-phone-skip-go'));
    expect(h.onChangePhone).toHaveBeenLastCalledWith('');
    expect(h.onSkipPhone).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('counter-phone-pad')).toBeNull();
  });

  it('🔴 会社の電話の鍵盤には「とばす」を出さない（とばせるのは来店者本人の電話だけ）', () => {
    profile({ registrationKind: 'CORPORATE', companySummary: { name: '合成会社' }, companyPhone: '0300000000', onChangeCompanyPhone: () => {} });
    fireEvent.click(screen.getByTestId('counter-company-phone-edit'));
    expect(screen.getByTestId('counter-phone-keys')).toBeTruthy();
    expect(screen.queryByTestId('counter-phone-skip')).toBeNull();
    fireEvent.click(screen.getByTestId('counter-phone-back'));
    fireEvent.click(screen.getByTestId('counter-row-phone-edit'));
    expect(screen.getByTestId('counter-phone-skip')).toBeTruthy();
  });

  it('「入力にもどる」は鍵盤へ戻るだけ（番号も消さず、とばしたことにしない）', () => {
    const h = profile({ phone: '0901' });
    fireEvent.click(screen.getByTestId('counter-row-phone-edit'));
    fireEvent.click(screen.getByTestId('counter-phone-skip'));
    fireEvent.click(screen.getByTestId('counter-phone-skip-back'));
    expect(screen.getByTestId('counter-phone-keys')).toBeTruthy();
    expect(h.onSkipPhone).not.toHaveBeenCalled();
    expect(h.onChangePhone).not.toHaveBeenCalled();
  });
});

describe('年齢（証明書なしの便）は大きな数字鍵でとばせる', () => {
  it('🔴 空でも進める。入れるなら 1〜120 だけ決定できる', () => {
    const h = profile({ fromIdDoc: false, declaration: true, age: '' });
    expect(screen.getByTestId('counter-row-age').getAttribute('data-missing')).toBe('yes');
    fireEvent.click(screen.getByTestId('counter-row-age-edit'));
    expect(screen.queryByTestId('counter-edit-input')).toBeNull();
    for (const k of ['1', '2', '1']) fireEvent.click(screen.getByTestId(`counter-age-key-${k}`));
    expect(screen.getByTestId('counter-age-value').textContent).toBe('121');
    expect((screen.getByTestId('counter-edit-save') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId('counter-age-range').textContent).toBe('counterTablet.age.range');
    fireEvent.click(screen.getByTestId('counter-age-key-back'));
    fireEvent.click(screen.getByTestId('counter-edit-save'));
    expect(h.onChangeAge).toHaveBeenLastCalledWith('12');
  });

  it('🔴 速い連打（描画の合間が無い）でも桁を落とさない（実ブラウザで 1・2・1 が「1」になった）', () => {
    profile({ fromIdDoc: false, declaration: true, age: '' });
    fireEvent.click(screen.getByTestId('counter-row-age-edit'));
    const key = (k: string) => screen.getByTestId(`counter-age-key-${k}`);
    act(() => { key('4').click(); key('8').click(); });
    expect(screen.getByTestId('counter-age-value').textContent).toBe('48');
  });
});

describe('確認頁の左下: 読み取り頁へ戻らない（草稿 v3.2 痛点 #1）', () => {
  it('🔴 「私ではありません」→ 確認の頁 →「はい」で初めて知らせる。「もどる（私です）」は何もしない', () => {
    const h = profile();
    fireEvent.click(screen.getByTestId('counter-profile-not-me'));
    expect(screen.getByTestId('counter-not-me-name').textContent).toBe('架空 太郎');
    fireEvent.click(screen.getByTestId('counter-not-me-back'));
    expect(h.onNotMe).not.toHaveBeenCalled();
    expect(screen.getByTestId('counter-profile-list')).toBeTruthy();
    fireEvent.click(screen.getByTestId('counter-profile-not-me'));
    fireEvent.click(screen.getByTestId('counter-not-me-confirm'));
    expect(h.onNotMe).toHaveBeenCalledTimes(1);
  });

  it('氏名が空なら「私ではありません」は出さない（否定する名前が無い）', () => {
    profile({ name: '' });
    expect(screen.queryByTestId('counter-profile-not-me')).toBeNull();
  });

  it('🔴 「証明書を読み直す」は常駐（証明書を読んでいない便でも・大王 10-12「连个回扫描的按钮都没有」）。押すと 1 行の確認を挟む', () => {
    const h = profile();
    expect(screen.queryByTestId('counter-profile-back')).toBeNull();
    fireEvent.click(screen.getByTestId('counter-profile-rescan'));
    expect(screen.getByTestId('counter-rescan-ask')).toBeTruthy();
    expect(h.onBack).not.toHaveBeenCalled();
    // 「もどる」は確認頁へ戻るだけ
    fireEvent.click(screen.getByTestId('counter-rescan-no'));
    expect(screen.queryByTestId('counter-rescan-ask')).toBeNull();
    expect(h.onBack).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('counter-profile-rescan'));
    fireEvent.click(screen.getByTestId('counter-rescan-yes'));
    expect(h.onBack).toHaveBeenCalledTimes(1);
    cleanup();
    // 証件を読んでいない便（申告の頁）でも出す
    profile({ fromIdDoc: false, declaration: true, age: '40' });
    expect(screen.getByTestId('counter-profile-rescan')).toBeTruthy();
    cleanup();
    // 事故の画面: 証件を読まず、氏名も住所も空（「私ではありません」も出ない）でも出口はある
    profile({ fromIdDoc: false, declaration: true, name: '', address: '' });
    expect(screen.getByTestId('counter-profile-rescan')).toBeTruthy();
    cleanup();
    // 読み直す先が無い便（親が onBack を渡さない＝ PC が「証件なし」の道を選んだ）は出さない
    profile({ onBack: null });
    expect(screen.queryByTestId('counter-profile-rescan')).toBeNull();
  });
});

describe('v3.2 T2b: 住所はとばせるが、とばす前に一度強く頼む（大王 10-10）', () => {
  it('🔴 空の住所は橙の「未入力・ご記入をお願いします」。主釦は押せるが、押すとまず頼む頁（進む処理はまだ呼ばない）', () => {
    const h = profile({ address: '' });
    expect(screen.getByTestId('counter-row-address').getAttribute('data-missing')).toBe('yes');
    expect(screen.getByTestId('counter-row-address-missing-hint').textContent).toBe('counterTablet.address.missingHint');
    fireEvent.click(screen.getByTestId('counter-profile-ok'));
    expect(screen.getByTestId('counter-address-remind')).toBeTruthy();
    expect(h.onConfirm).not.toHaveBeenCalled();
  });

  it('🔴 頼む頁の「次回にする」は、とばした印を付けてそのまま署名へ（確認頁へ戻さない）', () => {
    const h = profile({ address: '' });
    fireEvent.click(screen.getByTestId('counter-profile-ok'));
    fireEvent.click(screen.getByTestId('counter-address-remind-later'));
    expect(h.onSkipAddress).toHaveBeenCalledTimes(1);
    expect(h.onConfirm).toHaveBeenCalledTimes(1);
  });

  it('頼む頁の「いま入力する」は住所の選択器を開く（とばしたことにしない）', () => {
    const h = profile({ address: '' });
    fireEvent.click(screen.getByTestId('counter-profile-ok'));
    fireEvent.click(screen.getByTestId('counter-address-remind-now'));
    expect(screen.getByTestId('address-picker')).toBeTruthy();
    expect(h.onSkipAddress).not.toHaveBeenCalled();
    expect(h.onConfirm).not.toHaveBeenCalled();
  });

  it('一度とばした受付では頼み直さない（1 受付 1 回）。行は「次回ご記入」', () => {
    const h = profile({ address: '', addressSkipped: true });
    expect(screen.getByTestId('counter-row-address-missing-hint').textContent).toBe('counterTablet.address.skippedHint');
    fireEvent.click(screen.getByTestId('counter-profile-ok'));
    expect(screen.queryByTestId('counter-address-remind')).toBeNull();
    expect(h.onConfirm).toHaveBeenCalledTimes(1);
  });

  it('🔴 空の住所を開くと直接選ぶ（空の入力欄＋系統鍵盤を出さない）。選択器の「とばす」→ 頼む頁 →「次回にする」で確認頁へ戻る', () => {
    const h = profile({ address: '' });
    fireEvent.click(screen.getByTestId('counter-row-address-edit'));
    expect(screen.getByTestId('address-picker')).toBeTruthy();
    expect(screen.queryByTestId('counter-address-edit-input')).toBeNull();
    expect(screen.getByTestId('counter-profile-editor').textContent).not.toContain('counterTablet.address.editHint');
    fireEvent.click(screen.getByTestId('address-picker-skip'));
    expect(screen.getByTestId('counter-address-remind')).toBeTruthy();
    fireEvent.click(screen.getByTestId('counter-address-remind-later'));
    expect(h.onSkipAddress).toHaveBeenCalledTimes(1);
    expect(h.onConfirm).not.toHaveBeenCalled();
    expect(screen.getByTestId('counter-profile-list')).toBeTruthy();
  });

  it('空の住所で選択器を戻ると確認頁へ（空の入力欄へは落とさない）', () => {
    profile({ address: '' });
    fireEvent.click(screen.getByTestId('counter-row-address-edit'));
    fireEvent.click(screen.getByTestId('address-picker-cancel'));
    expect(screen.getByTestId('counter-profile-list')).toBeTruthy();
  });

  it('陽性対照: 住所が入っていれば頼まず進み、修正のカードから今の住所の部分訂正（09-30）も選べる', () => {
    const h = profile();
    fireEvent.click(screen.getByTestId('counter-profile-ok'));
    expect(screen.queryByTestId('counter-address-remind')).toBeNull();
    expect(h.onConfirm).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('counter-row-address-edit'));
    expect(screen.queryByTestId('address-picker-skip')).toBeNull();
    fireEvent.click(screen.getByTestId('address-partial-edit'));
    expect(screen.getByTestId('counter-address-edit-input')).toBeTruthy();
  });
});

describe('v3.2 T2b②: 次の来店（草稿「确认页·下次来」）', () => {
  it('🔴 前回とばし今もどこにも無い客: 行は濃い橙に「！」と「まだ登録されていません」、頼む頁も同じ言葉で頼む', () => {
    const h = profile({ address: '', addressNotice: 'FIRM' });
    const row = screen.getByTestId('counter-row-address');
    expect(row.getAttribute('data-firm')).toBe('yes');
    expect(screen.getByTestId('counter-row-address-firm-mark')).toBeTruthy();
    expect(screen.getByTestId('counter-row-address-missing-hint').textContent).toBe('counterTablet.address.notRegistered');
    fireEvent.click(screen.getByTestId('counter-profile-ok'));
    expect(screen.getByTestId('counter-address-remind-main').textContent).toBe('counterTablet.address.notRegisteredMain');
    fireEvent.click(screen.getByTestId('counter-address-remind-later'));
    expect(h.onConfirm).toHaveBeenCalledTimes(1);
  });

  it('🔴 主档に住所がある客: 住所は出さず「お店に登録があります」、頼まずに進む（橙にしない）', () => {
    const h = profile({ address: '', addressNotice: 'ON_FILE' });
    expect(screen.getByTestId('counter-row-address').getAttribute('data-missing')).toBe('no');
    expect(screen.getByTestId('counter-row-address-value').textContent).toBe('counterTablet.address.onFile');
    fireEvent.click(screen.getByTestId('counter-profile-ok'));
    expect(screen.queryByTestId('counter-address-remind')).toBeNull();
    expect(h.onConfirm).toHaveBeenCalledTimes(1);
  });

  it('客が住所を書けば、どちらの知らせも消えて書いた住所だけが出る', () => {
    profile({ address: '合成県二丁目', addressNotice: 'FIRM' });
    expect(screen.getByTestId('counter-row-address').getAttribute('data-firm')).toBe('no');
    expect(screen.getByTestId('counter-row-address-value').textContent).toBe('合成県二丁目');
  });
});

describe('接線（CounterTabletPage）', () => {
  it('とばした時刻・「私ではありません」・平板で書いた印を頁へつなぐ', () => {
    const at = tabletSource.indexOf('<ProfileFace');
    const block = tabletSource.slice(at, tabletSource.indexOf('/>', at));
    expect(block).toContain('onSkipPhone=');
    expect(block).toContain('onNotMe={handleNotMe}');
    expect(block).toContain('nameEdited={editedName != null}');
    expect(block).toContain('onSkipAddress=');
    expect(block).toContain('addressSkipped=');
    expect(block).toContain('addressNotice={counterAddressNotice(returningPlate)}');
    expect(tabletSource).toMatch(/skipped:\s*strictProfile/);
    // 🔴 大王 10-11: 本人確認が要る便の門（証件の氏名・PC の放行・「証明書のお名前にする」）も頁から渡す
    expect(block).toContain('strict={strictProfile}');
    expect(block).toContain('idName={cleanCounterIdName(idDoc?.name) || null}');
    expect(block).toContain('released={');
    expect(block).toContain('onUseIdName=');
  });
});

describe('🔴 本人確認が要る便（大王 10-11「如果不修改是不允许让它签名的」）', () => {
  it('「根本」（姓だけ）・電話なし: 2 行が赤く、主釦は灰色で「赤い枠 2 か所」、とばす口は無い', () => {
    const h = profile({ strict: true, name: '根本', idName: '根本 太郎', phone: '', onUseIdName: vi.fn() });
    expect(screen.getByTestId('counter-row-name').getAttribute('data-fix')).toBe('yes');
    expect(screen.getByTestId('counter-row-phone').getAttribute('data-fix')).toBe('yes');
    expect(screen.getByTestId('counter-row-address').getAttribute('data-fix')).toBe('no');
    expect(screen.getByTestId('counter-row-name-fix-note').textContent).toBe('counterTablet.name.idIs');
    const ok = screen.getByTestId('counter-profile-ok') as HTMLButtonElement;
    expect(ok.disabled).toBe(true);
    expect(ok.textContent).toBe('counterTablet.confirm.yes');
    fireEvent.click(ok);
    expect(h.onConfirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('counter-row-phone-edit'));
    expect(screen.queryByTestId('counter-phone-skip')).toBeNull();
  });
  it('「証明書のお名前にする」は一押しで呼ぶ（書く頁は開かない）', () => {
    const use = vi.fn();
    profile({ strict: true, name: '根本', idName: '根本 太郎', onUseIdName: use });
    fireEvent.click(screen.getByTestId('counter-name-use-id'));
    expect(use).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('counter-name-editor-stub')).toBeNull();
  });
  it('PC の放行: 空の電話は「なし（係員が確認しました）」で通る', () => {
    const h = profile({ strict: true, phone: '', released: { phone: true } });
    expect(screen.getByTestId('counter-row-phone-value').textContent).toBe('counterTablet.contact.released');
    expect(screen.getByTestId('counter-row-phone').getAttribute('data-fix')).toBe('no');
    fireEvent.click(screen.getByTestId('counter-profile-ok'));
    expect(h.onConfirm).toHaveBeenCalledTimes(1);
  });
  it('主档に住所がある老客は住所の空で止めない', () => {
    const h = profile({ strict: true, address: '', addressNotice: 'ON_FILE' });
    fireEvent.click(screen.getByTestId('counter-profile-ok'));
    expect(h.onConfirm).toHaveBeenCalledTimes(1);
  });
  it('住所の選択器にも「とばす」は出ない', () => {
    profile({ strict: true, address: '' });
    fireEvent.click(screen.getByTestId('counter-row-address-edit'));
    expect(screen.queryByTestId('address-picker-skip')).toBeNull();
  });
});
