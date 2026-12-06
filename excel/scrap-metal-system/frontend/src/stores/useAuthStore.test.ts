import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { Mock } from 'vitest';
import type { MeResponse } from '../api/auth';

/**
 * PIN 関卡（PIN gate）: hasPin はサーバを正とする回帰テスト。
 *
 * <p>このリポジトリの Vitest は node 環境（他の store テストと同じ）。
 * jsdom を足すためだけに依存を増やさない — draftStorage.test.ts と
 * 同じ localStorage の最小実装を置く。import より前に立てないと useAuthStore 側の
 * 評価で落ちるので、動的 import にしている。</p>
 *
 * <p><b>守りたいのは「hasPin が localStorage だけの信用に倒れる」形。</b>
 * 既存の role は `restore()` の中で必ず /auth/me に答え合わせされる
 * （localStorage の値は改ざん可能なスナップショットに過ぎないため）。
 * hasPin も同じ扱いにする — サーバの応答が来たら、店側の値が何であれ
 * サーバの値で上書きされることを固定する。</p>
 *
 * <p><b>fix round 1（査読 Critical 対応）: `login()` も答え合わせする。</b>
 * `restore()` は `<App/>` の mount 時に1回しか走らない。対話的ログイン
 * （`LoginPage` → `login()` → router navigate）は `<App/>` を再 mount させないので、
 * `restore()` 頼みだと PIN 未設定の新規操作員が「ログインした直後〜次にブラウザを
 * リロードするまで」ずっと既定値 true のままになり、強制設定へ一度も飛ばされない。
 * 下の「useAuthStore — login() は hasPin をサーバ応答で必ず上書きする」がこの経路を守る。</p>
 */

const store = new Map<string, string>();
(globalThis as unknown as { localStorage: Storage }).localStorage = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => { store.set(k, String(v)); },
  removeItem: (k: string) => { store.delete(k); },
  clear: () => { store.clear(); },
  key: (i: number) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
} as Storage;

vi.mock('../api/auth', () => ({
  authApi: { me: vi.fn() },
}));

const { useAuthStore } = await import('./useAuthStore');
const { authApi } = await import('../api/auth');
const meMock = authApi.me as unknown as Mock;

function meResponse(overrides: Partial<MeResponse> = {}): { data: MeResponse } {
  return {
    data: {
      operatorId: 1,
      operatorName: 'テスト太郎',
      role: 'OPERATOR',
      hasPin: true,
      pinExpired: false,
      canResetOthersPin: false,
      ...overrides,
    },
  };
}

/** ログイン済みの localStorage を用意する（restore() が拾える形） */
function seedLoggedInLocalStorage(role = 'OPERATOR') {
  localStorage.setItem('auth_token', 'tok');
  localStorage.setItem('auth_operator', JSON.stringify({
    operatorId: 1, name: 'テスト太郎', role, mustChangePassword: false,
  }));
}

beforeEach(() => {
  localStorage.clear();
  meMock.mockReset();
  // 各テストの前提を素の状態へ戻す（zustand の状態はテスト間で持ち越るため）
  useAuthStore.setState({
    token: null, operatorId: null, operatorName: null, loginCode: null, role: null,
    mustChangePassword: false, isAuthenticated: false, hasPin: true, pinExpired: false, canResetOthersPin: false,
  });
});

describe('useAuthStore — hasPin の既定値', () => {
  it('起動直後（サーバ未応答）の既定は true — false だと誤って強制設定へ飛ばす', () => {
    expect(useAuthStore.getState().hasPin).toBe(true);
  });
});

describe('useAuthStore — setHasPin', () => {
  it('渡した値をそのまま反映する', () => {
    useAuthStore.getState().setHasPin(false);
    expect(useAuthStore.getState().hasPin).toBe(false);

    useAuthStore.getState().setHasPin(true);
    expect(useAuthStore.getState().hasPin).toBe(true);
  });
});

