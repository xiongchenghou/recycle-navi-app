// @vitest-environment jsdom
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {AxiosError,AxiosHeaders} from 'axios';
import {useState} from 'react';
import {afterEach,beforeEach,describe,it,expect,vi} from 'vitest';
import {useLayoutStore} from '../../stores/useLayoutStore';
import CounterStoredFrontStrip from './CounterStoredFrontStrip';
const api=vi.hoisted(()=>({get:vi.fn(),adopt:vi.fn(),recover:vi.fn(),image:vi.fn()}));
vi.mock('../../api/counter',()=>({getCounterStoredFront:api.get,adoptCounterStoredFront:api.adopt}));
vi.mock('../../api/idDocuments',()=>({idDocumentApi:{getSideImage:api.image}}));
vi.mock('../../utils/counterRecovery',()=>({openCounterRecovery:api.recover}));
const c={sessionId:'visit',deviceId:'ipad',pcTabKey:'tab',customerId:38,testMode:false,
 vehicle:{plateNo:'0038',plateRegion:'湘南',plateClass:'480',plateKana:'き'}};
const q={...c,eligible:true,reason:null,accountSelectionVersion:'account-v1',vehicleVersion:'vehicle-v1',
 sourceDocumentId:4,sourceVersion:'a'.repeat(64),expiryState:'VALID',expiresOn:'2028-05-31',
 requiresSamePersonConfirmation:true,requiresNewSignature:true,canRescan:true,historicalBasis:'STORED_REVIEWED_FRONT'};
const proof={...c,schemaVersion:1,newIntakeId:99,sourceDocumentId:4,sourceVersion:'a'.repeat(64),
 accountSelectionVersion:'account-v1',vehicleVersion:'vehicle-v1',newIntakeVersion:'b'.repeat(64),
 sourceImageDigest:'c'.repeat(64),samePerson:true,reusedStoredDocument:true,scannedToday:false,
 historicalBasis:'STORED_REVIEWED_FRONT',adoptedByOperatorId:1,adoptedAt:'2026-10-04T02:00:00'};
const ineligible=(reason:string)=>({...q,eligible:false,reason,sourceDocumentId:undefined,sourceVersion:undefined,
 historicalBasis:'UNQUALIFIED_STORED_FRONT'});
function httpError(status:number,data:Record<string,string>){
 return new AxiosError('x',String(status),undefined,undefined,
  {status,statusText:'',headers:{},config:{headers:new AxiosHeaders()},data});
}
const ADOPT='写真を見て・同じ方です',SCAN='OCR で読み取り直す',CHECK='再確認',CLOSE='閉じる';
beforeEach(()=>{useLayoutStore.setState({locale:'ja-JP'});api.get.mockReset().mockResolvedValue(q);api.adopt.mockReset().mockResolvedValue(proof);api.recover.mockReset();api.image.mockReset().mockRejectedValue(Error('写真なし'));});
afterEach(cleanup);
/** 既存の試験は「明示の 1 押し」の経路（autoAdopt=false）を守る。自動採用は下の専用の describe で確かめる */
function mount(isCurrent=()=>true,autoAdopt=false){
 const done=vi.fn(),close=vi.fn();
 const view=render(<div><input aria-label="顧客名"/><CounterStoredFrontStrip context={c} accountName="合成客" isCurrent={isCurrent} onClose={close} onAdopted={done} autoAdopt={autoAdopt}/></div>);
 return {done,close,view};
}
const strip=()=>screen.findByTestId('stored-front-strip');
async function settled(){await waitFor(()=>expect(screen.getByTestId('stored-front-strip').getAttribute('aria-busy')).toBe('false'));}
const buttons=()=>screen.queryAllByRole('button').map(b=>b.textContent);

describe('嵌入式：画面と焦点を塞がない',()=>{
 it('弾窗ではなく帯で、入力中の焦点を奪わない',async()=>{
  const input=document.createElement('input');document.body.appendChild(input);input.focus();
  mount();await strip();await settled();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(input);
  input.remove();
 });
});

