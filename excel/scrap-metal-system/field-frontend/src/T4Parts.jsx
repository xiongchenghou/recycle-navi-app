import {useEffect,useRef,useState,useSyncExternalStore} from 'react';
import {fieldUpdateStore} from './fieldNewVersion.mjs';
import {PH,RX,HINT} from './T4Words.mjs';
import {PRODUCT_PH} from './T4ProductWords.mjs';
import './T4v19.css';
import './T4Screens.css';

// The three T4 screens (来場一覧・車牌・明細) follow the approved v19 draft (rev3) element for element: the same
// tags and class names (prefixed t4-), the draft's CSS copied by scripts/t4-from-draft.mjs, and the draft's own
// wording tables. These parts are shared by the screens; they hold no business state.

export const T4_LOCALES=['ja','zh','en','vi'];
const LANG_ATTR={ja:'ja',zh:'zh-CN',en:'en',vi:'vi'};
// The draft translates each Japanese text node with its tables (patterns first, then phrases in order).
export function t4Text(locale,text){
 if(locale==='ja'||!PH[locale]||typeof text!=='string')return text;
 let t=text;
 for(const [pattern,value] of RX[locale])t=t.replace(pattern,value);
 for(const [ja,value] of [...(PRODUCT_PH[locale]||[]),...PH[locale]])if(t.includes(ja))t=t.split(ja).join(value);
 return t;
}
export const t4Hint=(locale,key,...args)=>(HINT[locale]||HINT.ja)[key](...args);
export const useT4Text=locale=>text=>t4Text(locale,text);

// Root of a T4 screen: the draft's body (font 14px, background, colour) and its #stage > .inner frame.
// Overlays (keypad, dialogs, picker) are siblings of the stage, as in the draft.
export function T4Root({locale,screen,children,overlays=null,...rest}){
 return <div data-t4="" lang={LANG_ATTR[locale]||'ja'} data-t4-screen={screen} {...rest}>
  <div id="t4-stage"><div className="t4-inner">{children}</div></div>
  {overlays}
 </div>;
}

// Each language is named in itself, whatever the screen's language (大王 2026-10-12: after switching to Vietnamese a Chinese
// colleague could not find the way back when the buttons read Vietnamese). This replaces the draft's 「日 中 EN VI」. Each name
// carries its own lang (so its own font) and the group is labelled in all four languages.
const LANGS=[['ja','日本語'],['zh','中文'],['en','English'],['vi','Tiếng Việt']];
export const T4_LANG_GROUP_LABEL='言語 · 语言 · Language · Ngôn ngữ';
// On a narrow (portrait) screen only the chosen language shows (globe + its own name + ▾); the first tap opens the four,
// the second chooses. The choice is the terminal's own (FieldConnectionEntry keeps it in localStorage).
export function T4Lang({locale,onLocale}){
 const [open,setOpen]=useState(false),box=useRef(null);
 useEffect(()=>{if(!open)return undefined;const close=e=>{if(!box.current?.contains(e.target))setOpen(false);};
  document.addEventListener('click',close);return()=>document.removeEventListener('click',close);},[open]);
 const choose=(event,value)=>{
  event.stopPropagation();
  const narrow=typeof window!=='undefined'&&typeof window.matchMedia==='function'&&window.matchMedia('(max-width:820px)').matches;
  if(narrow&&!open){setOpen(true);return;}
  setOpen(false);if(value!==locale)onLocale?.(value);
 };
 return <div ref={box} className={`t4-lang${open?' t4-open':''}`} data-t4-lang="" role="group" aria-label={T4_LANG_GROUP_LABEL}>
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.6 2.7 2.6 15.3 0 18M12 3c-2.6 2.7-2.6 15.3 0 18"/></svg>
  {LANGS.map(([value,name])=><button type="button" key={value} data-lang={value} lang={LANG_ATTR[value]} className={locale===value?'t4-on':undefined} aria-pressed={locale===value} onClick={event=>choose(event,value)}>{name}</button>)}
 </div>;
}

// 車番・車牌 | 明細 with the draft's status dots. The plate tab is shown but inert while the plate-correction command
// does not exist (T4 §5.2 not built): the entry is hidden in behaviour, not drawn differently.
export function T4Seg({on,plateOk,detailOk,T,onPlate,onDetail}){
 return <div className="t4-seg">
  <button type="button" className={on==='plate'?'t4-on':undefined} data-seg="plate" disabled={!onPlate} onClick={onPlate}>{T('車番・車牌')}<span className="t4-dot" style={{background:plateOk?'#1f9d55':'#f0a400'}}/></button>
  <button type="button" className={on==='detail'?'t4-on':undefined} data-seg="detail" aria-current={on==='detail'?'page':undefined} disabled={!onDetail&&on!=='detail'} onClick={onDetail}>{T('明細')}<span className="t4-dot" style={{background:detailOk?'#1f9d55':'#c3c7d0'}}/></button>
 </div>;
}

// The draft's confirm box (.dlg): title, one line, cancel + red action.
export function T4Dialog({title,body,cancel,confirm,danger=true,data={}}){
 const box=useRef(null);
 useEffect(()=>{
  const before=document.activeElement;box.current?.querySelector('button')?.focus();
  const key=e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();cancel.onClick();}};
  window.addEventListener('keydown',key,true);
  return()=>{window.removeEventListener('keydown',key,true);if(before?.isConnected)before.focus?.();};
 },[]);
 return <div className="t4-dlg t4-on" role="presentation" onPointerDown={e=>{if(e.target===e.currentTarget)cancel.onClick();}}>
  <div className="t4-box" ref={box} role="alertdialog" aria-modal="true" aria-label={title} {...data}>
   <h3>{title}</h3>{body&&<p>{body}</p>}
   <div className="t4-row"><button type="button" data-dialog-cancel="" {...cancel.data} onClick={cancel.onClick}>{cancel.label}</button><button type="button" className={danger?'t4-danger':'t4-primary'} data-dialog-confirm="" {...confirm.data} disabled={confirm.disabled} onClick={confirm.onClick}>{confirm.label}</button></div>
  </div>
 </div>;
}

// v20: 「最新を読み込む」 🔄, top right, left of the language switch. It only runs the screen's existing read (the list on the home,
// the work on the detail); the screen stays. It turns once per tap (the draft's .spin).
export function T4Refresh({T,onRefresh}){
 const ref=useRef(null);
 const tap=()=>{const b=ref.current;if(b){b.classList.remove('t4-spin');void b.offsetWidth;b.classList.add('t4-spin');}onRefresh?.();};
 return <button ref={ref} type="button" className="t4-rf" data-refresh="" aria-label={T('最新の内容を読み込む')} onClick={tap}>
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v5h-5"/></svg>
 </button>;
}
// v20: the band under the top bar when a newer build is on the server. 「更新」 reloads the page, grey while something is on its
// way or unknown or a typed value is not yet in the journal (fieldNewVersion.mjs).
export function T4UpdateBand({T}){
 const s=useSyncExternalStore(fieldUpdateStore.subscribe,fieldUpdateStore.getSnapshot,fieldUpdateStore.getSnapshot);
 if(!s.available)return null;
 const reload=()=>{if(fieldUpdateStore.getSnapshot().blocked)return;try{window.location.reload();}catch{/* stays */}};
 return <div className="t4-upd" data-update-band="" role="status"><span className="t4-ui">⬆</span><b>{T('新しいバージョンがあります')}</b><span className="t4-us">{T('入力中の内容はこの端末に残ります')}</span>
  <button type="button" className="t4-ub" data-update-reload="" disabled={s.blocked} onClick={reload}>{T('更新')}</button></div>;
}