describe('useAuthStore — logout', () => {
  it('hasPin を既定値 true へ戻す（前の操作員の状態を持ち越さない）', () => {
    useAuthStore.getState().setHasPin(false);
    expect(useAuthStore.getState().hasPin).toBe(false);

    useAuthStore.getState().logout();

    expect(useAuthStore.getState().hasPin).toBe(true);
  });

  it('ログアウト時に表示用のログインIDも消す', () => {
    meMock.mockRejectedValue(new Error('network down'));
    useAuthStore.getState().login('tok', 1, 'テスト太郎', 'OPERATOR', false, 'test-taro');

    useAuthStore.getState().logout();

    expect(useAuthStore.getState().loginCode).toBeNull();
    expect(localStorage.getItem('auth_operator')).toBeNull();
  });
});

describe('useAuthStore — 表示用ログインID', () => {
  it('ログイン直後から、PIN 設定などの本人表示に使える', () => {
    meMock.mockRejectedValue(new Error('network down'));

    useAuthStore.getState().login('tok', 1, 'テスト太郎', 'OPERATOR', false, 'test-taro');

    expect(useAuthStore.getState().loginCode).toBe('test-taro');
    expect(JSON.parse(localStorage.getItem('auth_operator') || '{}').loginCode).toBe('test-taro');
  });
});

describe('useAuthStore — restore() は hasPin をサーバ応答で必ず上書きする', () => {
  it('サーバが false を返せば、店側が true でも false に訂正される', async () => {
    seedLoggedInLocalStorage();
    meMock.mockResolvedValue(meResponse({ hasPin: false }));

    useAuthStore.getState().restore();
    // restore() 呼び出し直後（同期部分）はまだ localStorage 由来の値のまま
    expect(useAuthStore.getState().hasPin).toBe(true);

    await vi.waitFor(() => {
      expect(useAuthStore.getState().hasPin).toBe(false);
    });
  });

  it('サーバが true を返せば、店側が（何らかの理由で）false でも true に訂正される', async () => {
    seedLoggedInLocalStorage();
    useAuthStore.getState().setHasPin(false); // 改ざん/古い状態を模擬
    meMock.mockResolvedValue(meResponse({ hasPin: true }));

    useAuthStore.getState().restore();

    await vi.waitFor(() => {
      expect(useAuthStore.getState().hasPin).toBe(true);
    });
  });

  it('/auth/me が失敗しても既存の値のまま — オフライン起動やサーバ再起動中に締め出さない', async () => {
    seedLoggedInLocalStorage();
    useAuthStore.getState().setHasPin(false);
    meMock.mockRejectedValue(new Error('network down'));

    useAuthStore.getState().restore();

    // 失敗を確認するため、成功系と同じだけ待ってから固定していることを見る
    await vi.waitFor(() => {
      expect(meMock).toHaveBeenCalled();
    });
    expect(useAuthStore.getState().hasPin).toBe(false);
  });

  it('localStorage が空なら何もしない（hasPin は既定値のまま）', () => {
    const ok = useAuthStore.getState().restore();

    expect(ok).toBe(false);
    expect(meMock).not.toHaveBeenCalled();
    expect(useAuthStore.getState().hasPin).toBe(true);
  });
});

describe('useAuthStore — login() は hasPin をサーバ応答で必ず上書きする', () => {
  /**
   * ⚠️ これが fix round 1 で追加された本丸のテスト。
   * `LoginResponse` に hasPin は無い（/auth/login は拡張していない）ので、
   * `login()` 呼び出し直後は既定値 true のまま。「初めて PIN を設定する新規操作員が
   * ログイン直後に true のまま固まる」実シナリオを再現する — サーバは false を返す。
   */
  it('サーバが false を返せば、login() 直後の既定値 true から false に訂正される', async () => {
    meMock.mockResolvedValue(meResponse({ hasPin: false }));

    useAuthStore.getState().login('tok', 1, 'テスト太郎', 'OPERATOR');

    // login() の同期部分の直後はまだ既定値のまま(role 同様、非同期での答え合わせを待つ)
    expect(useAuthStore.getState().hasPin).toBe(true);

    await vi.waitFor(() => {
      expect(useAuthStore.getState().hasPin).toBe(false);
    });
  });

  it('サーバが true を返せば true のまま(退行しないことの確認)', async () => {
    meMock.mockResolvedValue(meResponse({ hasPin: true }));

    useAuthStore.getState().login('tok', 1, 'テスト太郎', 'OPERATOR');

    await vi.waitFor(() => {
      expect(meMock).toHaveBeenCalled();
    });
    expect(useAuthStore.getState().hasPin).toBe(true);
  });

  it('/auth/me が失敗しても既定値 true のまま — オフライン起動やサーバ再起動中に締め出さない', async () => {
    meMock.mockRejectedValue(new Error('network down'));

    useAuthStore.getState().login('tok', 1, 'テスト太郎', 'OPERATOR');

    await vi.waitFor(() => {
      expect(meMock).toHaveBeenCalled();
    });
    expect(useAuthStore.getState().hasPin).toBe(true);
  });
});

