import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { AxiosError, AxiosHeaders } from 'axios';
import {
  isNotFound,
  getApiErrorMessage,
  decodeBlobErrorBody,
  shouldForceLogout,
  isCashCommandOutcomeUncertain,
} from './client';
import { LOCALES, type Locale, type Messages } from '../i18n';
import { jaJP } from '../i18n/locales/ja-JP';
import { zhCN } from '../i18n/locales/zh-CN';
import { enUS } from '../i18n/locales/en-US';

// B6 から i18n の MESSAGES は「読み終わった表」だけ（中・英は遅延）。ここは 3 語の原稿を直接比べる
const MESSAGES: Record<Locale, Messages> = { 'ja-JP': jaJP, 'zh-CN': zhCN, 'en-US': enUS };
import { useLayoutStore } from '../stores/useLayoutStore';

beforeEach(() => useLayoutStore.setState({ locale: 'ja-JP' }));
afterEach(() => useLayoutStore.setState({ locale: 'ja-JP' }));

describe('通用の文言は画面の言語で出る', () => {
  const CASES = [
    { err: () => Object.assign(new AxiosError('x'), { code: 'ERR_NETWORK' }), key: 'apiError.network' },
    { err: () => Object.assign(new AxiosError('timeout of 30000ms exceeded'), { code: 'ECONNABORTED' }), key: 'apiError.timeout' },
    { err: () => axiosErrorWithStatus(400), key: 'apiError.badRequest' },
    { err: () => axiosErrorWithStatus(403), key: 'apiError.forbidden' },
    { err: () => axiosErrorWithStatus(404), key: 'apiError.notFound' },
    { err: () => axiosErrorWithStatus(405), key: 'apiError.notAllowed' },
    { err: () => axiosErrorWithStatus(409), key: 'apiError.conflict' },
    { err: () => axiosErrorWithStatus(413), key: 'apiError.tooLarge' },
    { err: () => new Error('x'), key: 'apiError.generic' },
  ] as const;

  for (const locale of LOCALES) {
    it(`🔴 ${locale}: ${CASES.length} 種とも ${locale} の文言`, () => {
      useLayoutStore.setState({ locale });
      for (const c of CASES) expect(getApiErrorMessage(c.err())).toBe(MESSAGES[locale][c.key]);
    });
  }

  it('訳が言語ごとに本当に別物（訳し忘れで日本語のままを許さない）', () => {
    for (const c of CASES) {
      expect(MESSAGES['zh-CN'][c.key]).not.toBe(MESSAGES['ja-JP'][c.key]);
      expect(MESSAGES['en-US'][c.key]).not.toBe(MESSAGES['ja-JP'][c.key]);
    }
  });

  it('🔴 待ちの上限切れ（ECONNABORTED）は画面の fallback より先に「応答がありません」（大王 11-13）', () => {
    const timeout = () => Object.assign(new AxiosError('timeout of 30000ms exceeded'), { code: 'ECONNABORTED' });
    expect(getApiErrorMessage(timeout(), '保存に失敗しました')).toBe(MESSAGES['ja-JP']['apiError.timeout']);
    expect(MESSAGES['ja-JP']['apiError.timeout']).toBe('サーバーから応答がありません。通信を確かめて、もう一度押してください');
    // ETIMEDOUT（transitional.clarifyTimeoutError を立てた時の code）も同じ
    expect(getApiErrorMessage(Object.assign(new AxiosError('x'), { code: 'ETIMEDOUT' }), '保存に失敗しました'))
      .toBe(MESSAGES['ja-JP']['apiError.timeout']);
  });

  it('自分で取り消した要求（ERR_CANCELED）は上限切れの文言にしない', () => {
    const canceled = Object.assign(new AxiosError('canceled'), { code: 'ERR_CANCELED' });
    expect(getApiErrorMessage(canceled, '保存に失敗しました')).toBe('保存に失敗しました');
  });

  it('後端が返した文言は言語に関わらずそのまま', () => {
    useLayoutStore.setState({ locale: 'en-US' });
    const err = axiosErrorWithStatus(403);
    err.response!.data = { message: '後端の理由' };
    expect(getApiErrorMessage(err)).toBe('後端の理由');
  });
});

/**
 * isNotFound は「対象が既に消えていたら作り直す」という復旧分岐の入口である。
 * ここが誤判定すると、下書きの上書き保存が黙って新規作成に化けたり（誤検知）、
 * 破棄済みの下書きに保存し続けて打ち込んだ内容を失う（見逃し）。
 */
function axiosErrorWithStatus(status: number): AxiosError {
  const err = new AxiosError('boom');
  err.response = {
    status,
    statusText: '',
    data: {},
    headers: new AxiosHeaders(),
    config: { headers: new AxiosHeaders() },
  };
  return err;
}

