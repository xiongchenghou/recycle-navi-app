import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import { isLocaleLoaded, translate, type TranslateParams, type TranslationKey } from '../../i18n';
import { useLocaleTable } from '../../i18n/useLocaleTable';
import { getApiErrorMessage } from '../../api/client';
import {
  clearCounterTerminalKey,
  enrollCounterTerminal,
  enterCounterTerminal,
  getCounterTerminalKey,
  getCounterTerminalName,
  isCounterTerminalKeyRejected,
  saveCounterTerminalKey,
  submitCounterCode,
  type CounterEnterResult,
} from '../../api/counterAgent';
import { JOIN_CODE_LENGTH, normalizeJoinCode, type CounterShiftMode } from '../../utils/counterShift';
import { BackspaceIcon } from './BackspaceIcon';
import ReservedSlot from '../ui/ReservedSlot';

/** 営業開始を待つ間の聞き直し */
const RETRY_MS = 10_000;
/** 「ご利用いただけます」を見せる時間 */
const JOINED_SHOW_MS = 2_000;
/** 名前の上限（後端 {@code RegisteredTerminalService.NAME_MAX} と同じ） */
const NAME_MAX = 40;

type Choice = 'REGISTER' | 'TODAY';

type Face =
  /** 鍵がある（登録済み）。営業開始まで 10 秒ごとに鍵で聞き直す */
  | { kind: 'registered'; name: string | null }
  /** 鍵が無い。押すまで鍵盤は出さない（客がうっかり打たない） */
  | { kind: 'unregistered' }
  | { kind: 'pad'; error: string | null }
  /** 草稿 v2 B: 登録する／今日だけ */
  | { kind: 'choose'; code: string; codeKind: string | null; error: string | null }
  /** 草稿 v2 C: 名前（両方とも必須） */
  | { kind: 'name'; code: string; codeKind: string | null; choice: Choice; error: string | null }
  /** 草稿 v2 D: 登録しました＋「ホーム画面のアイコンから開く」 */
  | { kind: 'done'; name: string; next: CounterEnterResult }
  /** 今日だけを営業開始の前に選んだ。コードは使われずに残っているので 10 秒ごとに打ち直す */
  | { kind: 'todayWait'; code: string; name: string; error: string | null }
  | { kind: 'joined'; name: string; credential: string; mode: CounterShiftMode | null; at: Date };

/** 名前の候補（打つ手間を省くだけ。登録簿の名前は未登録の端末に出さない） */
const NAME_SUGGESTIONS: Record<Choice, string[]> = {
  REGISTER: ['OCR iPad（受付）', 'OCR iPad（予備）'],
  TODAY: ['臨時：受付'],
};

/** 入れた応答なら「ご利用いただけます」の顔。待ち・選ばせるなら null */
function joinedFrom(r: CounterEnterResult, fallbackName: string | null): Face | null {
  return r.status === 'OPEN' && r.credential
    ? { kind: 'joined', name: r.deviceName ?? fallbackName ?? '', credential: r.credential,
      mode: (r.mode as CounterShiftMode | null | undefined) ?? null, at: new Date() }
    : null;
}

/**
 * まだ今日の回に入っていない OCR 平板（V166・🔴 大王 2026-10-19 草稿 v2「固定端末の登録」）。
 *
 * <ul>
 *   <li><b>登録済み</b>（鍵がある）: 「営業開始をお待ちください」で 10 秒ごとに鍵で聞き直し、開いたら自動でつながる。</li>
 *   <li><b>未登録</b>: 何もできない。店員が PC で出した 6 桁を入れて「登録する」か「今日だけ使う」を選び、名前を付ける。</li>
 *   <li>テストの回のコードも同じ鍵盤に入れる（今までどおり）。</li>
 * </ul>
 * 鍵が断られた（作廃・作り直し）ら鍵を捨てて未登録へ戻る。通信の揺れでは捨てない。
 */
