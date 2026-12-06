// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProfileFace, SignatureFace } from './CounterFaces';
import type { CounterResignNotice } from '../../utils/counterResign';
vi.mock('../../i18n/useI18n', () => ({ useI18n: () => ({ t: (key: string, params?: Record<string, string>) => params ? `${key}:${JSON.stringify(params)}` : key, locale: 'ja-JP', setLocale: () => {} }) }));
vi.mock('../../hooks/useMeasuredBox', () => ({ useMeasuredBox: () => [() => {}, { width: 984, height: 600 }] }));
afterEach(cleanup);

/** D 草稿 2026-10-15「署名後の修正」②③（大王承認）。実物の ProfileFace を描いて確かめる */
const base = { name: '合成 太郎', address: '合成市', phone: '09000000000',
  plate: { region: '相模', plateClass: '300', kana: 'さ', plateNo: '1234' }, fromIdDoc: true,
  onChangeName: vi.fn(), onChangeAddress: vi.fn(), onChangePhone: vi.fn(), onBack: vi.fn(), onNotMe: vi.fn(),
  registrationKind: 'INDIVIDUAL' as const, onPickRegistrationKind: vi.fn() };
const disabled = (id: string) => (screen.getByTestId(id) as HTMLButtonElement).disabled;

describe('確認頁の帯', () => {
  it('帯を渡さなければ今までどおり（帯なし・行の地も変えない）', () => {
    render(<ProfileFace {...base} onConfirm={vi.fn()} />);
    expect(screen.queryByTestId(/^counter-resign-/)).toBeNull();
    expect(screen.getByTestId('counter-row-phone').getAttribute('data-changed')).toBeNull();
  });
  it('②-a 署名済みで戻った: 黄の帯。修正は押せる', () => {
    render(<ProfileFace {...base} onConfirm={vi.fn()} resignNotice={{ kind: 'signed' }} />);
    expect(screen.getByTestId('counter-resign-signed').textContent).toContain('counterTablet.resign.signedTitle');
    expect(disabled('counter-row-phone-edit')).toBe(false);
  });
  it('②-b 直した: 橙の帯に欄の名前、直した行だけ淡い黄の地', () => {
    render(<ProfileFace {...base} onConfirm={vi.fn()} resignNotice={{ kind: 'edited', fields: ['name', 'phone'] }} />);
    const bar = screen.getByTestId('counter-resign-edited');
    expect(bar.textContent).toContain('counterTablet.resign.editedTitle');
    expect(bar.textContent).toContain('counterTablet.name.label');
    expect(bar.textContent).toContain('counterTablet.phone.label');
    expect(screen.getByTestId('counter-row-phone').getAttribute('data-changed')).toBe('yes');
    expect(screen.getByTestId('counter-row-name').getAttribute('data-changed')).toBe('yes');
    expect(screen.getByTestId('counter-row-address').getAttribute('data-changed')).toBeNull();
  });
  it('③ 印刷済み: 修正・登録形式・「私ではありません」・読み直しは灰色（隠さない）、「この内容で進む」は押せる', () => {
    const onConfirm = vi.fn();
    render(<ProfileFace {...base} phone="" strict onConfirm={onConfirm} resignNotice={{ kind: 'printed' }} />);
    expect(screen.getByTestId('counter-resign-printed').textContent).toContain('counterTablet.resign.printedTitle');
    for (const id of ['counter-row-name-edit', 'counter-row-address-edit', 'counter-row-phone-edit',
      'counter-kind-INDIVIDUAL', 'counter-kind-CORPORATE', 'counter-profile-not-me', 'counter-profile-rescan'])
      expect([id, disabled(id)]).toEqual([id, true]);
    // 必須の欄が空（strict）でも門を通さない —— 中身はもう変えられないので、明細へ戻るだけ
    expect(disabled('counter-profile-ok')).toBe(false);
    fireEvent.click(screen.getByTestId('counter-profile-ok'));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('counter-row-phone'));
    expect(screen.queryByTestId('counter-phone-pad')).toBeNull();
  });
});