describe('isNotFound', () => {
  it('404 を検出する', () => {
    expect(isNotFound(axiosErrorWithStatus(404))).toBe(true);
  });

  it('他のステータスは false（409 の競合を「消えた」と誤認しない）', () => {
    for (const s of [400, 403, 409, 500]) {
      expect(isNotFound(axiosErrorWithStatus(s))).toBe(false);
    }
  });

  it('レスポンスの無いネットワークエラーは false', () => {
    expect(isNotFound(new AxiosError('Network Error'))).toBe(false);
  });

  it('axios 以外の例外は false', () => {
    expect(isNotFound(new Error('404'))).toBe(false);
    expect(isNotFound(null)).toBe(false);
    expect(isNotFound({ response: { status: 404 } })).toBe(false);
  });
});

describe('getApiErrorMessage の 405 分岐', () => {
  it('本文の無い 405 でも fallback に落とさず案内文を返す', () => {
    expect(getApiErrorMessage(axiosErrorWithStatus(405), 'ダメでした')).not.toBe('ダメでした');
    expect(getApiErrorMessage(axiosErrorWithStatus(405))).toContain('許可されていません');
  });

  it('後端の message が有ればそちらを優先する（汎用文言に横取りさせない）', () => {
    const err = axiosErrorWithStatus(405);
    if (err.response) {
      err.response.data = { message: 'このURLは GET メソッドを受け付けていません（利用可能: POST）' };
    }
    expect(getApiErrorMessage(err)).toContain('利用可能: POST');
  });

  it('statusMessages で 405 の文言を上書きできる', () => {
    expect(getApiErrorMessage(axiosErrorWithStatus(405), 'ダメでした', { 405: '独自文言' }))
      .toBe('独自文言');
  });

  it('405 を追加しても他の状態コードの文言は変わらない', () => {
    expect(getApiErrorMessage(axiosErrorWithStatus(404))).toBe('データが見つかりません');
    expect(getApiErrorMessage(axiosErrorWithStatus(409))).toBe('他の操作と競合しました。再読み込みしてください');
  });
});

/**
 * 2026-08-09 の事故。`responseType:'blob'` の要求が 409 で失敗すると、
 * 後端が返した理由（「伝票No.XXXXX は作廃済みのため印刷できません。」）が
 * **Blob のまま**届き、同期関数の getApiErrorMessage が読めずに
 * 「他の操作と競合しました。再読み込みしてください」に落ちていた。
 * 原因が作廃なので、案内どおり再読み込みしても永久に直らない。
 */
function blobAxiosError(status: number, body: Blob): AxiosError {
  const err = new AxiosError('boom');
  err.response = {
    status,
    statusText: '',
    data: body as unknown as Record<string, unknown>,
    headers: new AxiosHeaders(),
    config: { headers: new AxiosHeaders(), responseType: 'blob' },
  };
  return err;
}

describe('decodeBlobErrorBody — blob 要求のエラー本文を画面に届かせる', () => {
  it('JSON の Blob を復号すると、後端の理由がそのまま出る', async () => {
    const err = blobAxiosError(
      409,
      new Blob([JSON.stringify({ status: 409, error: 'Conflict', message: '伝票No.40001 は作廃済みのため印刷できません。' })],
        { type: 'application/json' })
    );

    // 復号前は汎用文言（＝これが本番で出ていたもの）
    expect(getApiErrorMessage(err)).toBe('他の操作と競合しました。再読み込みしてください');

    await decodeBlobErrorBody(err);

    expect(getApiErrorMessage(err)).toBe('伝票No.40001 は作廃済みのため印刷できません。');
  });

  it('本物のバイナリ（PDF）には触らない — 中身を文字列として解釈しない', async () => {
    const pdf = new Blob([new Uint8Array([0x25, 0x50, 0x44, 0x46])], { type: 'application/pdf' });
    const err = blobAxiosError(500, pdf);

    await decodeBlobErrorBody(err);

    expect(err.response?.data).toBe(pdf);
    expect(getApiErrorMessage(err, '既定文言')).toBe('既定文言');
  });

  it('JSON として壊れていれば従来どおり（投げ直さない）', async () => {
    const err = blobAxiosError(409, new Blob(['<html>502</html>'], { type: 'application/json' }));

    await expect(decodeBlobErrorBody(err)).resolves.toBeUndefined();
    expect(getApiErrorMessage(err)).toBe('他の操作と競合しました。再読み込みしてください');
  });

  it('Blob でないエラーは素通り（既存の JSON 経路を変えない）', async () => {
    const err = axiosErrorWithStatus(409);
    err.response!.data = { message: '普通のJSONエラー' };

    await decodeBlobErrorBody(err);

    expect(getApiErrorMessage(err)).toBe('普通のJSONエラー');
  });
});