export default function CounterJoinFace({
  onRegistered,
}: {
  onRegistered: (credential: string, deviceName?: string | null, mode?: CounterShiftMode | null) => void;
}) {
  const { t } = useI18n();
  const [face, setFace] = useState<Face>(() => (getCounterTerminalKey()
    ? { kind: 'registered', name: getCounterTerminalName() }
    : { kind: 'unregistered' }));
  const onRegisteredRef = useRef(onRegistered);
  onRegisteredRef.current = onRegistered;

  // 登録済み: 鍵で聞き直す
  const registered = face.kind === 'registered';
  useEffect(() => {
    if (!registered) return;
    let alive = true;
    let timer: number | null = null;
    const attempt = async () => {
      const key = getCounterTerminalKey();
      if (!key) { setFace({ kind: 'unregistered' }); return; }
      try {
        const r = await enterCounterTerminal(key);
        if (!alive) return;
        const joined = joinedFrom(r, r.terminalName ?? getCounterTerminalName());
        if (joined) { setFace(joined); return; }
      } catch (e) {
        if (!alive) return;
        if (isCounterTerminalKeyRejected(e)) {
          clearCounterTerminalKey();
          setFace({ kind: 'unregistered' });
          return;
        }
        // 通信の揺れ・満員は黙って聞き直す（客の前で警告を点滅させない）
      }
      if (alive) timer = window.setTimeout(() => { void attempt(); }, RETRY_MS);
    };
    void attempt();
    return () => {
      alive = false;
      if (timer != null) window.clearTimeout(timer);
    };
  }, [registered]);

  // 今日だけ（営業開始の前に選んだ）: 同じコードと名前で打ち直す
  const todayWait = face.kind === 'todayWait' ? face : null;
  const todayCode = todayWait?.code ?? null;
  const todayName = todayWait?.name ?? null;
  useEffect(() => {
    if (todayCode == null || todayName == null) return;
    let alive = true;
    const timer = window.setTimeout(async () => {
      try {
        const r = await enrollCounterTerminal(todayCode, 'TODAY', todayName);
        if (!alive) return;
        const joined = joinedFrom(r, todayName);
        setFace(joined ?? { kind: 'todayWait', code: todayCode, name: todayName, error: null });
      } catch (e) {
        if (!alive) return;
        const status = (e as { response?: { status?: number } })?.response?.status;
        // コードが切れた（10 分）・取り消された → 鍵盤へ戻して理由を出す
        if (status === 404) setFace({ kind: 'pad', error: getApiErrorMessage(e, t('counter.join.failed')) });
        else setFace({ kind: 'todayWait', code: todayCode, name: todayName, error: null });
      }
    }, RETRY_MS);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [todayCode, todayName, todayWait, t]);

  // 「ご利用いただけます」を 2 秒見せてから待機へ
  const joined = face.kind === 'joined' ? face : null;
  useEffect(() => {
    if (!joined) return;
    const handoff = window.setTimeout(
      () => onRegisteredRef.current(joined.credential, joined.name || null, joined.mode), JOINED_SHOW_MS);
    return () => window.clearTimeout(handoff);
  }, [joined]);

  const submitCode = async (code: string) => {
    const r = await submitCounterCode(code);
    if (r.status === 'CHOOSE') {
      setFace({ kind: 'choose', code, codeKind: r.codeKind ?? null, error: null });
      return;
    }
    // 鍵の作り直しのコード: 新しい鍵を持って入る（名前と記録はそのまま）
    if (r.terminalKey) saveCounterTerminalKey(r.terminalKey, r.terminalName);
    const next = joinedFrom(r, r.terminalName ?? null);
    if (next) { setFace(next); return; }
    if (r.terminalKey) setFace({ kind: 'registered', name: r.terminalName ?? null });
  };

  const submitName = async (code: string, codeKind: string | null, choice: Choice, name: string) => {
    try {
      const r = await enrollCounterTerminal(code, choice, name);
      if (choice === 'REGISTER') {
        if (r.terminalKey) saveCounterTerminalKey(r.terminalKey, r.terminalName ?? name);
        setFace({ kind: 'done', name: r.terminalName ?? name, next: r });
        return;
      }
      setFace(joinedFrom(r, name) ?? { kind: 'todayWait', code, name, error: null });
    } catch (e) {
      const status = (e as { response?: { status?: number } })?.response?.status;
      const message = getApiErrorMessage(e, t('counter.join.failed'));
      if (status === 404 || status === 429) setFace({ kind: 'pad', error: message });
      else if (status === 403) setFace({ kind: 'choose', code, codeKind: 'TODAY', error: message });
      else setFace({ kind: 'name', code, codeKind, choice, error: message });
    }
  };

  const finishDone = (next: CounterEnterResult, name: string) => {
    setFace(joinedFrom(next, name) ?? { kind: 'registered', name });
  };

  const shell = 'mx-auto flex h-full w-full max-w-5xl flex-col overflow-y-auto overscroll-contain rounded-3xl border border-slate-200 bg-white p-4 shadow-sm';
  const primary = 'counter-press min-h-16 rounded-2xl bg-blue-600 px-8 text-2xl font-bold text-white disabled:opacity-40';
  const secondary = 'counter-press min-h-16 rounded-2xl border-2 border-blue-600 px-8 text-2xl font-bold text-blue-700 disabled:opacity-40';
  const back = 'counter-press mt-2 min-h-12 rounded-xl border border-slate-300 px-6 text-lg text-slate-700';

  if (face.kind === 'pad') {
    return (
      <div className={shell} data-testid="counter-join-pad">
        <CodePad initialError={face.error} onSubmit={submitCode}
          onBack={() => setFace(getCounterTerminalKey()
            ? { kind: 'registered', name: getCounterTerminalName() } : { kind: 'unregistered' })} />
      </div>
    );
  }

  if (face.kind === 'choose') {
    const todayOnlyCode = face.codeKind === 'TODAY';
    return (
      <div className={shell} data-testid="counter-join-choose">
        <div className="my-auto flex flex-col items-center gap-4">
          <p className="counter-face-in text-center text-4xl font-bold leading-tight">{t('counter.choose.title')}</p>
          <button type="button" className={primary} disabled={todayOnlyCode}
            onClick={() => setFace({ kind: 'name', code: face.code, codeKind: face.codeKind, choice: 'REGISTER', error: null })}
            data-testid="counter-join-choose-register">
            {t('counter.choose.register')}
          </button>
          <button type="button" className={secondary}
            onClick={() => setFace({ kind: 'name', code: face.code, codeKind: face.codeKind, choice: 'TODAY', error: null })}
            data-testid="counter-join-choose-today">
            {t('counter.choose.today')}
          </button>
          <p className="text-center text-lg text-neutral-600">
            {todayOnlyCode ? t('counter.choose.todayCodeHint') : t('counter.choose.hint')}
          </p>
          <ReservedSlot heightClass="h-7">{face.error && <p data-no-jump="reserved" className="text-lg text-red-600" role="alert" data-testid="counter-join-error">{face.error}</p>}</ReservedSlot>
          <button type="button" className={back} onClick={() => setFace({ kind: 'pad', error: null })}
            data-testid="counter-join-back">
            {t('counter.wait.back')}
          </button>
        </div>
      </div>
    );
  }

  if (face.kind === 'name') {
    return (
      <div className={shell} data-testid="counter-join-name">
        <NameForm choice={face.choice} initialError={face.error}
          onSubmit={(name) => submitName(face.code, face.codeKind, face.choice, name)}
          onBack={() => setFace({ kind: 'choose', code: face.code, codeKind: face.codeKind, error: null })} />
      </div>
    );
  }

  if (face.kind === 'done') {
    return (
      <div className={shell} data-testid="counter-join-done">
        <div className="my-auto flex flex-col items-center gap-4">
          <p aria-hidden className="text-6xl leading-none text-emerald-700">✓</p>
          <p className="counter-face-in text-center text-4xl font-bold leading-tight">
            {t('counter.registered.title', { name: face.name })}
          </p>
          <p className="max-w-3xl rounded-2xl bg-amber-50 px-5 py-3 text-center text-xl text-amber-900" role="note">
            {t('counter.registered.homeIcon')}
          </p>
          <button type="button" className={primary} onClick={() => finishDone(face.next, face.name)}
            data-testid="counter-join-done-ok">
            {t('counter.registered.ok')}
          </button>
        </div>
      </div>
    );
  }

  if (face.kind === 'joined') {
    return (
      /* ⚠️ 高さは殻から貰う（`h-full`）。中央寄せは内側の `my-auto` */
      <div className={shell} data-testid="counter-join-joined">
        <div className="my-auto flex flex-col items-center gap-3">
          <p aria-hidden className="text-5xl leading-none text-emerald-700">●</p>
          <p className="counter-face-in text-center text-4xl font-bold leading-tight text-emerald-700">{t('counter.wait.joined')}</p>
          <p className="counter-face-in counter-stagger-2 text-center text-2xl text-neutral-700">
            {t('counter.wait.joinedName', {
              name: face.name,
              time: face.at.toLocaleTimeString('ja-JP', { hour: 'numeric', minute: '2-digit' }),
            })}
          </p>
        </div>
      </div>
    );
  }

  if (face.kind === 'unregistered') {
    return (
      <div className={shell} data-testid="counter-join-unregistered">
        <div className="my-auto flex flex-col items-center gap-4">
          <p className="counter-face-in counter-stagger-1 text-center text-4xl font-bold leading-tight">
            <JaZh k="counter.join.unregisteredTitle" zhClassName="text-2xl font-semibold" />
          </p>
          <p className="counter-face-in counter-stagger-2 text-center text-xl text-neutral-600">
            <JaZh k="counter.join.unregisteredBody" zhClassName="text-base" />
          </p>
          <button type="button" className={`${primary} py-2`} onClick={() => setFace({ kind: 'pad', error: null })}
            data-testid="counter-join-open-pad">
            <JaZh k="counter.join.openPad" zhClassName="text-base font-semibold text-white/85" />
          </button>
          <CodeWhereNote />
        </div>
      </div>
    );
  }

  // 登録済みで営業開始待ち／今日だけで営業開始待ち
  const waitName = face.name;
  return (
    <div className={`${shell} relative`} data-testid="counter-join-wait">
      <div className="my-auto flex flex-col items-center gap-4">
        <span aria-hidden className="h-14 w-14 animate-spin rounded-full border-4 border-slate-200 border-t-blue-600 motion-reduce:animate-none" />
        <p className="counter-face-in counter-stagger-1 text-center text-4xl font-bold leading-tight">{t('counter.wait.title')}</p>
        {waitName && (
          <p className="counter-face-in counter-stagger-2 text-center text-2xl text-neutral-700" data-testid="counter-join-wait-name">
            {face.kind === 'registered'
              ? t('counter.wait.registeredName', { name: waitName })
              : t('counter.wait.todayName', { name: waitName })}
          </p>
        )}
        <p className="counter-face-in counter-stagger-3 text-center text-xl text-neutral-600">{t('counter.wait.body')}</p>
      </div>
      {/* テストのコード（今までどおり）。押した時だけ鍵盤を出す（立ったまま押せる 48px 以上） */}
      {face.kind === 'registered' && (
        <button type="button" onClick={() => setFace({ kind: 'pad', error: null })}
          className="counter-press absolute bottom-4 right-4 min-h-12 rounded-xl border border-slate-300 px-4 text-base text-slate-600"
          data-testid="counter-join-test-code">
          {t('counter.wait.testCode')}
        </button>
      )}
    </div>
  );
}

/** 6 桁（登録・今日だけ・鍵の作り直し・テストのどれも）。違うコード（404）・間違いが続いた（429）は後端の一文をそのまま出す */
function CodePad({
  initialError,
  onSubmit,
  onBack,
}: {
  initialError: string | null;
  onSubmit: (code: string) => Promise<void>;
  onBack: () => void;
}) {
  const { t } = useI18n();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(initialError);
  const [busy, setBusy] = useState(false);

  const submit = async (value: string) => {
    if (value.length !== JOIN_CODE_LENGTH || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(value);
    } catch (e) {
      setError(getApiErrorMessage(e, t('counter.join.failed')));
      setCode('');
    } finally {
      setBusy(false);
    }
  };

  const press = (key: string) => {
    setError(null);
    if (key === 'DEL') { setCode((c) => c.slice(0, -1)); return; }
    if (key === 'OK') { void submit(code); return; }
    setCode((c) => normalizeJoinCode(c + key));
  };

  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'DEL', '0', 'OK'];

  return (
    /* 横置きの iPad では左にコードの在り処、右に鍵盤（D 窓 草稿 v2 ⑧）。鍵盤そのものは変えない */
    <div className="my-auto flex flex-col items-center gap-3 lg:flex-row lg:items-center lg:justify-center lg:gap-10">
    <div className="flex flex-col items-center gap-3 lg:max-w-xl lg:items-start">
      <p className="counter-face-in counter-stagger-1 text-center text-4xl font-bold leading-tight lg:text-left">
        <JaZh k="counter.join.title" zhClassName="text-2xl font-semibold" />
      </p>
      <div className="counter-face-in counter-stagger-3 flex gap-2" data-testid="counter-join-digits">
        {Array.from({ length: JOIN_CODE_LENGTH }, (_, i) => (
          <span
            key={i}
            className="grid h-16 w-14 place-items-center rounded-xl border-2 border-neutral-300 text-4xl font-extrabold tabular-nums"
          >
            {code[i] ?? ''}
          </span>
        ))}
      </div>
      <ReservedSlot heightClass="h-7">{error && (
        <p data-no-jump="reserved" className="text-lg text-red-600" data-testid="counter-join-error" role="alert">{error}</p>
      )}</ReservedSlot>
      <CodeWhereNote />
    </div>
    <div className="flex flex-col items-center gap-3">
      {/* 釦は 60px 以上（立ったまま指で押す）。字は 26px */}
      <div className="counter-face-in counter-stagger-4 grid grid-cols-3 gap-2">
        {keys.map((k) => (
          <button
            key={k}
            type="button"
            disabled={busy || (k === 'OK' && code.length !== JOIN_CODE_LENGTH)}
            onClick={() => press(k)}
            aria-label={k === 'DEL' ? t('counter.join.delete') : undefined}
            className={`counter-press h-16 w-24 rounded-2xl text-2xl font-bold disabled:opacity-40 ${
              k === 'OK' ? 'bg-blue-600 text-white' : k === 'DEL' ? 'grid place-items-center bg-slate-200 text-slate-700' : 'border-2 border-neutral-300'
            }`}
            data-testid={`counter-join-key-${k}`}
          >
            {k === 'DEL' ? <BackspaceIcon className="h-8 w-11" /> : k === 'OK' ? t('counter.join.submit') : k}
          </button>
        ))}
      </div>
      <button type="button" onClick={onBack}
        className="counter-press mt-2 min-h-12 rounded-xl border border-slate-300 px-6 text-lg text-slate-700"
        data-testid="counter-join-back">
        {t('counter.wait.back')}
      </button>
    </div>
    </div>
  );
}

