import { useState } from 'react';
import { FIELD_CODE_WHERE, FIELD_ENTRY_COPY, fillName } from './fieldEntryCopy.mjs';
import { ENTRY_NAME_CHIPS, ENTRY_NAME_MAX, canSubmitEntryName } from './fieldEntryView.mjs';
import './FieldEntryScreens.css';

// 外場の平板の入場の画面（D 草稿 v1・大王 2026-10-20 点頭 ⑤⑦⑧⑨・待ち）。判断は fieldEntryView.mjs、ここは並べるだけ。

/** 黄色い枠「コードは PC で出します」。四語切替に従わない（日本語＋中文の行・固定）。full＝⑤（括弧の補足あり） */
export function FieldCodeWhere({ full = false }) {
  const w = FIELD_CODE_WHERE;
  return <div className="c-field-entry-where" data-field-code-where={full ? 'full' : 'short'} lang="ja">
    <p><b>{w.title}</b><span className="c-field-entry-zh" lang="zh-Hans">{w.titleZh}</span></p>
    <ol>{w.items.map((item, i) => <li key={i}>
      <span>{item.ja.map(([kind, text], j) => kind === 'b' ? <b key={j}>{text}</b> : <span key={j}>{text}</span>)}{full ? item.jaFull : ''}</span>
      <span className="c-field-entry-zh" lang="zh-Hans">{item.zh}{full ? item.zhFull : ''}</span>
    </li>)}</ol>
  </div>;
}

/** 見出しの帯: 「外場 · 未登録」・言語 */
export function FieldEntryHeader({ chip, localeControl }) {
  return <header className="c-field-entry-head"><span><b>外場</b> · <span data-field-entry-chip="true">{chip}</span></span>{localeControl}</header>;
}

/**
 * view: fieldEntryView の画面（unregistered / entering / waiting / choose / name / registered）
 * on: { code() ⑤→⑥, choose(choice), submitName(name), next() ⑨→先, back() }
 */
export function FieldEntryScreen({ view, locale = 'ja', localeControl, busy = false, on, hidden = false }) {
  const t = FIELD_ENTRY_COPY[locale] || FIELD_ENTRY_COPY.ja;
  const lang = locale === 'zh' ? 'zh-Hans' : locale;
  const chip = view.kind === 'unregistered' ? t.chipUnregistered : view.kind === 'registered' ? t.chipRegistered
    : view.kind === 'choose' || view.kind === 'name' ? t.chipRegister : t.chipNotConnected;
  return <section className="c-field-entry" hidden={hidden} lang={lang} data-field-entry={view.kind}>
    <FieldEntryHeader chip={chip} localeControl={localeControl}/>
    <div className="c-field-entry-body">{body(view, t, busy, on)}</div>
  </section>;
}

function body(view, t, busy, on) {
  switch (view.kind) {
    case 'unregistered': return <>
      <div className="c-field-entry-icon" aria-hidden="true">🔒</div>
      <h1>{t.unregTitle}</h1><p className="c-field-entry-sub">{t.unregSub}</p>
      <button type="button" className="c-field-entry-primary" data-entry-to-code="true" onClick={() => on.code()}>{t.unregButton}</button>
      <FieldCodeWhere full/>
    </>;
    case 'entering': return <><h1 role="status">{view.retrying ? t.enteringRetry : t.entering}</h1></>;
    case 'waiting': return <>
      <h1>{t.waitingTitle}</h1>
      {view.name && <p className="c-field-entry-sub" data-entry-waiting-name="true">{fillName(view.retry.kind === 'today' ? t.waitingToday : t.waitingRegistered, view.name)}</p>}
      <p className="c-field-entry-sub">{t.waitingNote}</p>
    </>;
    case 'choose': return <>
      <h1>{t.chooseTitle}</h1>
      <div className="c-field-entry-choices">
        <button type="button" className="c-field-entry-choice c-field-entry-choice-main" data-entry-choose="REGISTER" disabled={busy} onClick={() => on.choose('REGISTER')}>
          {t.chooseRegister}<small>{t.chooseRegisterSub}</small></button>
        <button type="button" className="c-field-entry-choice" data-entry-choose="TODAY" disabled={busy} onClick={() => on.choose('TODAY')}>
          {t.chooseToday}<small>{t.chooseTodaySub}</small></button>
      </div>
      {on.back && <button type="button" className="c-field-entry-back" onClick={() => on.back()}>{t.back}</button>}
    </>;
    case 'name': return <NameForm view={view} t={t} busy={busy} on={on}/>;
    case 'registered': return <>
      <div className="c-field-entry-ok" aria-hidden="true">✓</div>
      <h1 role="status">{fillName(t.registeredTitle, view.name)}</h1>
      <p className="c-field-entry-warn" data-entry-home-icon="true">{t.registeredWarn}</p>
      <button type="button" className="c-field-entry-primary" data-entry-next="true" onClick={() => on.next()}>{t.next}</button>
    </>;
    default: return null;
  }
}

function NameForm({ view, t, busy, on }) {
  const [name, setName] = useState('');
  const today = view.choice === 'TODAY';
  const notice = view.notice === 'taken' ? t.nameTaken : view.notice === 'invalid' ? t.nameInvalid : view.notice === 'todayOnly' ? t.todayOnlyCode : '';
  const can = canSubmitEntryName(name) && !busy;
  return <form className="c-field-entry-name" onSubmit={event => { event.preventDefault(); if (can) on.submitName(name); }}>
    <h1><label htmlFor="field-entry-name">{today ? t.nameTodayTitle : t.nameTitle}</label></h1>
    <input id="field-entry-name" type="text" autoComplete="off" spellCheck={false} maxLength={ENTRY_NAME_MAX * 2} value={name}
      onChange={event => setName(event.target.value)} readOnly={busy} aria-invalid={Boolean(notice)}/>
    {!today && <div className="c-field-entry-chips">{ENTRY_NAME_CHIPS.map(chip =>
      <button type="button" key={chip} data-entry-name-chip={chip} disabled={busy} onClick={() => setName(chip)}>{chip}</button>)}</div>}
    <button type="submit" className="c-field-entry-primary" data-entry-name-submit="true" disabled={!can}>{busy ? t.sending : today ? t.nameToday : t.nameRegister}</button>
    <p className="c-field-entry-sub">{t.nameNote}</p>
    {notice && <p className="c-field-entry-error" role="alert" data-entry-name-notice={view.notice}>{notice}</p>}
    {on.back && <button type="button" className="c-field-entry-back" disabled={busy} onClick={() => on.back()}>{t.back}</button>}
  </form>;
}