/**
 * PIN照合(`POST /auth/pin/verify`)の401でユーザーがログアウトされてしまっていたバグの回帰。
 *
 * <p>後端の契約（Task 2/3 で審査済み・テストが状態コードを固定）は「PINが違えば401」
 * のまま変えない。しかしグローバルな401拦截器はどの401も「JWT失効」として扱い
 * `auth_token` を消して `/login` へ飛ばしていた。結果、PINを1回間違えるたびに
 * 全ログアウトになり、`PinPromptModal` の「PIN が違います」表示に画面が
 * 一度も辿り着けなかった（統括窓のブラウザ実機確認で発見）。
 *
 * <p>実際の axios は失敗した呼び出しの config を `error.config`（トップレベル）に積む
 * — `axiosErrorWithStatus` が用意する `error.response.config` とは別物なので、
 * ここだけ専用のヘルパーで両方に置く。
 */
function axiosErrorWithConfig(status: number, config?: { skipAuthRedirect?: boolean }): AxiosError {
  const err = axiosErrorWithStatus(status);
  const cfg = { headers: new AxiosHeaders(), ...config };
  err.config = cfg;
  if (err.response) err.response.config = cfg;
  return err;
}

describe('shouldForceLogout — PIN照合の401でログアウトしない', () => {
  it('通常の401（skipAuthRedirect無し）はログアウト対象 — JWT失効の従来経路', () => {
    expect(shouldForceLogout(axiosErrorWithConfig(401))).toBe(true);
  });

  it('skipAuthRedirect:true を付けた401はログアウト対象外（PIN照合のはずれ）', () => {
    expect(shouldForceLogout(axiosErrorWithConfig(401, { skipAuthRedirect: true }))).toBe(false);
  });

  it('skipAuthRedirect:false は明示していても通常どおりログアウト対象', () => {
    expect(shouldForceLogout(axiosErrorWithConfig(401, { skipAuthRedirect: false }))).toBe(true);
  });

  it('401以外（PIN照合のロック429など）はそもそも対象外 — 誤ってログアウトさせない', () => {
    for (const s of [400, 403, 409, 429, 500]) {
      expect(shouldForceLogout(axiosErrorWithConfig(s, { skipAuthRedirect: true }))).toBe(false);
      expect(shouldForceLogout(axiosErrorWithConfig(s))).toBe(false);
    }
  });

  it('レスポンスの無いネットワークエラーは対象外', () => {
    expect(shouldForceLogout(new AxiosError('Network Error'))).toBe(false);
  });

  it('axios 以外の例外は対象外', () => {
    expect(shouldForceLogout(new Error('401'))).toBe(false);
    expect(shouldForceLogout(null)).toBe(false);
    expect(shouldForceLogout({ response: { status: 401 } })).toBe(false);
  });
});

describe('shouldForceLogout — 客人の受付と操作員のログイン口を分ける', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each(['/counter', '/counter/', '/counter/child'])('%s の401は客人を操作員ログインへ送らない', (pathname) => {
    vi.stubGlobal('window', { location: { pathname } });
    expect(shouldForceLogout(axiosErrorWithConfig(401))).toBe(false);
  });

  it.each(['/slips/new', '/settings/counter-today', '/counterfeit'])('%s の401は従来どおりログアウト対象', (pathname) => {
    vi.stubGlobal('window', { location: { pathname } });
    expect(shouldForceLogout(axiosErrorWithConfig(401))).toBe(true);
    expect(shouldForceLogout(axiosErrorWithConfig(401, { skipAuthRedirect: true }))).toBe(false);
  });
});

describe('isCashCommandOutcomeUncertain — 現金POSTの幂等キーを捨ててよいか', () => {
  it('応答なし・タイムアウト・5xx は commit 済みの可能性を残す', () => {
    expect(isCashCommandOutcomeUncertain(new AxiosError('Network Error'))).toBe(true);
    expect(isCashCommandOutcomeUncertain(axiosErrorWithStatus(408))).toBe(true);
    expect(isCashCommandOutcomeUncertain(axiosErrorWithStatus(500))).toBe(true);
    expect(isCashCommandOutcomeUncertain(axiosErrorWithStatus(504))).toBe(true);
  });

  it('4xx の明示的な拒否応答は結果不明として扱わない', () => {
    for (const status of [400, 401, 403, 409, 422, 429]) {
      expect(isCashCommandOutcomeUncertain(axiosErrorWithStatus(status))).toBe(false);
    }
  });

  it('予期しない例外は現金を二重操作しない安全側へ倒す', () => {
    expect(isCashCommandOutcomeUncertain(new Error('unexpected'))).toBe(true);
    expect(isCashCommandOutcomeUncertain(null)).toBe(true);
  });
});