/**
 * 🔴 未登録の頁と 6 桁の頁は<b>日本語＋その下に小さく中文</b>を固定で並べる（大王 2026-10-20 問答卡
 * 「日文＋中文固定一起出」・D 窓 草稿 v2 ⑦⑧）。この 2 頁を見るのは店員・管理者だけで（客が見るのはつながった後）、
 * いまの管理者は中国語の人。言語の切り替えには依らない（切り替えの釦も作らない）。
 */
function JaZh({ k, params, zhClassName = '' }: { k: TranslationKey; params?: TranslateParams; zhClassName?: string }) {
  // B6: 中文の表は遅延読込。届くまでは同じ高さの空行（日本語が 2 行並ぶ嘘を出さない・届いても行が増えて跳ばない）
  useLocaleTable('zh-CN');
  return (
    <>
      <span className="block">{translate('ja-JP', k, params)}</span>
      <span lang="zh-CN" className={`block text-neutral-500 ${zhClassName}`} data-testid="counter-join-zh">
        {isLocaleLoaded('zh-CN') ? translate('zh-CN', k, params) : '\u00a0'}
      </span>
    </>
  );
}

/** 「コードは PC で出します」1. 開単頁の黄色い帯 2. 今日の受付の釦。釦の名前は PC の原字（日本語）を引く */
function CodeWhereNote() {
  const params = {
    menu: translate('ja-JP', 'nav.menu.counterToday'),
    register: translate('ja-JP', 'counterTerminals.registerButton'),
    today: translate('ja-JP', 'counterTerminals.todayButton'),
  };
  return (
    <div role="note" data-testid="counter-join-where"
      className="w-full max-w-3xl rounded-2xl border-2 border-amber-300 bg-amber-50 px-5 py-3 text-left text-lg text-amber-950">
      <p className="font-bold">
        <JaZh k="counter.join.whereTitle" zhClassName="text-base font-medium" />
      </p>
      <ol className="mt-2 grid list-decimal gap-2 pl-7">
        <li><JaZh k="counter.join.whereBanner" zhClassName="text-base" /></li>
        <li><JaZh k="counter.join.whereMenu" params={params} zhClassName="text-base" /></li>
      </ol>
    </div>
  );
}