describe('一言の理由と、その理由に合った次の一手',()=>{
 it('使える：期限つきの一言＋採用が主たる釦',async()=>{
  mount();await settled();
  expect((await strip()).dataset.tone).toBe('ok');
  expect(screen.getByTestId('stored-front-title').textContent).toBe('前回の証明書が使えます（有効期限 2028-05-31）');
  expect(buttons()).toEqual([ADOPT,SCAN]);
 });
 it('証明書カードの見た目（D 草稿）: 誰の証明書か・小札・期限は文字・高さ 62px。作用（釦の並び）は変えない',async()=>{
  mount();await settled();
  const el=await strip();
  expect(el.dataset.card).toBe('true');
  expect(el.className).toContain('min-h-[62px]');
  expect(screen.getByTestId('stored-front-card-title').textContent).toContain('合成客 の前回の証明書');
  expect(screen.getByTestId('stored-front-card-title').textContent).toContain('使えます');
  expect(screen.getByTestId('stored-front-card-sub').textContent).toContain('有効期限 2028/05 まで');
  expect(buttons()).toEqual([ADOPT,SCAN]);
 });
 it('期限切れでも使える写しは、緑の「使えます」札を出さず（赤い期限の文字と喧嘩しない）左の橙の細い縁だけ残す',async()=>{
  api.get.mockResolvedValue({...q,expiryState:'EXPIRED',expiresOn:'2025-03-31'});mount();await settled();
  const el=await strip();
  expect(screen.getByTestId('stored-front-card-title').textContent).not.toContain('使えます');
  expect(screen.getByTestId('stored-front-card-sub').textContent).toContain('期限切れ 2025/03');
  expect(el.dataset.tone).toBe('warn');
  expect(el.className).toContain('border-l-amber-500');
 });
 it('採用の釦の字は目視確認の釦と同じ「写真を見て・同じ方です」に揃える（同じ動作を二つの言い方にしない）',async()=>{
  mount();await settled();
  expect(buttons()).toContain('写真を見て・同じ方です');
 });
 it('写真を出さない状態（理由つきの不可）は従来の帯のまま（カードにしない）',async()=>{
  api.get.mockResolvedValue(ineligible('IMAGE_UNREADABLE'));mount();await settled();
  expect((await strip()).dataset.card).toBeUndefined();
 });
 it('未確認：理由を言い、採用は出さず、確認後の再確認を出す',async()=>{
  api.get.mockResolvedValue(ineligible('MATERIAL_NOT_REVIEWED'));mount();await settled();
  expect(screen.getByTestId('stored-front-title').textContent).toBe('前回の証明書はまだ使えません：読み取り内容の確認が済んでいません');
  expect(buttons()).toEqual([SCAN,CHECK]);
 });
 it('画像の欠落：理由を言い、読み取りだけを出す',async()=>{
  api.get.mockResolvedValue(ineligible('IMAGE_DIGEST_MISMATCH'));mount();await settled();
  expect(screen.getByTestId('stored-front-title').textContent).toContain('保管画像が欠けているか読めません');
  expect(buttons()).toEqual([SCAN]);
 });
 it('今回の証明書が既にある：読み取りへ誘わない',async()=>{
  api.get.mockResolvedValue({...q,eligible:false,reason:'CURRENT_DOCUMENT_EXISTS'});const {close}=mount();await settled();
  expect(screen.getByTestId('stored-front-title').textContent).toBe('今回の証明書はもう届いています。前回の写しは使いません。');
  expect(buttons()).toEqual([CLOSE]);
  fireEvent.click(screen.getByRole('button',{name:CLOSE}));expect(close).toHaveBeenCalledTimes(1);expect(api.recover).not.toHaveBeenCalled();
 });
 it('未知の理由：使える扱いにせず、理由コードを残す',async()=>{
  api.get.mockResolvedValue(ineligible('BRAND_NEW_RULE'));mount();await settled();
  expect(screen.getByText('理由コード：BRAND_NEW_RULE')).toBeTruthy();
  expect(screen.queryByRole('button',{name:ADOPT})).toBeNull();
 });
 it('旧写しが無い：帯を出さずに閉じる',async()=>{
  api.get.mockResolvedValue({...c,eligible:false,reason:'NO_STORED_FRONT',accountSelectionVersion:'account-v1',vehicleVersion:'vehicle-v1',expiryState:'NONE'});
  const {close}=mount();await waitFor(()=>expect(close).toHaveBeenCalledTimes(1));
 });
 /** T17（Q-20261009-05 E1）: 受付が終わった 409 は帯ごと黙って閉じる。再確認・読み取り・受付復旧を出さない（記入済みの伝票に残っていた） */
 it('受付が終わった（409 COUNTER_SESSION_CLOSED）：帯を出さずに 1 回だけ閉じ、復旧も開かない',async()=>{
  api.get.mockRejectedValue(httpError(409,{code:'COUNTER_SESSION_CLOSED',message:'終了・署名済み・期限切れの受付です'}));
  const {close}=mount();await waitFor(()=>expect(close).toHaveBeenCalledTimes(1));
  expect(screen.queryByTestId('stored-front-strip')).toBeNull();
  expect(buttons()).toEqual([]);
  expect(api.recover).not.toHaveBeenCalled();
  expect(document.body.textContent).not.toContain('終了・署名済み・期限切れの受付です');
 });
 it('採用の途中で受付が終わった（POST 409 COUNTER_SESSION_CLOSED）：結果不明にせず黙って閉じる',async()=>{
  api.adopt.mockRejectedValue(httpError(409,{code:'COUNTER_SESSION_CLOSED',message:'終了・署名済み・期限切れの受付です'}));
  const {close,done}=mount();await settled();fireEvent.click(screen.getByRole('button',{name:ADOPT}));
  await waitFor(()=>expect(close).toHaveBeenCalledTimes(1));
  expect(screen.queryByText(/採用できたか確認できません/)).toBeNull();expect(done).not.toHaveBeenCalled();expect(api.recover).not.toHaveBeenCalled();
 });
 it('旧写しが本当に変わった（409 STORED_DOCUMENT_CHANGED）は従来どおり言う。ただし後端の一文は出さない（一画面一言語）',async()=>{
  api.get.mockRejectedValue(httpError(409,{code:'STORED_DOCUMENT_CHANGED',message:'旧写しが更新されました'}));
  mount();await settled();
  expect(screen.getByTestId('stored-front-title').textContent).toBe('前回の証明書か受付の内容が変わりました。もう一度確認してください。');
  expect(document.body.textContent).not.toContain('旧写しが更新されました');
  expect(screen.queryByRole('button',{name:ADOPT})).toBeNull();
 });
 it('別の操作員・タブ（403）：閉じるだけ。後端の一文は出さない',async()=>{
  api.get.mockRejectedValue(httpError(403,{message:'元の操作員と元のタブの受付で確認してください'}));mount();await settled();
  expect(screen.getByTestId('stored-front-title').textContent).toBe('この受付は、iPad へ渡した操作員と同じタブでだけ確認できます。');
  expect(document.body.textContent).not.toContain('元の操作員と元のタブの受付で確認してください');
  expect(buttons()).toEqual([CLOSE]);
 });
});

