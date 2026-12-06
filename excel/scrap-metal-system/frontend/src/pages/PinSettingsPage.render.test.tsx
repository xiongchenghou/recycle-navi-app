// @vitest-environment jsdom
//
// 自分の PIN を変える画面。⚠️ V51 で免除時間の入力欄は<b>廃止</b>した
// （免除方式そのものが大王の本意ではなかった）。ここで守るのは
// 「本人確認の二択が送信側で壊れないこと」(Ruling J) と
// 「この画面に免除時間が復活していないこと」。

import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../api/auth', () => ({
  authApi: {
    setPin: vi.fn(),
    branding: () => Promise.resolve({ data: {} }),
    marketBoard: () => Promise.resolve({ data: [] }),
  },
}));

import PinSettingsPage from './PinSettingsPage';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';

// vitest の jsdom 環境では localStorage が生えていないことがある
// （PinGate.render.test.tsx / SetPinPage.render.test.tsx と同じ理由・同じ最小実装）。
beforeAll(() => {
  if (typeof globalThis.localStorage === 'undefined' || globalThis.localStorage === null) {
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, String(v)),
        removeItem: (k: string) => void store.delete(k),
        clear: () => store.clear(),
        key: (i: number) => [...store.keys()][i] ?? null,
        get length() { return store.size; },
      },
    });
  }
});

beforeEach(() => {
  localStorage.clear();
  useAuthStore.setState({
    operatorId: 7, operatorName: 'テスト太郎', role: 'OPERATOR',
    hasPin: true, token: 'tok', isAuthenticated: true, mustChangePassword: false,
  });
  useLayoutStore.setState({ locale: 'ja-JP' });
});

afterEach(() => cleanup());

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/settings/pin']}>
      <PinSettingsPage />
    </MemoryRouter>
  );
}

describe('PinSettingsPage — 免除時間の欄は存在しない（V51で廃止）', () => {
  it('現在の PIN と新しい PIN は画面上で伏せ字になる', () => {
    renderPage();
    expect((screen.getByLabelText('現在の PIN') as HTMLInputElement).type).toBe('password');
    expect((screen.getByLabelText(/新しい PIN/) as HTMLInputElement).type).toBe('password');
  });

  it('🔴 「次に聞かれるまでの時間」の入力欄が復活していない', () => {
    renderPage();
    expect(screen.queryByLabelText(/次に聞かれるまでの時間/)).toBeNull();
  });

  it('PIN の変更に必要な欄はそろっている（消しすぎていない対照）', () => {
    renderPage();
    expect(screen.getByLabelText(/新しい PIN/)).toBeTruthy();
    expect(screen.getByLabelText(/現在の PIN/)).toBeTruthy();
    expect(screen.getByLabelText(/ログインパスワード/)).toBeTruthy();
  });

  it('英字を含む貼付は数字を先に抜き出して4桁へ収める', () => {
    renderPage();
    const nextPin = screen.getByLabelText(/新しい PIN/) as HTMLInputElement;

    fireEvent.change(nextPin, { target: { value: '12a34' } });

    expect(nextPin.value).toBe('1234');
  });
});

// 最終ホールブランチレビュー Ruling J（残留エッジケース）:
// 「現在の PIN」と「ログインパスワード」は別々のテキスト入力で、どちらを埋めても
// 他方が消える機構が無かった。両方を非空で送信すると、PIN 側が誤ってロック中の場合に
// 429 が先に返り、本来通るはずのパスワード復旧が一時的に弾かれる — I1 が保証したはずの
// 「パスワード復旧は PIN ロック中でも通る」を、送信側が壊せてしまっていた。
// 修正: 一方に値が入ったら、他方を自動でクリアする（＝送信時は常にどちらか一方だけが非空）。
describe('PinSettingsPage — 現PINとパスワードは同時に非空にならない（最終レビュー Ruling J）', () => {
  it('現在の PIN を入力すると、既に入っていたログインパスワードが消える', () => {
    renderPage();
    fireEvent.change(screen.getByLabelText('ログインパスワード'), { target: { value: 'pw12345' } });
    fireEvent.change(screen.getByLabelText('現在の PIN'), { target: { value: '9' } });

    const pwInput = screen.getByLabelText('ログインパスワード') as HTMLInputElement;
    expect(pwInput.value).toBe('');
  });

  it('ログインパスワードを入力すると、既に入っていた現在の PIN が消える', () => {
    renderPage();
    fireEvent.change(screen.getByLabelText('現在の PIN'), { target: { value: '1234' } });
    fireEvent.change(screen.getByLabelText('ログインパスワード'), { target: { value: 'p' } });

    const pinInput = screen.getByLabelText('現在の PIN') as HTMLInputElement;
    expect(pinInput.value).toBe('');
  });

  it('相手が空のままなら、自分の入力はそのまま残る（誤クリア防止）', () => {
    renderPage();
    fireEvent.change(screen.getByLabelText('現在の PIN'), { target: { value: '12' } });
    fireEvent.change(screen.getByLabelText('現在の PIN'), { target: { value: '123' } });

    const pinInput = screen.getByLabelText('現在の PIN') as HTMLInputElement;
    const pwInput = screen.getByLabelText('ログインパスワード') as HTMLInputElement;
    expect(pinInput.value).toBe('123');
    expect(pwInput.value).toBe('');
  });
});
