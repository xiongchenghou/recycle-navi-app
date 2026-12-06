import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * 最終査読 Fix 4: `verifyPin` が実際に `skipAuthRedirect: true` を付けて
 * `POST /auth/pin/verify` を叩いているかを固定する。
 *
 * <p>`client.test.ts` は `shouldForceLogout()` を単体で厚くテストしているが、
 * 「PinPromptModal が呼ぶ `authApi.verifyPin()` の実際の呼び出しがこのフラグを
 * 積んでいるか」は誰も見ていなかった。このフラグ1個を消しても、既存 2175 件の
 * テストは1件も落ちない（`shouldForceLogout` は自分に渡された config だけを見る
 * 純粋関数のテストで、`verifyPin` 側の呼び出しとは繋がっていない）。
 * 消えると `client.test.ts` が既に回帰として持っている「PIN を1回外すたびに
 * 強制ログアウトされる」バグがそのまま再発する。</p>
 *
 * <p>`./client` を丸ごとモック化し、`post` へ実際に渡された引数を検査する
 * （このリポジトリに api ラッパー関数そのものを単体テストする既存例が無いため、
 * `client.test.ts` の axios モック組み立て方に倣いつつ、ここでは client 自体を
 * 差し替える）。</p>
 */
const postMock = vi.fn();
const getMock = vi.fn();

vi.mock('./client', () => ({
  default: {
    post: (...args: unknown[]) => postMock(...args),
    get: (...args: unknown[]) => getMock(...args),
  },
}));

import { authApi } from './auth';

beforeEach(() => {
  postMock.mockReset();
  getMock.mockReset();
  postMock.mockResolvedValue({ data: { graceHours: 24 } });
});

describe('authApi.verifyPin — skipAuthRedirect を必ず付ける', () => {
  it('POST /auth/pin/verify に { pin } と { skipAuthRedirect: true } を渡す', async () => {
    await authApi.verifyPin({ pin: '1234' });

    expect(postMock).toHaveBeenCalledTimes(1);
    const [url, body, config] = postMock.mock.calls[0];
    expect(url).toBe('/auth/pin/verify');
    expect(body).toEqual({ pin: '1234' });
    expect(config).toEqual(expect.objectContaining({ skipAuthRedirect: true }));
  });
});
