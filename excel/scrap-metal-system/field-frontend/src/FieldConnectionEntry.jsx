import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createFieldRestoreTrigger } from './fieldRestoreTrigger.mjs';
import { FieldPairing } from './FieldPairing.jsx';
import { FieldConnectedHome } from './FieldConnectedHome.jsx';
import { FieldArrivalEntry } from './FieldArrivalEntry.jsx';
import { useListReachability } from './listReachability.mjs';
import { createPlateDraft, samePlate } from './fieldPlateDraft.mjs';
import { FieldWorkPending } from './FieldWorkPending.jsx';
import { createFieldLiveBindings } from './fieldLiveBindings.mjs';
import { liveNotice } from './fieldLivePresentation.mjs';
import './FieldConnectionEntry.css';
import { leaveConnection } from './leaveConnection.mjs';
import {FieldLiveConnected} from './FieldLiveConnected.jsx';
import { createFieldFullscreen } from './fieldFullscreen.mjs';
import { watchNewVersion, fieldUpdateStore } from './fieldNewVersion.mjs';
import { createFieldEntryFlow } from './fieldEntryFlow.mjs';
import { FieldEntryScreen } from './FieldEntryScreens.jsx';
import { FIELD_ENTRY_COPY } from './fieldEntryCopy.mjs';
export {createFieldLiveBindings} from './fieldLiveBindings.mjs';