/** 草稿 v2 C: 名前（必須・同じ名前は後端が 409 で断る） */
function NameForm({
  choice,
  initialError,
  onSubmit,
  onBack,
}: {
  choice: Choice;
  initialError: string | null;
  onSubmit: (name: string) => Promise<void>;
  onBack: () => void;
}) {
  const { t } = useI18n();
  // 初期値入り（空欄に薄い「例」だけだと入っているように見えて灰色の釦で詰まる・大王 2026-10-22 外場 DT3 で実際に詰まった）
  const [name, setName] = useState(() => NAME_SUGGESTIONS[choice][0]);
  const [busy, setBusy] = useState(false);
  const trimmed = name.trim();

  const submit = async () => {
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      await onSubmit(trimmed);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="my-auto flex flex-col items-center gap-4"
      onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <p className="counter-face-in text-center text-4xl font-bold leading-tight">{t('counter.name.title')}</p>
      <input value={name} maxLength={NAME_MAX} onChange={(e) => setName(e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
        aria-label={t('counter.name.title')}
        placeholder={choice === 'TODAY' ? t('counter.name.todayPlaceholder') : t('counter.name.placeholder')}
        className="w-full max-w-xl rounded-2xl border-2 border-blue-600 px-4 py-3 text-2xl"
        data-testid="counter-join-name-input" />
      <div className="flex flex-wrap justify-center gap-2">
        {NAME_SUGGESTIONS[choice].map((s) => (
          <button key={s} type="button" onClick={() => setName(s)}
            className="counter-press min-h-12 rounded-full border border-slate-300 px-4 text-lg text-slate-700">
            {s}
          </button>
        ))}
      </div>
      <button type="submit" disabled={!trimmed || busy}
        className="counter-press min-h-16 rounded-2xl bg-blue-600 px-8 text-2xl font-bold text-white disabled:opacity-40"
        data-testid="counter-join-name-submit">
        {choice === 'REGISTER' ? t('counter.name.registerSubmit') : t('counter.name.todaySubmit')}
      </button>
      <p className="text-center text-lg text-neutral-600">
        {choice === 'REGISTER' ? t('counter.name.hint') : t('counter.name.todayHint')}
      </p>
      <ReservedSlot heightClass="h-7">{initialError && <p data-no-jump="reserved" className="text-lg text-red-600" role="alert" data-testid="counter-join-error">{initialError}</p>}</ReservedSlot>
      <button type="button" onClick={onBack}
        className="counter-press mt-2 min-h-12 rounded-xl border border-slate-300 px-6 text-lg text-slate-700"
        data-testid="counter-join-back">
        {t('counter.wait.back')}
      </button>
    </form>
  );
}
