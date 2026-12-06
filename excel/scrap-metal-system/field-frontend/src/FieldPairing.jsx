import { useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { createFieldPairingState, validPairingCode } from './fieldPairingState.mjs';
import { Keypad } from './ui/Keypad.jsx';
import { FieldCodeWhere } from './FieldEntryScreens.jsx';
import { FIELD_ENTRY_COPY } from './fieldEntryCopy.mjs';
import './FieldPairing.css';

const copy={
  ja:{title:'外場に接続',code:'6桁の接続コード',hint:'内場で発行した6桁の数字を入力してください。',pair:'接続する',pending:'接続しています…',paired:'外場に接続済み',leave:'接続を終了',leaving:'接続を終了しています…',close:'作業に戻る',invalid:'6桁の数字で入力してください。',failed:'接続できませんでした。もう一度お試しください。',leaveFailed:'接続を終了できたか、まだ確認できていません。もう一度押してください。',language:'言語',refused:'コードが受け付けられませんでした。コードを確認するか、事務所で新しいコードを受け取ってください。'},
  zh:{title:'连接外场',code:'六位连接码',hint:'请输入内场发放的六位数字。',pair:'连接',pending:'正在连接…',paired:'已连接外场',leave:'结束连接',leaving:'正在结束连接…',close:'返回作业',invalid:'请输入 6 位数字。',failed:'没能连接上。请再试一次。',leaveFailed:'连接是否已结束，还没能确认。请再点一次。',language:'语言',refused:'连接码未被接受。请核对连接码，或到办公室领取新的连接码。'},
  en:{title:'Connect to field work',code:'Six-digit connection code',hint:'Enter the six-digit code issued by the office.',pair:'Connect',pending:'Connecting…',paired:'Connected to field work',leave:'End connection',leaving:'Ending the connection…',close:'Return to work',invalid:'Enter the 6-digit number.',failed:'Could not connect. Please try again.',leaveFailed:'We can’t yet confirm that the connection ended. Press it again.',language:'Language',refused:'The code was not accepted. Check the code, or get a new one at the office.'},
  vi:{title:'Kết nối khu vực hiện trường',code:'Mã kết nối gồm sáu chữ số',hint:'Nhập mã sáu chữ số do văn phòng cấp.',pair:'Kết nối',pending:'Đang kết nối…',paired:'Đã kết nối khu vực hiện trường',leave:'Kết thúc kết nối',leaving:'Đang kết thúc kết nối…',close:'Quay lại công việc',invalid:'Hãy nhập đủ 6 chữ số.',failed:'Không kết nối được. Hãy thử lại.',leaveFailed:'Chưa xác nhận được kết nối đã kết thúc. Hãy bấm lại.',language:'Ngôn ngữ',refused:'Mã không được chấp nhận. Hãy kiểm tra lại mã hoặc nhận mã mới tại văn phòng.'},
};

// Parent keeps this component mounted while hidden and owns every work draft.
// onPair(code) -> {status:'paired'}, onLeave() -> {status:'left'} only after a validated receipt.
// onPair may also answer {status:'entry'}: the device-registration entry took the code to its own page (⑦ choose etc.).
// entry (D 草稿 v1 ⑥・大王 10-20): the page says where the code comes from (the fixed ja+zh yellow box), a notice the parent
// knows (ended = the shift closed / this device was removed, todayOnly = not a registration code), and for a registered device
// whose connection was ended by hand, one button to come back in with its key (onReconnect).
export function FieldPairing({onPair,onLeave,locale='ja',onLocaleChange,localeControl,onClose,hidden=false,invalidationSignal,entry=false,notice=null,onReconnect=null}) {
  const callbacks=useRef({onPair,onLeave}); callbacks.current={onPair,onLeave};
  const controller=useMemo(()=>createFieldPairingState({onPair:code=>callbacks.current.onPair(code),onLeave:()=>callbacks.current.onLeave()}),[]);
  const previousSignal=useRef(invalidationSignal);
  // Parent changes this local signal when its trusted adapter invalidates the session.
  // Language/visibility changes alone are not session invalidations.
  useLayoutEffect(()=>{
    if(!Object.is(previousSignal.current,invalidationSignal)){
      previousSignal.current=invalidationSignal;
      controller.invalidate();
    }
  },[controller,invalidationSignal]);
  const state=useSyncExternalStore(controller.subscribe,controller.getSnapshot,controller.getSnapshot);
  const t=copy[locale]||copy.ja;
  const et=FIELD_ENTRY_COPY[locale]||FIELD_ENTRY_COPY.ja;
  const noticeText=!entry||state.error||state.code?'':notice==='ended'?et.ended:notice==='todayOnly'?et.todayOnlyCode:notice==='bad'||notice==='locked'?t.refused:notice==='unknown'?t.failed:'';
  const error=state.error==='invalid-code'?t.invalid:state.error==='leave-failed'?t.leaveFailed:state.error==='pair-refused'?t.refused:state.error?t.failed:noticeText;
  return <section className={`c-field-pairing${entry?' c-field-pairing-entry':''}`} hidden={hidden} lang={locale==='zh'?'zh-Hans':locale} aria-labelledby="field-pairing-title">
    <header><button type="button" onClick={onClose} disabled={Boolean(state.busy)||!onClose}>{t.close}</button><h1 id="field-pairing-title">{entry?<><b>外場</b> · {et.chipNotConnected}</>:t.title}</h1>
      {localeControl??<label>{t.language}<select value={locale} onChange={event=>onLocaleChange?.(event.target.value)} disabled={!onLocaleChange}>
        <option value="ja">日本語</option><option value="zh">中文</option><option value="en">English</option><option value="vi">Tiếng Việt</option>
      </select></label>}
    </header>
    <div className="c-field-pairing-card">
      {state.status==='paired'?<><p className="c-field-pairing-status" role="status">{t.paired}</p><button type="button" className="c-field-pairing-primary" disabled={Boolean(state.busy)} onClick={()=>controller.leave()}>{state.busy==='leave'?t.leaving:t.leave}</button></>:<form onSubmit={event=>{event.preventDefault();controller.pair();}}>
        <label htmlFor="field-pairing-code">{entry?et.codeTitle:t.code}</label><p id="field-pairing-hint">{entry?et.codeLead:t.hint}</p>
        <input id="field-pairing-code" type="text" inputMode="none" autoComplete="off" spellCheck={false} value={state.code} onChange={event=>controller.setCode(event.target.value)} readOnly={Boolean(state.busy)} aria-invalid={Boolean(error)} aria-describedby={`field-pairing-hint${error?' field-pairing-error':''}`} />
        <Keypad decimal={false} locale={locale} disabled={Boolean(state.busy)} onKey={key=>{if(state.code.length<6)controller.setCode(state.code+key);}} onClear={()=>controller.setCode('')} onBackspace={()=>controller.setCode(state.code.slice(0,-1))}/>
        <button className="c-field-pairing-primary" type="submit" disabled={Boolean(state.busy)||!validPairingCode(state.code)}>{state.status==='pending'?t.pending:t.pair}</button>
        {entry&&onReconnect&&<button type="button" className="c-field-pairing-reconnect" data-entry-reconnect="true" disabled={Boolean(state.busy)} onClick={onReconnect}>{et.reconnect}</button>}
        {entry&&<FieldCodeWhere/>}
      </form>}
      {error&&<p id="field-pairing-error" className="c-field-pairing-error" role="alert">{error}</p>}
    </div>
  </section>;
}