describe('明示の採用だけが送る（既存の安全性を維持）',()=>{
 it('出しただけ・読み込んだだけでは送らない',async()=>{
  mount();await settled();expect(api.adopt).not.toHaveBeenCalled();
 });
 it('1 押しで 1 回だけ送り、合う受領だけを受け入れる',async()=>{
  const {done}=mount();await settled();const b=screen.getByRole('button',{name:ADOPT});
  fireEvent.click(b);fireEvent.click(b);await waitFor(()=>expect(done).toHaveBeenCalledTimes(1));
  expect(api.adopt).toHaveBeenCalledTimes(1);expect(api.adopt.mock.calls[0][1]).toMatchObject({samePerson:true,testMode:false,sourceDocumentId:4});
 });
 it('不可の理由では採用を送れない',async()=>{
  api.get.mockResolvedValue(ineligible('OCR_NOT_DONE'));const {close}=mount();await settled();
  fireEvent.click(screen.getByRole('button',{name:SCAN}));
  expect(close).toHaveBeenCalledTimes(1);expect(api.recover).not.toHaveBeenCalled();expect(api.adopt).not.toHaveBeenCalled();
 });
 it('採用済みの受付は採用済みとして閉じる',async()=>{
  api.get.mockResolvedValue({...q,alreadyAdopted:true,adoption:proof});const {done}=mount();
  await waitFor(()=>expect(done).toHaveBeenCalledTimes(1));expect(api.adopt).not.toHaveBeenCalled();
 });
});

