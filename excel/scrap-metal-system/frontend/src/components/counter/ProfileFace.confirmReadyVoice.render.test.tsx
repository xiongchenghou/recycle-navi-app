// @vitest-environment jsdom
// 「この内容で進む」が押せない間（法人で PC が会社を未設定）は確認頁の声を黙らせる ——
// その門 registrationCanConfirm が ProfileFace から counterProfileCue へ実際に届いているかを描画で確かめる。
// 純関数の試験（counterPageCue.firstPage.test.ts）だけでは、配線を true 固定にされても緑のまま（A 2026-10-18 の変異）。
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const cues = vi.hoisted(() => [] as (string | null)[]);
vi.mock('../../hooks/useCounterPageVoice', () => ({
  useCounterPageVoice: (cue: string | null) => { cues.push(cue); },
}));
vi.mock('../../i18n/useI18n', () => ({ useI18n: () => ({ t: (k: string) => k, locale: 'ja-JP' }) }));

import { ProfileFace } from './CounterFaces';

afterEach(cleanup);
beforeEach(() => { cues.length = 0; });

const base = { name: '合成 太郎', address: '本人住所', phone: '09011112222',
  plate: { region: '', plateClass: '', kana: '', plateNo: '1234' }, fromIdDoc: true,
  onChangeName: vi.fn(), onChangeAddress: vi.fn(), onChangePhone: vi.fn(),
  onChangePlate: vi.fn(), onConfirm: vi.fn(), onBack: null };
const company = { name: '合成会社', address: '会社の住所', phone: '000-0000-9999' };

it('会社待ち（押せない）間は確認頁の声を出さない', () => {
  render(<ProfileFace {...base} registrationKind="CORPORATE" companySummary={company} companyPending registrationCanConfirm={false}/>);
  expect(cues.length).toBeGreaterThan(0);
  expect(cues.every((c) => c === null)).toBe(true);
});

it('押せるようになれば確認頁の声が出る（陽性対照）', () => {
  render(<ProfileFace {...base} registrationKind="CORPORATE" companySummary={company} registrationCanConfirm/>);
  expect(cues.some((c) => c !== null)).toBe(true);
});
