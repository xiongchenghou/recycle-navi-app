// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { ContactFace } from './CounterFaces';

afterEach(cleanup);

describe('法人の担当者の電話', () => {
  it('会社番号と混ぜず、証明書で特定した運転手の番号を確認行に出す', () => {
    render(<ContactFace name="甲 太郎" furigana="" birthDate="" phone="090-1111-2222"
      onChangeName={() => {}} onChangeFurigana={() => {}} onChangeBirthDate={() => {}}
      onChangePhone={() => {}} onConfirm={() => {}} onBack={null} />);
    expect(screen.getByTestId('counter-row-contactPhone').textContent).toContain('090-1111-2222');
  });
});
