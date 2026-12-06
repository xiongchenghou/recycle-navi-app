import { useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import { formatJapanesePhone } from '../../utils/japanesePhone';
import {
  CORPORATE_FORMS, applyCorporateForm, companyNameDiff, companyNameFontPx, corporateFormOf,
  type CompanyGate,
} from '../../utils/counterCompanyCheck';
import ReservedSlot from '../ui/ReservedSlot';
import { FaceActions, FaceBack, FaceLayout, FacePrimary, PhonePad } from './CounterFaces';

/** 送った結果。stale＝PC が先に名前を変えた（客は新しい名前を見直す） */
export type CompanyCheckResult = 'ok' | 'stale' | 'failed';

export interface CompanyCheckFaceProps {
  gate: CompanyGate;
  /** 会社の連絡先電話（① で直せる・草稿 v2 で確認頁の帯から移した） */
  phone?: string;
  /** 無ければ電話の「修正」を出さない（法人快速は会社 id を表示に持たない） */
  onChangePhone?: (value: string) => void;
  onConfirm: () => Promise<CompanyCheckResult>;
  onDispute: () => Promise<CompanyCheckResult>;
  onEdit: (name: string) => Promise<CompanyCheckResult>;
}

/** 法人格の釦の testid（客の字を testid に入れない —— 使用統計の語彙は固定の一覧だけ） */
const FORM_TEST_ID: Record<(typeof CORPORATE_FORMS)[number], string> = {
  株式会社: 'counter-company-form-kk', 有限会社: 'counter-company-form-yk', 合同会社: 'counter-company-form-gk', 一般社団法人: 'counter-company-form-ippan',
};

/** 会社名の大字。法人格は一段淡く（草稿 v2 の `.f`）、2 行まで */
function CompanyName({ name, testId }: { name: string; testId: string }) {
  const form = corporateFormOf(name);
  const plain = form && name.trim().startsWith(form.form) ? [form.form, name.trim().slice(form.form.length), ''] as const
    : form && name.trim().endsWith(form.form) ? ['', name.trim().slice(0, -form.form.length), form.form] as const
    : ['', name.trim(), ''] as const;
  return (
    <div data-testid={testId}
      className="w-full break-words text-center font-extrabold leading-[1.18] tracking-[.02em] text-[#0b1b33]"
      style={{ fontSize: companyNameFontPx(name), display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', overflowWrap: 'anywhere' }}>
      {plain[0] && <span className="font-bold text-[#244a7a]">{plain[0]}</span>}
      {plain[1]}
      {plain[2] && <span className="font-bold text-[#244a7a]">{plain[2]}</span>}
    </div>
  );
}

/**
 * 🔴 法人の会社名の確認（大王 2026-10-18 問答卡・草稿 v2 https://claude.ai/artifact/6VzvtQxvLgrxkwPmjZk9E3 ）。
 *
 * <p>① 確認 →（違います）③ 係員待ち →（係員が直す）①′ ／（自分で直す）② 入力 → ②-b 大字で見直し。
 * 客が直した名前は<b>顧客マスタへ直に書く</b>（旧名は「以前の名前」・監査はサーバ）。
 * ここは法定の本人確認時刻を刻まない（刻むのは個人の確認頁へ入ったときだけ）。</p>
 *
 * <p>どの面を出すかは `utils/counterCompanyCheck.ts` の門が決める。ここは見せて押させるだけ。</p>
 */
export function CompanyCheckFace(props: CompanyCheckFaceProps) {
  const { t } = useI18n();
  const { gate } = props;
  const [mode, setMode] = useState<'view' | 'edit' | 'preview'>('view');
  const [draft, setDraft] = useState(gate.name);
  const [position, setPosition] = useState<'front' | 'back'>(() => corporateFormOf(gate.name)?.position ?? 'front');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<'failed' | 'stale' | 'disputeFailed' | null>(null);
  const [padOpen, setPadOpen] = useState(false);

  const run = async (send: () => Promise<CompanyCheckResult>, failKey: 'failed' | 'disputeFailed' = 'failed') => {
    if (busy) return;
    setBusy(true); setError(null);
    try {
      const result = await send();
      if (result === 'stale') { setError('stale'); setMode('view'); }
      else if (result === 'failed') setError(failKey);
    } finally { setBusy(false); }
  };

  // 失敗の一行は予約枠に出す（最高指示 111：出ても消えても下の釦を押し動かさない）
  const errorLine = (
    <ReservedSlot heightClass="h-8">
      {error && (
        <p role="alert" data-no-jump="reserved" className="text-center text-xl font-bold text-red-700" data-testid="counter-company-error">
          {t(error === 'stale' ? 'counterCompany.stale' : error === 'disputeFailed' ? 'counterCompany.disputeFailed' : 'counterCompany.failed')}
        </p>
      )}
    </ReservedSlot>
  );

  if (gate.face === 'waiting') {
    return (
      <div className="h-full min-h-0 w-full" data-testid="counter-company-wait">
        <FaceLayout
          key="company-wait"
          title={t('counterCompany.wait.title')}
          subtitle={t('counterCompany.wait.body')}
          mainFade={false}
          main={
            <div className="flex w-full flex-col items-center gap-6 py-6">
              <div className="h-[72px] w-[72px] animate-spin rounded-full border-[7px] border-[#eaf3fe] border-t-[#0071e3]" aria-hidden="true" />
              <p className="break-words text-center text-3xl font-bold text-neutral-500" data-testid="counter-company-wait-name"><s>{gate.name}</s></p>
            </div>
          }
          aside={null}
        />
      </div>
    );
  }

  if (mode === 'edit') {
    const current = corporateFormOf(draft);
    const pick = (form: string) => setDraft(value => applyCorporateForm(value, form, position));
    const place = (next: 'front' | 'back') => {
      setPosition(next);
      if (current) setDraft(value => applyCorporateForm(value, current.form, next));
    };
    const check = () => {
      const next = draft.trim();
      if (!next) return;
      // 何も変えずに「確認」→ そのままの名前で「はい」と同じ
      if (next === gate.name.trim()) { setMode('view'); void run(props.onConfirm); return; }
      setDraft(next); setMode('preview');
    };
    const chip = 'counter-press min-h-[52px] shrink-0 whitespace-nowrap rounded-xl border-2 px-3 text-lg font-bold';
    /* ⚠️ 横置きの日本語キーボードは下の約 390px を覆う —— 全部を上の 300px に置く（草稿 v2）。
       進む・戻るも上（NameHandwritingEditor と同じ） */
    return (
      <section className="flex h-full min-h-0 w-full flex-col gap-3 overflow-y-auto rounded-3xl border border-slate-200 bg-white p-4 text-slate-900"
        style={{ colorScheme: 'light' }} data-testid="counter-company-edit">
        <div className="flex shrink-0 items-center gap-3">
          <h2 className="min-w-0 flex-1 text-3xl font-bold">{t('counterCompany.edit.title')}</h2>
          <button type="button" onClick={() => { setDraft(gate.name); setMode('view'); }}
            className="counter-press min-h-14 w-32 rounded-2xl border-2 border-slate-300 bg-white text-xl font-semibold text-slate-700"
            data-testid="counter-company-edit-back">{t('counterCompany.edit.back')}</button>
          <button type="button" onClick={check} disabled={!draft.trim() || busy}
            className="counter-press min-h-14 w-40 rounded-2xl bg-[#0071e3] text-2xl font-bold text-white disabled:bg-slate-200 disabled:text-slate-500"
            data-testid="counter-company-edit-check">{t('counterCompany.edit.check')}</button>
        </div>
        <div className="relative shrink-0">
          <input autoFocus value={draft} onChange={e => setDraft(e.target.value)} maxLength={100}
            onFocus={e => { const n = e.currentTarget.value.length; try { e.currentTarget.setSelectionRange(n, n); } catch { /* 古い端末 */ } }}
            onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); check(); } }}
            lang="ja" autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} enterKeyHint="done"
            aria-label={t('counterCompany.edit.title')}
            className="h-[72px] w-full rounded-2xl border-2 border-[#0071e3] bg-white pl-4 pr-16 text-[36px] font-bold tracking-[.02em] text-slate-900 outline-none ring-4 ring-[#0071e3]/15"
            style={{ colorScheme: 'light', backgroundColor: '#ffffff', color: '#0f172a', WebkitTextFillColor: '#0f172a', userSelect: 'text', WebkitUserSelect: 'text' }}
            data-testid="counter-company-edit-input" />
          {draft && <button type="button" onPointerDown={e => e.preventDefault()} onClick={() => setDraft('')}
            aria-label={t('counterCompany.edit.clear')}
            className="absolute right-3 top-1/2 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-full bg-slate-400 text-xl font-bold text-white"
            data-testid="counter-company-edit-clear">✕</button>}
        </div>
        <div className="flex shrink-0 items-center gap-2 overflow-x-auto">
          <span className="shrink-0 text-sm text-slate-500">{t('counterCompany.edit.form')}</span>
          {CORPORATE_FORMS.map(form => (
            /* 押しても焦点（＝キーボード）を奪わない */
            <button key={form} type="button" onPointerDown={e => e.preventDefault()} onClick={() => pick(form)}
              aria-pressed={current?.form === form}
              className={`${chip} ${current?.form === form ? 'border-[#0071e3] bg-[#eaf3fe] text-[#0071e3]' : 'border-slate-300 bg-white text-slate-900'}`}
              data-testid={FORM_TEST_ID[form]}>{form}</button>
          ))}
          <div className="ml-auto flex shrink-0 overflow-hidden rounded-xl border-2 border-slate-300">
            {(['front', 'back'] as const).map(p => (
              <button key={p} type="button" onPointerDown={e => e.preventDefault()} onClick={() => place(p)}
                aria-pressed={(current?.position ?? position) === p}
                className={`counter-press min-h-[52px] whitespace-nowrap px-3 text-base font-bold ${(current?.position ?? position) === p ? 'bg-[#0071e3] text-white' : 'bg-white text-slate-700'}`}
                data-testid={p === 'front' ? 'counter-company-pos-front' : 'counter-company-pos-end'}>{t(p === 'front' ? 'counterCompany.edit.front' : 'counterCompany.edit.end')}</button>
            ))}
          </div>
        </div>
        <p className="shrink-0 text-sm text-slate-500" data-testid="counter-company-edit-hint">{t('counterCompany.edit.keyboardHint')}</p>
      </section>
    );
  }

  if (mode === 'preview') {
    const diff = companyNameDiff(gate.name, draft);
    return (
      <div className="h-full min-h-0 w-full" data-testid="counter-company-preview">
        <FaceLayout
          key="company-preview"
          title={t('counterCompany.preview.kick')}
          subtitle={t('counterCompany.preview.ask')}
          mainFill
          mainFade={false}
          main={
            <div className="flex h-full min-h-0 w-full flex-col items-center justify-center rounded-[20px] border border-[#bfe3c9] bg-gradient-to-b from-[#f3fbf5] to-[#e8f6ec] px-6 py-3 text-center">
              <CompanyName name={draft} testId="counter-company-preview-name" />
              <div className="mt-3 w-full max-w-[820px] overflow-hidden rounded-xl border border-[#bfe3c9] bg-white text-left" data-testid="counter-company-compare">
                <div className="flex items-center gap-4 px-4 py-2 text-[26px] font-bold">
                  <span className="w-24 shrink-0 text-[15px] text-neutral-500">{t('counterCompany.preview.before')}</span>
                  <span className="min-w-0 break-words text-neutral-400" data-testid="counter-company-compare-before">
                    {diff.before[0]}{diff.before[1] && <span className="rounded bg-[#ffd9d9] px-0.5 text-[#c41e1e] line-through">{diff.before[1]}</span>}{diff.before[2]}
                  </span>
                </div>
                <div className="flex items-center gap-4 border-t border-[#e3efe6] px-4 py-2 text-[26px] font-bold">
                  <span className="w-24 shrink-0 text-[15px] text-neutral-500">{t('counterCompany.preview.after')}</span>
                  <span className="min-w-0 break-words text-[#0b1b33]" data-testid="counter-company-compare-after">
                    {diff.after[0]}{diff.after[1] && <span className="rounded bg-[#ffe27a] px-0.5 shadow-[inset_0_-3px_0_#f5a623]">{diff.after[1]}</span>}{diff.after[2]}
                  </span>
                </div>
              </div>
              <p className="mt-2 rounded-lg bg-[#fff4e0] px-3 py-1.5 text-base font-bold text-[#8a4b00]" data-testid="counter-company-preview-warn">{t('counterCompany.preview.warn')}</p>
            </div>
          }
          aside={<>
            {errorLine}
            <FaceActions
              wideBack
              back={<FaceBack onClick={() => setMode('edit')} disabled={busy} testId="counter-company-preview-again">✎ {t('counterCompany.preview.again')}</FaceBack>}
              primary={<FacePrimary onClick={() => void run(() => props.onEdit(draft))} disabled={busy} testId="counter-company-preview-yes">{t('counterCompany.preview.yes')}</FacePrimary>}
            />
          </>}
        />
      </div>
    );
  }

  const secondary = 'counter-press h-full min-h-[64px] w-full rounded-2xl border-2 border-slate-300 px-3 text-xl font-bold disabled:border-neutral-200 disabled:bg-neutral-100 disabled:text-neutral-300';
  return (
    <div className="relative h-full min-h-0 w-full" data-testid="counter-company-check" data-face={gate.face}>
      <FaceLayout
        key="company-check"
        title={t('counterCompany.kick')}
        subtitle={t('counterCompany.ask')}
        mainFill
        mainFade={false}
        main={
          <div className="relative flex h-full min-h-0 w-full flex-col items-center justify-center rounded-[20px] border border-[#d6e6fb] bg-gradient-to-b from-[#f5f9ff] to-[#eaf3fe] px-8 pb-3 pt-9 text-center">
            <span className="absolute left-4 top-3 text-sm text-neutral-500">{t('counterCompany.by')}</span>
            {gate.staffFixed && (
              <span className="absolute right-3.5 top-3 rounded-full border border-[#bfe3c9] bg-white px-2.5 py-0.5 text-sm font-bold text-[#1a7f37]"
                data-testid="counter-company-staff-fixed">{t('counterCompany.staffFixed')}</span>
            )}
            <CompanyName name={gate.name} testId="counter-company-name" />
            {(props.phone || props.onChangePhone) && (
              <div className="mt-3 flex items-center gap-3 text-lg text-neutral-700">
                <span>{t('counterTablet.companySummary.phone')}</span>
                <b className="text-2xl tabular-nums text-neutral-900" data-testid="counter-company-check-phone">{formatJapanesePhone(props.phone ?? '') || '—'}</b>
                {props.onChangePhone && (
                  <button type="button" disabled={busy} onClick={() => setPadOpen(true)}
                    className="counter-press min-h-[56px] min-w-[84px] rounded-xl border-2 border-neutral-300 bg-white px-3.5 text-lg font-bold text-neutral-900"
                    data-testid="counter-company-check-phone-edit">
                    {t(props.phone?.trim() ? 'counterTablet.confirm.edit' : 'counterTablet.confirm.enter')}
                  </button>
                )}
              </div>
            )}
          </div>
        }
        aside={<>
          {errorLine}
          {/* 🔴 釦の間は他の頁（FaceActions）と同じ: 左の 2 つの間 16px・主釦の前 24px（大王 11-22「两个按钮离得太近了」） */}
          <div className="grid grid-cols-[200px_220px_1fr] items-end gap-x-4 gap-y-3">
            <p className="col-start-3 -mb-1 pl-2 text-center text-lg font-bold text-[#0071e3]">{t('counterCompany.hint')}</p>
            <button type="button" disabled={busy} onClick={() => void run(props.onDispute, 'disputeFailed')}
              className={`${secondary} col-start-1 bg-slate-100 text-slate-700`} data-testid="counter-company-not-correct">{t('counterCompany.notCorrect')}</button>
            <button type="button" disabled={busy} onClick={() => { setError(null); setDraft(gate.name); setPosition(corporateFormOf(gate.name)?.position ?? 'front'); setMode('edit'); }}
              className={`${secondary} bg-white text-slate-900`} data-testid="counter-company-fix-self">✎ {t('counterCompany.fixSelf')}</button>
            <div className="pl-2" data-company-primary-seat>
              <FacePrimary onClick={() => void run(props.onConfirm)} disabled={busy} testId="counter-company-yes">{t('counterCompany.yes')}</FacePrimary>
            </div>
          </div>
          <p className="text-center text-sm text-neutral-500">{t('counterCompany.foot')}</p>
        </>}
      />
      {padOpen && props.onChangePhone && (
        <PhonePad value={props.phone ?? ''} onChange={props.onChangePhone} titleKey="counterTablet.companySummary.phone" onClose={() => setPadOpen(false)} />
      )}
    </div>
  );
}