const copy={
  ja:{menu:'メニュー',exitMenu:'この接続を終了',pairingUnknown:'送ったコードが届いたか、まだ確認できていません。もう一度は送らないでください。つながらないときは、接続をやめて新しいコードでやり直せます。',abandonPairing:'接続をやめる…',abandonPairingTitle:'接続をやめますか？',abandonPairingB1:'送ったコードがサーバーに届いている可能性があります。その場合、使われない端末がサーバーに残ることがあります。',abandonPairingB2:'やめたあとは、事務所で新しいコードを受け取って、もう一度つなげます。',abandonRunPairing:'接続をやめる',abandonCancelPairing:'戻る',pairingAbandoned:'前の接続はやめました。新しいコードで、もう一度つないでください。',retryRestore:'結果を確認',demo:'本機の模擬デモ',waiting:'いまは作業を始められません。',paired:'接続できました。いまは作業を始められません。',unavailable:'準備中です。',language:'言語',qualificationFailed:'前の接続が切れました。「この接続を終了」を押して、新しいコードを入れ直してください。',leaveFailed:'接続を終了できたか、まだ確認できていません。もう一度［この接続を終了］を押してください。',exit:'この接続を終了',retryExit:'もう一度接続を終了',leaving:'接続を終了しています…'},
  zh:{menu:'菜单',exitMenu:'结束此连接',pairingUnknown:'发出的连接码是否送达尚未确认。请不要再发一次。连不上时，可以放弃这次连接，用新的连接码重来。',abandonPairing:'放弃这次连接…',abandonPairingTitle:'放弃这次连接？',abandonPairingB1:'发出的连接码可能已经到达服务器。这种情况下，服务器上可能留下没人使用的终端。',abandonPairingB2:'放弃后，请在办公室领取新的连接码，重新连接。',abandonRunPairing:'放弃连接',abandonCancelPairing:'返回',pairingAbandoned:'已放弃之前的连接。请用新的连接码重新连接。',retryRestore:'确认结果',demo:'本机模拟演示',waiting:'现在还不能开始作业。',paired:'已连接。现在还不能开始作业。',unavailable:'准备中。',language:'语言',qualificationFailed:'之前的连接已经断开。请按「结束此连接」，再输入新的连接码。',leaveFailed:'连接是否已结束，还没能确认。请再点一次「结束此连接」。',exit:'结束此连接',retryExit:'再次结束连接',leaving:'正在结束连接…'},
  en:{menu:'Menu',exitMenu:'End this connection',pairingUnknown:'It is not yet confirmed whether the code you sent arrived. Do not send it again. If it will not connect, abandon this pairing and start again with a new code.',abandonPairing:'Abandon this pairing…',abandonPairingTitle:'Abandon this pairing?',abandonPairingB1:'The code may have reached the server. In that case an unused terminal may remain on the server.',abandonPairingB2:'After abandoning, get a new code at the office and connect again.',abandonRunPairing:'Abandon pairing',abandonCancelPairing:'Back',pairingAbandoned:'The previous pairing was abandoned. Connect again with a new code.',retryRestore:'Check result',demo:'Local simulated demo',waiting:'Work can’t be started right now.',paired:'Connected. Work can’t be started right now.',unavailable:'Getting ready.',language:'Language',qualificationFailed:'The earlier connection has ended. Press “End this connection”, then enter a new code.',leaveFailed:'We can’t yet confirm that the connection ended. Press "End this connection" again.',exit:'End this connection',retryExit:'End the connection again',leaving:'Ending the connection…'},
  vi:{menu:'Menu',exitMenu:'Kết thúc kết nối này',pairingUnknown:'Chưa xác nhận mã đã gửi có đến nơi không. Đừng gửi lại. Nếu không kết nối được, hãy bỏ lần ghép nối này và làm lại bằng mã mới.',abandonPairing:'Bỏ lần ghép nối này…',abandonPairingTitle:'Bỏ lần ghép nối này?',abandonPairingB1:'Mã có thể đã đến máy chủ. Khi đó máy chủ có thể còn một thiết bị không dùng.',abandonPairingB2:'Sau khi bỏ, hãy nhận mã mới tại văn phòng và kết nối lại.',abandonRunPairing:'Bỏ ghép nối',abandonCancelPairing:'Quay lại',pairingAbandoned:'Đã bỏ lần ghép nối trước. Hãy kết nối lại bằng mã mới.',retryRestore:'Kiểm tra kết quả',demo:'Bản mô phỏng trên máy',waiting:'Hiện chưa thể bắt đầu công việc.',paired:'Đã kết nối. Hiện chưa thể bắt đầu công việc.',unavailable:'Đang chuẩn bị.',language:'Ngôn ngữ',qualificationFailed:'Kết nối trước đã bị ngắt. Hãy bấm “Kết thúc kết nối này”, rồi nhập mã mới.',leaveFailed:'Chưa xác nhận được kết nối đã kết thúc hay chưa. Hãy bấm "Kết thúc kết nối này" lần nữa.',exit:'Kết thúc kết nối này',retryExit:'Kết thúc kết nối lần nữa',leaving:'Đang kết thúc kết nối…'},
};
const languages=['ja','zh','en','vi'];
const languageNames={ja:'日本語',zh:'中文',en:'English',vi:'Tiếng Việt'};
const localeStorageKey='jinwa-field-locale-v1';
const exitCopy={
  ja:{title:'この接続を終了しますか？',body:'この端末の接続を切ります。作業は終了しません。',cancel:'キャンセル'},
  zh:{title:'结束此连接？',body:'这会断开本终端的连接。不会结束当前作业。',cancel:'取消'},
  en:{title:'End this connection?',body:'This disconnects this terminal. It does not end the current work.',cancel:'Cancel'},
  vi:{title:'Kết thúc kết nối này?',body:'Thao tác này ngắt kết nối thiết bị này. Công việc hiện tại không kết thúc.',cancel:'Hủy'},
};
const fullscreenCopy={
  ja:{enter:'全画面にする',exit:'全画面を終了',unsupported:'このブラウザーでは全画面にできません。作業は続けられます。',failed:'全画面の切り替えができませんでした。作業は続けられます。'},
  zh:{enter:'进入全屏',exit:'退出全屏',unsupported:'此浏览器不支持全屏，可以继续作业。',failed:'未能切换全屏，可以继续作业。'},
  en:{enter:'Enter fullscreen',exit:'Exit fullscreen',unsupported:'This browser does not support fullscreen. You can keep working.',failed:'Could not switch fullscreen. You can keep working.'},
  vi:{enter:'Mở toàn màn hình',exit:'Thoát toàn màn hình',unsupported:'Trình duyệt này không hỗ trợ toàn màn hình. Bạn vẫn có thể làm việc.',failed:'Không thể đổi chế độ toàn màn hình. Bạn vẫn có thể làm việc.'},
};
function FullscreenAction({controller,state,locale}){
  const t=fullscreenCopy[locale]||fullscreenCopy.ja;
  return <div className="c-field-fullscreen-control">
    <button type="button" className="c-field-fullscreen-button" data-field-fullscreen="true" aria-pressed={state.active}
      disabled={state.pending||(!state.supported&&!state.active)} title={!state.supported&&!state.active?t.unsupported:undefined}
      onClick={()=>{controller.toggle();}}>{state.active?t.exit:t.enter}</button>
    {state.error&&<p role="status" className="c-field-fullscreen-note">{state.error==='unsupported'?t.unsupported:t.failed}</p>}
  </div>;
}
const newBusyCopy={ja:'送信中です。数秒お待ちください。',zh:'正在发送，请等几秒钟。',en:'Sending. Please wait a few seconds.',vi:'Đang gửi. Vui lòng đợi vài giây.'};
const restoreFailedCopy={ja:'この端末に残した計量の下書きを読み戻せませんでした。この作業では入力できません。',zh:'未能读回本机留下的称量稿，本作业暂不能输入。',en:'Could not read back the weighing drafts kept on this device. This work cannot take input.',vi:'Không đọc lại được bản nháp cân lưu trên thiết bị này. Không thể nhập cho công việc này.'};
const readingCopy={
 ja:{drafts:'本機の計量下書き',add:'次の計量を入力',missingItem:'品目未選択',missingWeight:'重量未入力',start:'重量を先に入力',later:'同じ計量に商品を選択できます。品目未選択のまま計量を完了することはできません。',conflict:'扣重を入力した計量は、個数単位の商品には変更できません。原入力を保持しています。',failed:'操作を確認できません。原入力を保持し、計量の状態を確認してください。'},
 zh:{drafts:'本机称量草稿',add:'新增一笔称量',missingItem:'未选品目',missingWeight:'未录重量',start:'先录重量',later:'可在商品目录给同一笔补选品目；未选品目不能完成称量。',conflict:'已有扣重的称量不能改成计数品目，原输入已保留。',failed:'操作未能确认，原输入保留，请查看本笔称量状态。'},
 en:{drafts:'Local drafts',add:'Add another reading',missingItem:'Item not selected',missingWeight:'Weight not entered',start:'Enter weight first',later:'Choose a catalog item for this same reading. An item is required before completing the reading.',conflict:'A reading with a deduction cannot use a counting item. Original input is retained.',failed:'Operation could not be confirmed. Original input is retained; check this reading’s status.'},
 vi:{drafts:'Bản nháp cân trên máy',add:'Thêm một lần cân',missingItem:'Chưa chọn mặt hàng',missingWeight:'Chưa nhập trọng lượng',start:'Nhập trọng lượng trước',later:'Chọn mặt hàng cho cùng lần cân trong danh mục. Phải chọn mặt hàng trước khi hoàn tất.',conflict:'Lần cân có khấu trừ không thể dùng mặt hàng tính theo số lượng. Giữ nguyên dữ liệu nhập.',failed:'Chưa xác nhận thao tác. Giữ nguyên dữ liệu nhập; kiểm tra trạng thái lần cân này.'},
};
const emptyReading=Object.freeze({status:'idle',lineId:null,pendingCount:0});
const emptyDrafts=Object.freeze([]);
const usable=session=>session && ['pair','leave','getSnapshot','subscribe'].every(key=>typeof session[key]==='function');
function Language({locale,onChange,t}){
  return <fieldset className="c-field-connection-languages" data-connection-languages="true"><legend>{t.language}</legend>
    <div>{languages.map(value=><button type="button" key={value} data-field-language={value}
      aria-pressed={locale===value} onClick={()=>onChange(value)}>{languageNames[value]}</button>)}</div>
  </fieldset>;
}
// 作業中に一覧が後端へ届かなくなったら、班次が閉じた・外された（資格が 401）かを確かめる間隔（届かない間だけ）
const UNREACHABLE_CHECK_MS=30_000;
const noFlowStore=Object.freeze({subscribe:()=>()=>{},getSnapshot:()=>null});
function ConnectedWork({controller,workConnection,session,locale,onLocale,menus=null,showIds,onUnreachable=null}){
  const work=useSyncExternalStore(listener=>controller.subscribe(listener),()=>controller.getSnapshot(),()=>controller.getSnapshot());
  // Behaviour only: once this work is ready, bring back the readings journalled on this device (once per work).
  const [restoreFailed,setRestoreFailed]=useState(false);
  const [view,setView]=useState('home');
  const livePage=useState('detail');
  const resetLivePage=livePage[1];
  useEffect(()=>{resetLivePage('detail');},[work.workId,resetLivePage]);
  // A work that becomes known (created here or opened from the home) is shown; going back to the home keeps it.
  useEffect(()=>{if(work.workId!==null)setView('work');},[work.workId]);
  // A work that was on screen and is then cleared (新しい来場 in its title bar) leaves for the one-screen arrival entry, never an old page.
  useEffect(()=>{if(work.workId===null&&work.status==='idle')setView(v=>v==='work'?'create':v);},[work.workId,work.status]);
  const [restoreTrigger]=useState(()=>createFieldRestoreTrigger({restoreReadings:()=>workConnection.isDurable?.()?workConnection.restoreReadings():undefined,
    onError:()=>setRestoreFailed(true),onSuccess:()=>setRestoreFailed(false)}));
  useEffect(()=>{restoreTrigger(work);},[work,restoreTrigger]);
  useEffect(()=>{if(work.workId===null)setRestoreFailed(false);},[work.workId]);
  // The give-up policy has a time condition; nothing else changes when it is met, so re-evaluate now and then.
  const [,setClockTick]=useState(0);
  useEffect(()=>{const id=setInterval(()=>setClockTick(n=>n+1),15000);return()=>clearInterval(id);},[]);
  // A create whose answer was lost before a reload is brought back from the journal (and queried, never re-sent).
  useEffect(()=>{
    if(!workConnection.isDurable?.())return;
    Promise.resolve(workConnection.restoreCreate?.()).catch(()=>setRestoreFailed(true));
  },[workConnection]);
  const reading=useSyncExternalStore(listener=>workConnection.subscribeReadings?.(listener)||(()=>{}),
    ()=>workConnection.getReadingController?.()||null,()=>workConnection.getReadingController?.()||null);
  const raw=useSyncExternalStore(listener=>reading?.subscribe(listener)||(()=>{}),
    ()=>reading?.getSnapshot()||emptyReading,()=>reading?.getSnapshot()||emptyReading);
  const drafts=useSyncExternalStore(listener=>workConnection.subscribeReadings?.(listener)||(()=>{}),
    ()=>workConnection.getReadingDrafts?.()||emptyDrafts,()=>workConnection.getReadingDrafts?.()||emptyDrafts);
  const removal=useSyncExternalStore(listener=>workConnection.subscribeReadings?.(listener)||(()=>{}),
    ()=>workConnection.getRemovalController?.()||null,()=>workConnection.getRemovalController?.()||null);
  const removalState=useSyncExternalStore(listener=>removal?.subscribe(listener)||(()=>{}),
    ()=>removal?.getSnapshot()||emptyReading,()=>removal?.getSnapshot()||emptyReading);
  const submit=useSyncExternalStore(listener=>workConnection.subscribeReadings?.(listener)||(()=>{}),
    ()=>workConnection.getSubmitController?.()||null,()=>workConnection.getSubmitController?.()||null);
  const submitState=useSyncExternalStore(listener=>submit?.subscribe(listener)||(()=>{}),
    ()=>submit?.getSnapshot()||emptyReading,()=>submit?.getSnapshot()||emptyReading);
  const removing=!!removal?.hasPending();
  // 「更新」 (reload for a newer build) waits while anything is on its way or unknown: a reading not yet settled in the journal /
  // on the server, a send / plate / delete request, a create.
  const updateBlocked=drafts.some(row=>row.controller.hasPending()||['unknown','creating','recording','syncing'].includes(row.state.status))||
    !!reading?.hasPending?.()||['unknown','creating','recording','syncing'].includes(raw.status)||['sending','unknown','blocked'].includes(submitState.status)||
    removing||['creating','create-unknown'].includes(work.status);
  useEffect(()=>{fieldUpdateStore.setBlocked('work',updateBlocked);},[updateBlocked]);
  useEffect(()=>()=>fieldUpdateStore.setBlocked('work',false),[]);
  const catalog=workConnection.getCatalogController?.();
  const workList=workConnection.getWorkListController?.();
  // 新しい来場・車牌の補改の画面も、切れたら書かない（大王 10-19：その車は内場が伝票を作る）。補改は明細と同じく読めない間も切れている扱い。
  // 一覧と新しい来場は同じ「後端に届くか」を共有する: 後端が答えるまで切れたまま（Wi-Fi が戻っただけでは戻さない・#993 Codex P1）、
  // 新しい来場の画面でも一覧の読み直しで後端を確かめる（Wi-Fi はあるが後端に届かないときも作らせない・#993 Codex P1）
  const listReach=useListReachability(workList||null,{active:view==='home'||view==='create'});
  const browserOffline=listReach.browserOffline;
  // Wi-Fi はあるのに後端に届かない: 班次が閉じた・この端末が外された（大王 10-20 草稿 v1）なら入場の画面へ。網が落ちただけなら何もしない
  const backendUnreachable=listReach.offline&&!browserOffline;
  useEffect(()=>{
    if(!backendUnreachable||!onUnreachable)return undefined;
    onUnreachable();
    const id=setInterval(()=>onUnreachable(),UNREACHABLE_CHECK_MS);
    return()=>clearInterval(id);
  },[backendUnreachable,onUnreachable]);
  const discardControllerFactory=useCallback(summary=>workConnection.getDiscardController?.(summary),[workConnection]);
  // "In flight": a request on the way or an answer nobody knows. A plain unrecorded draft is NOT in flight: it is journalled and waits on its bubble.
  const inFlight=s=>['unknown','recording','creating'].includes(s?.status);
  const unfinished=(!!raw.lineId&&(inFlight(raw)||reading.hasPending())) ||
    drafts.some(row=>inFlight(row.state)||row.controller.hasPending());
  const rc=readingCopy[locale]||readingCopy.ja;
  const openDisabled=unfinished||removing||['creating','loading','create-unknown'].includes(work.status);
  // The live screen needs a ready work with its verified view. The poller's background re-reads keep the work ready (see
  // fieldWorkController.refresh({background})), so it no longer drops out of the live screen every second.
  const compact=!!reading&&typeof workConnection.getReadingDrafts==='function'&&
    (work.status==='ready'||(work.status==='loading'&&!!work.view))&&work.view?.workId===work.workId;
  const restoreNotice=restoreFailed&&<p className="c-field-work-warning" role="alert" data-restore-failed="true">{restoreFailedCopy[locale]||restoreFailedCopy.ja}</p>;
  const forced=['creating','create-unknown'].includes(work.status);
  // While the visit is being created (and its first view read) the plate page stays on screen with its button busy, never a blank line.
  const [arrivalHold,setArrivalHold]=useState(false);
  useEffect(()=>{if(work.status==='creating')setArrivalHold(true);else if(work.status!=='loading')setArrivalHold(false);},[work.status]);
  // Keep only the UI's new-arrival intent through an unknown result and its original-key query.
  // A known identity whose first read failed also waits for its verified view; opening another work clears the intent.
  const arrivalIntent=useRef(null);
  useEffect(()=>{
    if(['creating','create-unknown'].includes(work.status))arrivalIntent.current={workId:null};
    const intent=arrivalIntent.current;
    if(!intent)return;
    if(work.status==='idle'||work.status==='error'&&work.workId===null){arrivalIntent.current=null;return;}
    if(work.workId===null)return;
    if(intent.workId===null)intent.workId=work.workId;
    if(intent.workId!==work.workId){arrivalIntent.current=null;return;}
    if(work.status!=='ready')return;
    arrivalIntent.current=null;
    if(workList){setFlashVisitId(work.workId);setView('home');try{Promise.resolve(workList.loadFirst()).catch(()=>{});}catch{/* the list shows its own failure */}}
  },[work.status,work.workId,workList]);
  // Only a work created in this session opens straight on ② 品目; an existing work (list, reload) opens on its detail.
  const [createdId,setCreatedId]=useState(null);
  const [flashVisitId,setFlashVisitId]=useState(null);
  useEffect(()=>{if(!flashVisitId)return;const timer=setTimeout(()=>setFlashVisitId(null),1800);return()=>clearTimeout(timer);},[flashVisitId]);
  // 「新しい来場」 refused for a moment (a request is on its way): one plain sentence, the person stays where they are.
  const [busyNote,setBusyNote]=useState(false);
  useEffect(()=>{if(!busyNote)return undefined;const id=setTimeout(()=>setBusyNote(false),5000);return ()=>clearTimeout(id);},[busyNote]);
  useEffect(()=>{if((arrivalHold||work.status==='creating')&&work.workId!==null)setCreatedId(work.workId);},[arrivalHold,work.status,work.workId]);
  // v19 sends from the detail page only; no car offers 内場へ any more, so the detail never opens the question by itself.
  const [autoSend,setAutoSend]=useState(false);
  const openFromHome=async summary=>{
    if(summary.workId!==work.workId&&typeof controller.openWork==='function')await controller.openWork(summary);
    setView('work');
  };
  // 補改車牌: the visit's plate as last read, the local draft while the plate page is open, and a "send again" reminder for a
  // visit that had been sent before its plate changed (the server puts its field part back to weighing).
  const heldPlate=work.view?.workId===work.workId?work.view.kernel.result.summary.plate:null;
  const [plateDraft,setPlateDraft]=useState(null);
  const [resendFor,setResendFor]=useState(null);
  useEffect(()=>{if(resendFor&&(resendFor!==work.workId||workConnection.getSubmitController?.()?.getSnapshot().status==='sent'))setResendFor(null);});
  const openPlate=()=>{if(!heldPlate)return;setPlateDraft(createPlateDraft(heldPlate));setView('amend');};
  const savePlate=async plate=>{
    const now=controller.getSnapshot(),held=now.view?.workId===now.workId?now.view.kernel.result.summary.plate:null;
    if(!held||now.workId!==work.workId)return {ok:false,code:'FIELD_SUBMIT_UNAVAILABLE'};
    if(samePlate(held,plate))return {ok:true,changed:false};
    const wasSent=workConnection.isWorkSent?.(now.workId)===true;
    if(typeof workConnection.amendPlate!=='function')return {ok:false,code:'FIELD_SUBMIT_UNAVAILABLE'};
    try{
      await workConnection.amendPlate(plate);if(wasSent)setResendFor(now.workId);
      // The home cards read the list: read it again so the card shows the corrected plate.
      if(workList){try{Promise.resolve(workList.loadFirst()).catch(()=>{});}catch{/* the list shows its own failure */}}
      return {ok:true,changed:true};
    }
    catch(error){
      // Not known whether it arrived: never sent again from here; the detail page offers 結果を確認 (the existing recovery).
      if(error?.code==='FIELD_SUBMIT_UNKNOWN'){if(wasSent)setResendFor(now.workId);return {ok:true,unknown:true};}
      return {ok:false,code:typeof error?.code==='string'?error.code:'FIELD_SUBMIT_UNAVAILABLE'};
    }
  };
  const returnHome=()=>{
    // A verified live view may be newer than the cached list. Advance the card's read floor
    // before returning, so it cannot briefly claim the old weighing state after a send.
    const current=controller.getSnapshot();
    if(workConnection.getController()===controller&&current.status==='ready'&&current.view?.workId===current.workId){
      const summary=current.view.kernel.result.summary;
      try{Promise.resolve(workConnection.getWorkCardStatusController?.()?.load([summary])).catch(()=>{});}catch{/* the receiver publishes its retry state */}
    }
    setAutoSend(false);setView('home');
  };
  // The visit on screen was ended elsewhere (PC / an administrator: its view turns final): say so on the list and go back there,
  // instead of leaving the person on a detail page that can no longer take anything.
  const [endedVisit,setEndedVisit]=useState(null);
  const endedLifecycle=work.view?.workId===work.workId?work.view.kernel.result.state.lifecycle:null;
  useEffect(()=>{
    if(endedLifecycle!=='final'||!['work','amend'].includes(view)||!workList)return;
    setEndedVisit({workId:work.workId,number:work.view.kernel.result.summary.plate?.number??'',at:Date.now()});
    returnHome();
  },[endedLifecycle,view,work.workId]);
  if(workList&&view==='home'&&!forced)return <>
    {restoreNotice}
    {busyNote&&<p className="c-field-work-warning" role="status" data-new-busy="true">{(newBusyCopy[locale]||newBusyCopy.ja)}</p>}
    <FieldConnectedHome endedVisit={endedVisit} onEndedSeen={()=>setEndedVisit(null)} discardControllerFactory={typeof workConnection.getDiscardController==='function'?discardControllerFactory:undefined} discardStorage={workConnection.getDiscardStorage?.()} flashVisitId={flashVisitId} shiftMode={session.getShiftMode?.()||null} controller={workList} reachability={listReach} locale={locale} onLocale={onLocale} menu={menus?.t4||null} onOpenWork={openFromHome} openDisabled={openDisabled} currentWorkId={work.workId} pendingSubmitWorkId={submit?.hasPending()?work.workId:null}
      onCreate={()=>{
        // 「新しい来場」 always opens the plate page; unfinished works stay reachable from their own bubbles (their drafts are journalled).
        // The work layer refuses to leave a work while a reading is unrecorded or still in flight (FIELD_WORK_BUSY): only then does the
        // person land back on that work (its own bubble) instead of the plate page. In every other case the plate page opens.
        if(work.workId!==null&&typeof controller.newWork==='function'){try{controller.newWork();}catch{setBusyNote(true);return;}}
        setView('create');
      }}/>
  </>;
  // 補改車牌 (T4 §3.4): the plate page in correction mode, over a local draft of this visit's plate. Saving sends amendPlate only
  // when something changed; a refusal stays on the plate page; an unknown answer goes to the detail, where the existing
  // 結果を確認 recovery takes it.
  if(view==='amend'&&compact&&!forced&&plateDraft)return <>
    {restoreNotice}
    <FieldArrivalEntry key={work.workId} controller={plateDraft} locale={locale} onLocale={onLocale} offline={browserOffline||work.readFailed===true}
      amend={{number:heldPlate?.number??'',plateOk:!!(heldPlate?.region&&heldPlate?.class&&heldPlate?.kana),detailOk:drafts.length>0||Object.keys(work.view.kernel.result.state.lines||{}).length>0,
        save:savePlate,onDetail:()=>setView('work'),onHome:workList?returnHome:()=>setView('work')}}/>
  </>;
  if(compact&&!forced&&view!=='create'&&view!=='amend')return <>
    {restoreNotice}
    <FieldLiveConnected {...{session,work,reading,raw,drafts,removal,removalState,submitState,catalog,locale,onLocale}}
      parent={controller} connection={workConnection} readingCopy={rc} pageState={livePage} autoCatalogFor={createdId} showIds={showIds} autoOpenSend={autoSend} onAutoSendDone={()=>setAutoSend(false)}
      onHome={workList?returnHome:undefined} onPlate={openPlate} resendNeeded={resendFor===work.workId&&workConnection.isWorkSent?.(work.workId)!==true}/>
  </>;
  if(view==='create'&&!forced&&typeof controller.setPlateParts==='function')return <>
    {restoreNotice}
    <FieldArrivalEntry controller={controller} locale={locale} onLocale={onLocale} offline={listReach.offline} waiting={!listReach.answered} onBack={()=>setView('home')}/>
  </>;
  if(arrivalHold&&['creating','loading'].includes(work.status)&&typeof controller.setPlateParts==='function')return <>
    {restoreNotice}
    <FieldArrivalEntry controller={controller} locale={locale} onLocale={onLocale} offline={listReach.offline} waiting={!listReach.answered} onBack={()=>setView('home')}/>
  </>;
  // A visit being created, a work being opened, or either that could not complete: plain sentences and the shared answer bar.
  const bindings=createFieldLiveBindings({session,connection:workConnection,parent:controller,reading,removal,catalog,onFailure:()=>{}});
  const notice=liveNotice({session:session.getSnapshot(),work,reading:raw,removal:removalState,durable:workConnection.isDurable?.()===true,
    replay:{reading:workConnection.canReplayReading?.(reading)===true,create:workConnection.canReplayCreate?.()===true},submit:submitState});
  const querySubmit=bindings.actions.status.querySubmit;
  const pendingActions={...bindings.actions,status:{...bindings.actions.status,
    ...(querySubmit?{querySubmit:{...querySubmit,run:async scope=>{
      const ok=await querySubmit.run(scope),qualification=session.getSnapshot();
      if(ok&&qualification.status==='paired'&&!qualification.error&&workConnection.getController()===controller&&
        controller.getSnapshot().workId===work.workId&&workConnection.getSubmitController()===submit&&submit.getSnapshot().status==='sent')returnHome();
      return ok;
    }}}:{})}};
  return <>
    {menus?.classic}
    {restoreNotice}
    <FieldWorkPending work={work} notice={notice} actions={pendingActions} locale={locale} onBack={workList?returnHome:undefined}/>
  </>;
}
function LiveConnection({session,workConnection,entry,locale,setLocale,hidden,onClose,t,showIds}){
  const [fullscreen]=useState(()=>createFieldFullscreen());
  const fullscreenState=useSyncExternalStore(fullscreen.subscribe,fullscreen.getSnapshot,fullscreen.getSnapshot);
  useEffect(()=>fullscreen.connect(),[fullscreen]);
  // Session is created once by the composition root and stays mounted across locale/visibility changes.
  // Its public snapshot contains no credential. Qualification and private receipt handling belong to 2.8.
  const state=useSyncExternalStore(listener=>session.subscribe(listener),()=>session.getSnapshot(),()=>session.getSnapshot());
  // 端末の登録の入場（D 草稿 v1 ⑤〜⑩・大王 10-20）。entry が無い組み立て（試験・旧構成）は今までどおり 6 桁だけ
  const [flow]=useState(()=>entry?createFieldEntryFlow({entry,session}):null);
  useEffect(()=>flow?.start(),[flow]);
  const flowStore=flow||noFlowStore;
  const entryState=useSyncExternalStore(flowStore.subscribe,flowStore.getSnapshot,flowStore.getSnapshot);
  const [exitRevision,setExitRevision]=useState(0);
  const qualificationFailed=state.error==='FIELD_QUALIFICATION_FAILED';
  const leaveFailed=state.error==='FIELD_LEAVE_FAILED';
  const pairingUnknown=state.error==='FIELD_PAIRING_UNKNOWN'&&typeof session.abandonPairing==='function';
  const [armed,setArmed]=useState(false),[abandoned,setAbandoned]=useState(false);
  const recovery=qualificationFailed || leaveFailed;
  const sessionPanel=recovery || pairingUnknown || state.status==='paired' || state.status==='leaving';
  const leaving=state.status==='leaving';
  const workController=state.status==='paired'&&!recovery&&workConnection?.getController();
  // Normal paired work: no standing explanation and no big session card. Language and ending the connection sit in a menu.
  const inMenu=!!workController&&!pairingUnknown;
  const menuRef=useRef(null),exitDialogRef=useRef(null),exitFlight=useRef(false);
  const [exitAsk,setExitAsk]=useState(null);
  const closeExit=()=>{setExitAsk(null);menuRef.current?.querySelector('summary')?.focus();};
  useEffect(()=>{
    if(!inMenu)return undefined;
    const outside=event=>{if(menuRef.current&&!menuRef.current.contains(event.target))menuRef.current.open=false;};
    const escape=event=>{if(event.key==='Escape'&&menuRef.current)menuRef.current.open=false;};
    document.addEventListener('pointerdown',outside);
    document.addEventListener('keydown',escape);
    return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape);};
  },[inMenu]);
  const exitQuestion=exitAsk===state&&inMenu&&!hidden;
  useEffect(()=>{
    if(!exitQuestion)return undefined;
    exitDialogRef.current?.querySelector('[data-connection-exit-cancel]')?.focus();
    const keys=event=>{
      if(event.key==='Escape'){event.preventDefault();closeExit();}
      if(event.key==='Tab'){
        const buttons=exitDialogRef.current?.querySelectorAll('button');
        if(!buttons?.length)return;
        const first=buttons[0],last=buttons[buttons.length-1];
        if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}
        else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
      }
    };
    document.addEventListener('keydown',keys);
    return()=>document.removeEventListener('keydown',keys);
  },[exitQuestion]);
  const exit=()=>leaveConnection(session,()=>setExitRevision(value=>value+1));
  const confirmExit=()=>{
    if(exitFlight.current||!exitQuestion||session.getSnapshot()!==exitAsk)return;
    exitFlight.current=true;setExitAsk(null);
    exit().catch(()=>{}).finally(()=>{exitFlight.current=false;});
  };
  // The ≡ menu (language, fullscreen, end connection). On the T4 home it is the draft's round button in the header;
  // the T4 plate and detail pages have none (v19); other work pages keep it above the page.
  const et=FIELD_ENTRY_COPY[locale]||FIELD_ENTRY_COPY.ja;
  const menuBody=<div className="c-field-connection-menu-body" lang={locale==='zh'?'zh-Hans':locale}>
        <Language locale={locale} onChange={setLocale} t={t}/>
        <FullscreenAction controller={fullscreen} state={fullscreenState} locale={locale}/>
        {flow&&flow.canUpgrade()&&<button type="button" className="c-field-connection-upgrade" data-entry-upgrade="true"
          onClick={()=>{if(menuRef.current)menuRef.current.open=false;flow.openUpgrade();}}>{et.menuRegister}<small>{et.menuRegisterSub}</small></button>}
        <div className="c-field-connection-exit-section"><button type="button" className="c-field-connection-exit" disabled={leaving}
          onClick={()=>{menuRef.current.open=false;setExitAsk(state);}}>{leaving?t.leaving:t.exitMenu}</button></div>
      </div>;
  const menus=inMenu?{
    t4:<details ref={menuRef} className="t4-menuhost" data-connection-menu="true"><summary className="t4-menu" aria-label={t.menu} onContextMenu={event=>event.preventDefault()}>≡</summary>{menuBody}</details>,
    classic:<details ref={menuRef} className="c-field-connection-menu" data-connection-menu="true"><summary aria-label={t.menu} onContextMenu={event=>event.preventDefault()}>≡</summary>{menuBody}</details>,
  }:null;
  const entryView=entryState?.view??null, upgrade=inMenu?entryState?.upgrade??null:null;
  const entryKind=flow?(entryView?.kind??'entering'):null;
  const entryOn=flow&&{code:flow.toCode,choose:flow.choose,submitName:flow.submitName,next:flow.next,back:flow.back};
  const languageControl=<Language locale={locale} onChange={setLocale} t={t}/>;
  // ⑨ はつながった作業の上にも出す（6 秒・「つづける」）。ほかの入場の画面は、つながっていない・回復の面板が無いときだけ
  const entryPage=!flow?null:entryKind==='registered'?entryView:(inMenu||sessionPanel||entryKind==='code')?null
    :entryKind==='joined'||!entryView?{kind:'entering',retrying:false}:entryView;
  const note=recovery?t.waiting:leaving?t.leaving:state.status==='paired'?t.paired:t.waiting;
  return <div className={`c-field-connection-live${workController?' c-field-connection-has-work':''}`} hidden={hidden}>
    {!inMenu&&fullscreenState.active&&<div className="c-field-fullscreen-fallback"><FullscreenAction controller={fullscreen} state={fullscreenState} locale={locale}/></div>}
    {/* No standing "not connected yet" banner on an idle pairing page; only a connection being ended, or a pairing without a work connection, says anything. */}
    {!inMenu&&(leaving||state.status==='paired')&&<p className="c-field-connection-note" role="status">{note}</p>}
    {exitQuestion&&<div className="c-field-connection-exit-overlay" onPointerDown={event=>{if(event.target===event.currentTarget)closeExit();}}>
      <section ref={exitDialogRef} className="c-field-connection-exit-dialog" role="alertdialog" aria-modal="true"
        aria-labelledby="field-connection-exit-title" aria-describedby="field-connection-exit-body" data-connection-exit-dialog="true" lang={locale==='zh'?'zh-Hans':locale}>
        <h2 id="field-connection-exit-title">{exitCopy[locale].title}</h2><p id="field-connection-exit-body">{exitCopy[locale].body}</p>
        <div><button type="button" data-connection-exit-cancel="true" onClick={closeExit}>{exitCopy[locale].cancel}</button>
          <button type="button" data-connection-exit-confirm="true" onClick={confirmExit}>{t.exitMenu}</button></div>
      </section></div>}
    {!inMenu&&sessionPanel&&<section className="c-field-connection-session" hidden={hidden} lang={locale==='zh'?'zh-Hans':locale}>
      <Language locale={locale} onChange={setLocale} t={t}/>
      <div className="c-field-connection-session-card" data-session-recovery={recovery?'true':undefined}>
        {recovery&&<p role="alert">{qualificationFailed?t.qualificationFailed:t.leaveFailed}</p>}
        {pairingUnknown&&<div data-pairing-unknown="true"><p role="alert">{t.pairingUnknown}</p>
          {!armed?<button type="button" data-abandon-arm="true" onClick={()=>setArmed(true)}>{t.abandonPairing}</button>:
            <div role="alertdialog" aria-label={t.abandonPairingTitle} data-abandon-confirm="true"><h4>{t.abandonPairingTitle}</h4>
              <p>{t.abandonPairingB1}</p><p>{t.abandonPairingB2}</p>
              <button type="button" data-abandon-cancel="true" onClick={()=>setArmed(false)}>{t.abandonCancelPairing}</button>
              <button type="button" data-abandon-pairing="true" onClick={()=>{setArmed(false);setAbandoned(true);Promise.resolve(session.abandonPairing()).catch(()=>setAbandoned(false));}}>{t.abandonRunPairing}</button></div>}</div>}
        {abandoned&&state.status==='idle'&&<p role="status" data-pairing-abandoned="true">{t.pairingAbandoned}</p>}
        {!pairingUnknown&&<button type="button" data-primary-exit="true" disabled={leaving} onClick={()=>{exit().catch(()=>{});}}>{leaving?t.leaving:leaveFailed?t.retryExit:t.exit}</button>}
        {qualificationFailed&&workConnection?.isDurable?.()&&typeof session.restore==='function'&&<button type="button" data-retry-restore="true"
          disabled={leaving} onClick={()=>{Promise.resolve(session.restore()).catch(()=>{});}}>{t.retryRestore}</button>}
      </div>
    </section>}
    {workController&&<ConnectedWork controller={workController} workConnection={workConnection} session={session} locale={locale} onLocale={setLocale} menus={menus} showIds={showIds}
      onUnreachable={flow?flow.checkEnded:null}/>}
    {entryPage&&<div className={inMenu||sessionPanel?'c-field-entry-overlay':undefined} hidden={hidden}>
      <FieldEntryScreen view={entryPage} locale={locale} localeControl={languageControl} busy={entryState.busy} on={entryOn}/></div>}
    {/* ⑩ つながったまま登録する: 作業の画面は下に残したまま（入力中の車番・明細は消さない）、上に重ねる */}
    {upgrade&&<div className="c-field-entry-overlay" data-entry-upgrade-overlay="true" hidden={hidden}>
      {upgrade.view.kind==='code'
        ?<FieldPairing entry notice={upgrade.view.notice} onPair={flow.submitCode} onLeave={exit} locale={locale} onLocaleChange={setLocale}
          localeControl={languageControl} onClose={flow.back}/>
        :<FieldEntryScreen view={upgrade.view} locale={locale} localeControl={languageControl} busy={upgrade.busy} on={entryOn}/>}
    </div>}
    <FieldPairing onPair={flow?flow.submitCode:code=>session.pair(code)} onLeave={exit} invalidationSignal={`${state.revision}:${exitRevision}`}
      locale={locale} onLocaleChange={setLocale} localeControl={languageControl}
      entry={!!flow} notice={entryKind==='code'?entryView.notice:null} onReconnect={flow&&entry.hasKey()?flow.reconnect:null}
      hidden={hidden||(!inMenu&&sessionPanel)||inMenu||(!!flow&&entryKind!=='code')} onClose={onClose}/>
  </div>;
}
// connection comes from resolveFieldConnection(controlled build config / injected frozen ports).
// session is createFieldPairingSession({ports:connection.ports}), injected by the composition root.
// This entry never constructs credentials, reads URL hosts, restores session credentials or imports demo work into real mode.
export function FieldConnectionEntry({connection,session,workConnection,entry,Demo,initialLocale='ja',hidden=false,onClose,showIds=false}){
  const [locale,setLocale]=useState(()=>{
    try{const saved=typeof window==='undefined'?null:window.localStorage.getItem(localeStorageKey);if(languages.includes(saved))return saved;}catch{/* language preference cannot block work */}
    return languages.includes(initialLocale)?initialLocale:'ja';
  });
  // v20: watch for a newer build (index.html's entry bundle) for as long as the field app is open.
  useEffect(()=>watchNewVersion(),[]);
  const changeLocale=value=>{
    if(!languages.includes(value))return;
    setLocale(value);
    try{if(typeof window!=='undefined')window.localStorage.setItem(localeStorageKey,value);}catch{/* keep the selected language in this view */}
  };
  const t=copy[locale];
  if(connection?.mode==='demo')return <div className="c-field-connection-demo" lang={locale==='zh'?'zh-Hans':locale}>
    <aside className="c-field-connection-label"><strong>{t.demo}</strong></aside>
    <div className="c-field-connection-demo-work"><Demo/></div>
  </div>;
  if(connection?.mode==='real' && usable(session))return <LiveConnection {...{session,workConnection,entry,locale,hidden,onClose,t,showIds}} setLocale={changeLocale}/>;
  return <section className="c-field-connection-unavailable" lang={locale==='zh'?'zh-Hans':locale}>
    <Language locale={locale} onChange={changeLocale} t={t}/><h1>{t.unavailable}</h1><p>{t.waiting}</p>
  </section>;
}