describe('換客・遅着・結果不明は別の伝票へ漏らさない',()=>{
 it('換客後に届いた GET は採用を出さない',async()=>{
  let resolve!:(v:unknown)=>void;api.get.mockReturnValue(new Promise(r=>{resolve=r;}));let current=true;const {done}=mount(()=>current);
  current=false;await act(async()=>resolve(q));expect(screen.queryByRole('button',{name:ADOPT})).toBeNull();expect(done).not.toHaveBeenCalled();expect(api.adopt).not.toHaveBeenCalled();
 });
 it('換客後に届いた POST は次の伝票に効かない',async()=>{
  let resolve!:(v:unknown)=>void;api.adopt.mockReturnValue(new Promise(r=>{resolve=r;}));let current=true;const {done}=mount(()=>current);
  await settled();fireEvent.click(screen.getByRole('button',{name:ADOPT}));current=false;
  await act(async()=>resolve(proof));expect(done).not.toHaveBeenCalled();
 });
 it('結果不明の POST は GET で確かめ、盲目的に再送しない',async()=>{
  api.adopt.mockRejectedValue(Error('timeout'));const {done}=mount();await settled();fireEvent.click(screen.getByRole('button',{name:ADOPT}));
  await waitFor(()=>expect(screen.getByTestId('stored-front-title').textContent).toContain('採用できたか確認できません'));
  expect(screen.queryByRole('button',{name:ADOPT})).toBeNull();
  api.get.mockResolvedValue({...q,alreadyAdopted:true,adoption:proof});
  fireEvent.click(screen.getByRole('button',{name:CHECK}));await waitFor(()=>expect(done).toHaveBeenCalledTimes(1));expect(api.adopt).toHaveBeenCalledTimes(1);
 });
 it('結果不明のまま読み取りへ戻るときは、既存の受付復旧を通す',async()=>{
  api.adopt.mockRejectedValue(Error('timeout'));const {close}=mount();await settled();fireEvent.click(screen.getByRole('button',{name:ADOPT}));
  await waitFor(()=>expect(screen.getByRole('button',{name:SCAN})).toBeTruthy());
  fireEvent.click(screen.getByRole('button',{name:SCAN}));expect(api.recover).toHaveBeenCalledWith('ipad','tab');expect(close).toHaveBeenCalledTimes(1);
 });
 it('旧写しが変わった（409）ときの読み取りも受付復旧を通す',async()=>{
  api.get.mockRejectedValue({response:{status:409,data:{code:'STORED_DOCUMENT_CHANGED'}}});const {close,done}=mount();await settled();
  fireEvent.click(screen.getByRole('button',{name:SCAN}));
  expect(api.recover).toHaveBeenCalledExactlyOnceWith('ipad','tab');
  expect(close).toHaveBeenCalledTimes(1);expect(done).not.toHaveBeenCalled();expect(api.adopt).not.toHaveBeenCalled();
 });
});


