import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { activateErrorFace, lookupApi, lookupErrorFace } from '../api/lookup';
import { useI18n } from '../i18n/useI18n';
import { subscribeLockdown, isLockedDown } from '../lib/lockdown';

/**
 * 端末の門。開いた直後に {@code GET /company-lookup/session} を 1 回だけ叩く。
 *
 * <ul>
 *   <li>200 → 中身（しらべる画面）。以後この端末では何も聞かない</li>
 *   <li>401 → 登録コードの画面（一生に一度）。登録できたらその場で中身へ</li>
 *   <li>503 LOOKUP_DISABLED → 「今つかえません」（登録画面ではない。コードを入れても無駄）</li>
 *   <li>それ以外（通信不能など）→ 汎用の案内 + もう一度</li>
 * </ul>
 *
 * 令牌は httpOnly Cookie なので JS からは見えない。「登録済みか」はサーバに聞くしかない。
 */
type Status = 'checking' | 'ready' | 'unregistered' | 'disabled' | 'error';

export default function DeviceGate({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const [status, setStatus] = useState<Status>('checking');
  const [justActivated, setJustActivated] = useState(false);

  const check = useCallback(() => {
    setStatus('checking');
    lookupApi
      .session()
      .then(() => setStatus('ready'))
      .catch((err) => {
        const face = lookupErrorFace(err);
        if (face.kind === 'unregistered') setStatus('unregistered');
        else if (face.kind === 'disabled') setStatus('disabled');
        else setStatus('error');
      });
  }, []);

  useEffect(() => {
    check();
  }, [check]);

  // 緊急ロック（裁定 300）で門の確認が 423 になった後、解除されたら門を確かめ直す（停止画面が消えた下に「エラー」を残さない）
  const statusRef = useRef(status);
  statusRef.current = status;
  useEffect(
    () =>
      subscribeLockdown(() => {
        if (!isLockedDown() && statusRef.current === 'error') check();
      }),
    [check],
  );

  if (status === 'checking') {
    return <p className="p-6 text-center text-content-secondary">{t('session.checking')}</p>;
  }
  if (status === 'unregistered') {
    return (
      <ActivateView
        onActivated={() => {
          setJustActivated(true);
          setStatus('ready');
        }}
      />
    );
  }
  if (status === 'disabled') {
    return (
      <div className="p-6 max-w-lg mx-auto text-center space-y-3">
        <p className="text-content">{t('activate.error.disabled')}</p>
        <button type="button" onClick={check} className="max-md:min-h-touch px-4 py-2 rounded-lg border border-line-strong">
          {t('common.retry')}
        </button>
      </div>
    );
  }
  if (status === 'error') {
    return (
      <div className="p-6 max-w-lg mx-auto text-center space-y-3">
        <p className="text-content">{t('error.other')}</p>
        <button type="button" onClick={check} className="max-md:min-h-touch px-4 py-2 rounded-lg border border-line-strong">
          {t('common.retry')}
        </button>
      </div>
    );
  }
  return (
    <>
      {justActivated ? (
        <p className="mx-4 mt-3 rounded-lg bg-ok-soft text-ok px-4 py-2 text-sm" role="status">
          {t('activate.done')}
        </p>
      ) : null}
      {children}
    </>
  );
}

/** 一生に一度の画面。大王が発行した登録コードを入れる */
function ActivateView({ onActivated }: { onActivated: () => void }) {
  const { t } = useI18n();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const raw = code.trim();
    if (raw === '' || busy) return;
    setBusy(true);
    setError(null);
    try {
      await lookupApi.activate(raw);
      onActivated();
    } catch (err) {
      setError(t(`activate.error.${activateErrorFace(err)}`));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="p-4 md:p-8 max-w-lg mx-auto">
      <div className="rounded-2xl border border-dashed border-line-strong bg-surface-card p-5 md:p-6 space-y-4">
        <h1 className="text-xl font-bold text-content">{t('activate.title')}</h1>
        <p className="text-sm text-content-secondary">{t('activate.desc')}</p>
        <div className="space-y-1.5">
          <label htmlFor="activate-code" className="block text-sm font-bold text-content-secondary">
            {t('activate.code')}
          </label>
          <input
            id="activate-code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder={t('activate.placeholder')}
            autoComplete="one-time-code"
            autoCapitalize="characters"
            spellCheck={false}
            className="w-full rounded-lg border border-line-strong bg-surface-card px-3 py-3 font-mono text-xl tracking-[0.12em] text-content"
            autoFocus
          />
        </div>
        {error ? (
          <p className="text-sm font-bold text-warn bg-warn-soft rounded-lg px-3 py-2" role="alert">
            {error}
          </p>
        ) : null}
        <button
          type="submit"
          disabled={busy}
          className="w-full min-h-touch rounded-lg bg-accent text-accent-ink font-bold text-lg disabled:opacity-60"
        >
          {t('activate.submit')}
        </button>
        <p className="text-xs text-content-muted">{t('activate.hint')}</p>
      </div>
    </form>
  );
}