/**
 * V51: 免除時間（pinGraceHours）は<b>機能ごと廃止</b>した。代わりに
 * `pinExpired`（PIN の寿命 = 既定10日）と `canResetOthersPin`（PIN_RESET）を
 * 同じ経路でサーバに答え合わせする。
 *
 * <p>hasPin と同じ形（restore() と login() の双方）で固定するのは、fix round 1 で
 * 「login() 側に無いと対話的ログイン直後に session 全体で訂正されない」事故を
 * 実際に起こしたため。新しい2項目も同じ穴を持ち得る。</p>
 */
describe('useAuthStore — pinExpired の既定値', () => {
  it('起動直後（サーバ未応答）の既定は false — 未確認で締め出さない', () => {
    expect(useAuthStore.getState().pinExpired).toBe(false);
  });
});

describe('useAuthStore — restore() は pinExpired をサーバ応答で更新する', () => {
  it('サーバが期限切れを返せば true に訂正される（hasPin と同じ経路）', async () => {
    seedLoggedInLocalStorage();
    meMock.mockResolvedValue(meResponse({ pinExpired: true }));

    useAuthStore.getState().restore();
    expect(useAuthStore.getState().pinExpired).toBe(false);

    await vi.waitFor(() => {
      expect(useAuthStore.getState().pinExpired).toBe(true);
    });
  });

  it('canResetOthersPin も同じ経路で更新される（makoto だけ true）', async () => {
    seedLoggedInLocalStorage();
    meMock.mockResolvedValue(meResponse({ canResetOthersPin: true }));

    useAuthStore.getState().restore();
    expect(useAuthStore.getState().canResetOthersPin).toBe(false);

    await vi.waitFor(() => {
      expect(useAuthStore.getState().canResetOthersPin).toBe(true);
    });
  });

  it('/auth/me が失敗しても既存の値のまま', async () => {
    seedLoggedInLocalStorage();
    useAuthStore.setState({ pinExpired: true });
    meMock.mockRejectedValue(new Error('network down'));

    useAuthStore.getState().restore();

    await vi.waitFor(() => {
      expect(meMock).toHaveBeenCalled();
    });
    expect(useAuthStore.getState().pinExpired).toBe(true);
  });
});

describe('useAuthStore — login() は pinExpired をサーバ応答で更新する', () => {
  it('⚠️ login() 側にも無いと、対話的ログイン直後の session 全体で訂正されない', async () => {
    meMock.mockResolvedValue(meResponse({ pinExpired: true }));

    useAuthStore.getState().login('tok', 1, 'テスト太郎', 'OPERATOR');

    expect(useAuthStore.getState().pinExpired).toBe(false);

    await vi.waitFor(() => {
      expect(useAuthStore.getState().pinExpired).toBe(true);
    });
  });
});

describe('useAuthStore — refreshPinState() は await できる', () => {
  it('⚠️ PIN を変えた直後に同期的に反映される（fire-and-forget だと弾き返される）', async () => {
    meMock.mockResolvedValue(meResponse({ hasPin: true, pinExpired: false }));
    useAuthStore.setState({ pinExpired: true });

    await useAuthStore.getState().refreshPinState();

    // await が返った時点で既に更新されていること（waitFor を挟まない）
    expect(useAuthStore.getState().pinExpired).toBe(false);
  });

  it('失敗しても今の値のまま（締め出さない）', async () => {
    useAuthStore.setState({ pinExpired: true });
    meMock.mockRejectedValue(new Error('down'));

    await useAuthStore.getState().refreshPinState();

    expect(useAuthStore.getState().pinExpired).toBe(true);
  });
});