/** 大王 2026-10-07 Q-20261007-17「選定老客户即認可、系统自动采用存档证件、不再点『是同一人，使用』」。厳密に使える旧写しだけ */
describe('厳密に使える旧写しは選んだ時点で自動採用する',()=>{
 it('操作員が押さなくても 1 回だけ採用を送り、合う受領で採用済みにする',async()=>{
  const {done}=mount(()=>true,true);
  await waitFor(()=>expect(done).toHaveBeenCalledTimes(1));
  expect(api.adopt).toHaveBeenCalledTimes(1);
  expect(api.adopt.mock.calls[0][1]).toMatchObject({samePerson:true,testMode:false,sourceDocumentId:4,customerId:38});
 });
 it('🔴 自動採用は「システム自動採用」の印（automatic:true）を付け、人の 1 押しには付けない（台帳留痕）',async()=>{
  const {done}=mount(()=>true,true);
  await waitFor(()=>expect(done).toHaveBeenCalledTimes(1));
  expect(api.adopt.mock.calls[0][1]).toMatchObject({automatic:true});
  cleanup();api.adopt.mockClear();
  const manual=mount();await settled();fireEvent.click(screen.getByRole('button',{name:ADOPT}));
  await waitFor(()=>expect(manual.done).toHaveBeenCalledTimes(1));
  expect(api.adopt.mock.calls[0][1]).not.toHaveProperty('automatic');
 });
 it('🔴 autoAdopt の既定は有効（prop を渡さなければ自動採用する）',async()=>{
  const done=vi.fn();
  render(<CounterStoredFrontStrip context={c} accountName="合成客" isCurrent={()=>true} onClose={vi.fn()} onAdopted={done}/>);
  await waitFor(()=>expect(done).toHaveBeenCalledTimes(1));
  expect(api.adopt).toHaveBeenCalledTimes(1);
 });
 it('再確認（読み直し）をしても二度は自動採用しない（幂等）',async()=>{
  api.adopt.mockRejectedValue(Error('timeout'));
  mount(()=>true,true);
  await waitFor(()=>expect(screen.getByTestId('stored-front-title').textContent).toContain('採用できたか確認できません'));
  api.get.mockResolvedValue(q);
  fireEvent.click(screen.getByRole('button',{name:CHECK}));await settled();
  await new Promise(r=>setTimeout(r,30));
  expect(api.adopt).toHaveBeenCalledTimes(1);
 });
 it('🔴 使えない旧写し（未確認・OCR 未完・画像欠落など）は自動では採用しない（放宽態は従来どおり）',async()=>{
  for(const reason of ['MATERIAL_NOT_REVIEWED','OCR_NOT_DONE','IMAGE_DIGEST_MISMATCH','IDENTITY_MATERIAL_INCOMPLETE']){
   api.get.mockResolvedValue(ineligible(reason));const {done}=mount(()=>true,true);await settled();
   await new Promise(r=>setTimeout(r,20));
   expect(api.adopt,reason).not.toHaveBeenCalled();expect(done).not.toHaveBeenCalled();cleanup();
  }
 });
 it('今回の証明書が既にある・採用済み・旧写し無しは自動採用しない',async()=>{
  api.get.mockResolvedValue({...q,eligible:false,reason:'CURRENT_DOCUMENT_EXISTS'});mount(()=>true,true);await settled();cleanup();
  api.get.mockResolvedValue({...q,alreadyAdopted:true,adoption:proof});mount(()=>true,true);await new Promise(r=>setTimeout(r,30));
  expect(api.adopt).not.toHaveBeenCalled();
 });
 it('受付が替わった（isCurrent=false）後に届いた GET では自動採用を送らない',async()=>{
  let resolve!:(v:unknown)=>void;api.get.mockReturnValue(new Promise(r=>{resolve=r;}));let current=true;mount(()=>current,true);
  current=false;await act(async()=>resolve(q));await new Promise(r=>setTimeout(r,20));
  expect(api.adopt).not.toHaveBeenCalled();
 });
 it('autoAdopt=false なら従来どおり明示の 1 押しまで送らない',async()=>{
  mount(()=>true,false);await settled();await new Promise(r=>setTimeout(r,20));
  expect(api.adopt).not.toHaveBeenCalled();expect(screen.getByRole('button',{name:ADOPT})).toBeTruthy();
 });
});