describe('D 視覚複核 #855（1024×768 実測・2026-10-15）', () => {
  it('帯が出ているときは読み取れた名前の行を出さない（2 本重ねると住所が切れる）。帯なしでは出る。黄帯（2026-10-16 廃止）はどちらでも出ない', () => {
    // 帯なしの個人は見出しそのものが名前（3-9・草稿画面①）—— 読み取りの行は二度言いになるので出さない
    render(<ProfileFace {...base} onConfirm={vi.fn()} readName="試験 太郎" />);
    expect(screen.getByTestId('counter-profile-title').textContent).toBe('counterTablet.profile.nameTitle:{"name":"合成 太郎"}');
    expect(screen.queryByTestId('counter-read-as')).toBeNull();
    expect(screen.queryByTestId('counter-take-back')).toBeNull();
    const notices: CounterResignNotice[] = [{ kind: 'signed' }, { kind: 'edited', fields: ['phone'] }, { kind: 'printed' }];
    for (const notice of notices) {
      cleanup();
      render(<ProfileFace {...base} onConfirm={vi.fn()} resignNotice={notice} readName="試験 太郎" />);
      expect([notice.kind, screen.queryByTestId('counter-read-as'), screen.queryByTestId('counter-take-back')]).toEqual([notice.kind, null, null]);
      // 帯が出ている便は見出しを今までの「ご確認ください」へ戻す（3-9）
      expect([notice.kind, screen.getByTestId('counter-profile-title').textContent]).toEqual([notice.kind, 'counterTablet.profile.title']);
    }
  });
  it('印刷済みで押せない釦は見た目も灰色（disabled だけでは色が変わらず、客は押して無反応になる）', () => {
    // 精修 v2 ⑧（11-03）: 地は白のまま・字を neutral-400 の灰に（白地に 300 では読めない）
    render(<ProfileFace {...base} onConfirm={vi.fn()} resignNotice={{ kind: 'printed' }} />);
    for (const id of ['counter-row-name-edit', 'counter-row-address-edit', 'counter-row-phone-edit', 'counter-row-plate-not-mine',
      'counter-kind-CORPORATE', 'counter-kind-SOLE_PROPRIETOR', 'counter-profile-not-me', 'counter-profile-rescan'])
      expect([id, screen.getByTestId(id).className]).toEqual([id, expect.stringContaining('disabled:text-neutral-400')]);
    // 選んでいた登録形式（base は個人）は淡い青で残し、どれを選んでいたか判るようにする
    expect(screen.getByTestId('counter-kind-INDIVIDUAL').className).toContain('disabled:text-blue-300');
    expect(screen.getByTestId('counter-kind-INDIVIDUAL').className).not.toContain('disabled:text-neutral-400');
  });
  it('直した行は琥珀の地＋左の黄線（淡い黄では平板で見えない）', () => {
    render(<ProfileFace {...base} onConfirm={vi.fn()} resignNotice={{ kind: 'edited', fields: ['phone'] }} />);
    expect(screen.getByTestId('counter-row-phone').className).toContain('shadow-[inset_4px_0_0_#f59e0b]');
    expect(screen.getByTestId('counter-row-address').className).not.toContain('shadow-[inset_4px_0_0_#f59e0b]');
  });
});

describe('署名の頁の帯（②-c）', () => {
  const sign = { consentText: '同意', busy: false, onSubmit: vi.fn(), onBack: vi.fn() };
  it('署名し直しのときだけ、署名欄の外に橙の帯', () => {
    render(<SignatureFace {...sign} resignBanner />);
    const bar = screen.getByTestId('counter-resign-sign');
    expect(bar.textContent).toContain('counterTablet.resign.signTitle');
    expect(bar.contains(screen.getByTestId('counter-sign-pad'))).toBe(false);
    cleanup();
    render(<SignatureFace {...sign} />);
    expect(screen.queryByTestId('counter-resign-sign')).toBeNull();
  });
});
