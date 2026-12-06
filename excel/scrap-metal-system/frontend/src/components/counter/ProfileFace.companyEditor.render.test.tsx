// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProfileFace } from './CounterFaces';

/** 法人の会社頁で「修正する」を押した枠の見出し・例（T の走査 2026-09-26）。判断は utils/counterEditorLabels.ts */
vi.mock('../../i18n/useI18n', () => ({
  useI18n: () => ({ t: (k: string) => k, lang: 'ja-JP', setLang: () => {} }),
}));
vi.mock('../../hooks/useMeasuredBox', () => ({
  useMeasuredBox: () => [() => {}, { width: 880, height: 400 }],
}));
beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); });
afterEach(cleanup);

function face(mode: 'INDIVIDUAL' | 'COMPANY') {
  return render(
    <ProfileFace
      registrationKind={mode === 'COMPANY' ? 'CORPORATE' : 'INDIVIDUAL'} name="架空 太郎" address="架空県架空市1-2-3" phone="09000000000"
      plate={{ region: '', plateClass: '', kana: '', plateNo: '8888' }} fromIdDoc={false}
      onChangeName={() => {}} onChangeAddress={() => {}} onChangePhone={() => {}}
      onConfirm={() => {}} onBack={() => {}}
    />
  );
}

describe('法人来店者も本人資料を編集する', () => {
  it('法人でも姓名は本人の見出しと読み取り名を使う', () => {
    face('COMPANY');
    fireEvent.click(screen.getByTestId('counter-row-name-edit'));
    expect(screen.getByTestId('handwriting-original').textContent).toContain('架空 太郎');
    expect(within(screen.getByTestId('counter-profile-editor')).getByText('counterTablet.handwriting.name')).toBeTruthy();
    expect(screen.getByTestId('handwriting-keyboard-input')).toHaveProperty('value', '架空 太郎');
    expect(within(screen.getByTestId('counter-profile-editor')).queryByText('counterTablet.company.name.label')).toBeNull();
  });

  it('陽性対照: 個人は「お名前」', () => {
    face('INDIVIDUAL');
    fireEvent.click(screen.getByTestId('counter-row-name-edit'));
    expect(screen.getByTestId('handwriting-original').textContent).toContain('架空 太郎');
    expect(within(screen.getByTestId('counter-profile-editor')).getByText('counterTablet.handwriting.name')).toBeTruthy();
  });
});