describe('🔴 自動採用の間は帯を描かない（大王 2026-11-25「突然把客户区短暂撑高一瞬间」・最高指示 111）',()=>{
 /** 一度でも帯が DOM に現れたら数える（描いてすぐ外した物も見逃さない） */
 function watch(){
  let seen=0;
  const look=()=>{if(document.querySelector('[data-testid="stored-front-strip"]'))seen+=1;};
  const observer=new MutationObserver(look);observer.observe(document.body,{childList:true,subtree:true});
  return {seen:()=>{look();return seen;},stop:()=>observer.disconnect()};
 }
 const hold=<T,>()=>{let resolve!:(v:T)=>void,reject!:(e:unknown)=>void;const promise=new Promise<T>((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
 /** 本番と同じく、採用済み・閉じるで親が帯を外す */
 function live(phases:(string|null)[]=[]){
  const out={adopted:0,closed:0};
  function Host(){
   const [on,setOn]=useState(true);
   return <div>{on&&<CounterStoredFrontStrip context={c} accountName="合成客" isCurrent={()=>true} onPending={p=>phases.push(p)}
    onClose={()=>{out.closed+=1;setOn(false);}} onAdopted={()=>{out.adopted+=1;setOn(false);}}/>}</div>;
  }
  render(<Host/>);return out;
 }
 it('読み取り→自動採用→採用済みまで、帯は一度も現れず、写真（閲覧の監査が付く）も読まない',async()=>{
  const w=watch(),out=live();
  await waitFor(()=>expect(out.adopted).toBe(1));
  expect(w.seen()).toBe(0);w.stop();
  expect(api.image).not.toHaveBeenCalled();
  expect(api.adopt).toHaveBeenCalledTimes(1);
 });
 it('採用が遅くても帯は出さず、親へ「採用しています」を渡して黙らない（短い便では出さない）。終わったら外す',async()=>{
  vi.useFakeTimers();
  try{
   const read=hold<unknown>(),slow=hold<unknown>();api.get.mockReturnValue(read.promise);api.adopt.mockReturnValue(slow.promise);
   const phases:(string|null)[]=[],w=watch(),out=live(phases);
   const said=()=>phases.filter(Boolean);
   await act(async()=>{await vi.advanceTimersByTimeAsync(200);});
   await act(async()=>{read.resolve(q);await vi.advanceTimersByTimeAsync(200);});
   expect(api.adopt).toHaveBeenCalledTimes(1);
   expect(said()).toEqual([]); // 0.4 秒まで: 札もちらつかせない
   await act(async()=>{await vi.advanceTimersByTimeAsync(2000);});
   expect(said()).toEqual(['adopting']);
   expect(w.seen()).toBe(0);expect(api.image).not.toHaveBeenCalled();
   await act(async()=>{slow.resolve(proof);await vi.advanceTimersByTimeAsync(0);});
   expect(out.adopted).toBe(1);expect(phases.at(-1)).toBeNull();
   expect(w.seen()).toBe(0);w.stop();
  }finally{vi.useRealTimers();}
 });
 it('遅れて失敗したら、札の「採用しています」を外して帯を出す',async()=>{
  vi.useFakeTimers();
  try{
   const slow=hold<unknown>();api.adopt.mockReturnValue(slow.promise);
   const phases:(string|null)[]=[];live(phases);
   await act(async()=>{await vi.advanceTimersByTimeAsync(2000);});
   expect(phases).toEqual(['adopting']);
   await act(async()=>{slow.reject(Error('timeout'));await vi.advanceTimersByTimeAsync(0);});
   expect(phases.at(-1)).toBeNull();expect(buttons()).toEqual([CHECK,SCAN]);
  }finally{vi.useRealTimers();}
 });
 it('読み取りだけが遅い間は「確認しています」（まだ採用と言わない）',async()=>{
  vi.useFakeTimers();
  try{
   api.get.mockReturnValue(new Promise(()=>{}));
   const phases:(string|null)[]=[],w=watch();live(phases);
   await act(async()=>{await vi.advanceTimersByTimeAsync(2000);});
   expect(phases.filter(Boolean)).toEqual(['checking']);expect(w.seen()).toBe(0);w.stop();
  }finally{vi.useRealTimers();}
 });
 it('自動採用が失敗したら帯が出る（結果不明・出口は 再確認／読み直し・送り直さない）。札は外れる',async()=>{
  const phases:(string|null)[]=[];api.adopt.mockRejectedValue(Error('timeout'));live(phases);
  await settled();
  expect(screen.getByTestId('stored-front-title').textContent).toContain('採用できたか確認できません');
  expect(buttons()).toEqual([CHECK,SCAN]);
  expect(phases.filter(Boolean)).toEqual([]);
  expect(api.adopt).toHaveBeenCalledTimes(1);
 });
 it('読み取り失敗・人が決める資格は帯が出る（読み込み中の帯を先に描かない＝1 段で出る）',async()=>{
  api.get.mockRejectedValue(Error('offline'));live();await settled();
  expect(buttons()).toContain(CHECK);cleanup();
  for(const reason of ['MATERIAL_NOT_REVIEWED','OCR_NOT_DONE','CURRENT_DOCUMENT_EXISTS']){
   const late=hold<unknown>();api.get.mockReturnValue(late.promise);const w=watch();live();
   expect(w.seen(),reason).toBe(0);
   await act(async()=>late.resolve(ineligible(reason)));await settled();
   expect(screen.getByTestId('stored-front-strip'),reason).toBeTruthy();
   w.stop();cleanup();
  }
  expect(api.adopt).not.toHaveBeenCalled();
 });
 it('人が押した「再確認」の間は帯を消さない（出ている物を畳んで画面を動かさない）',async()=>{
  api.adopt.mockRejectedValue(Error('timeout'));live();await settled();
  const late=hold<unknown>();api.get.mockReturnValue(late.promise);
  fireEvent.click(screen.getByRole('button',{name:CHECK}));
  expect(screen.getByTestId('stored-front-strip').getAttribute('aria-busy')).toBe('true');
  await act(async()=>late.resolve(q));await settled();
  expect(buttons()).toEqual([ADOPT,SCAN]);expect(api.adopt).toHaveBeenCalledTimes(1);
 });
 it('自動採用しない呼び出し（autoAdopt=false）は従来どおり読み込み中から帯を出す',()=>{
  api.get.mockReturnValue(new Promise(()=>{}));mount();
  expect(screen.getByTestId('stored-front-title').textContent).toContain('確認しています');
 });
});
