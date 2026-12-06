import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium,chromiumOptions} from './browser/browserRuntime.mjs';
import {createFakeFieldBackend} from './browser/fakeFieldBackend.mjs';
import {serveFakeField,pairAndHome} from './browser/serveFakeField.mjs';

// 大王's ruling after using the device (2026-10-12): from the detail page the person must be able to switch back to 「車番・車牌」
// and correct the car number and plate (it was hidden; he took that for a bug). T4 §3.4 / §4.1, backend PR #762 (amendPlate).
// Real build, journal and controllers; the synthetic server answers amendPlate as #762 does.
const items=[['201','ピカ銅']].map(([productId,name])=>({productId,name,categoryId:'c1',category:'銅',unitCode:'kg',unitState:'RESOLVED',defaultWeightDeductionRaw:'0',masterRevision:'a'.repeat(64)}));
const settle=page=>page.waitForFunction(()=>{const d=document.querySelector('[data-t4-detail]')?.dataset;return d&&d.pending==='0'&&!('buf' in d);},null,{timeout:15000});
const chip=page=>page.locator('#t4-platechip');
const openDetail=async page=>{await page.locator('[data-visit-id]').first().tap();await page.locator('[data-t4-detail]').waitFor();await settle(page);};
const oneRow=async page=>{await page.locator('[data-next-empty="true"] [data-et-name]').tap();await page.locator('[data-item-picker] [data-pick="list"]').filter({hasText:/^ピカ銅$/}).tap();
 await page.waitForFunction(()=>!document.querySelector('[data-item-picker]'));await settle(page);
 await page.locator('#t4-rows tr').first().locator('[data-et-weight]').tap();await page.locator('[data-floating-keypad]').waitFor();
 for(const k of '12')await page.locator(`[data-floating-keypad] [data-key="${k}"]`).tap();await page.locator('[data-floating-keypad] [data-key="Enter"]').tap();
 await page.waitForFunction(()=>!document.querySelector('[data-floating-keypad]'));await settle(page);};
const send=async page=>{await page.locator('[data-send-office]').tap();await page.locator('[data-send-dialog] [data-dialog-confirm]').tap();await page.locator('[data-detail-sent]').waitFor();await settle(page);};
const openPlate=async(page,via)=>{await (via==='tab'?page.locator('[data-t4-detail] [data-seg="plate"]'):chip(page)).tap();await page.locator('#t4-plate[data-plate-mode="amend"]').waitFor();};
const typePlate=async(page,{number,region,cls,kana})=>{
 if(number!==undefined){await page.locator('[data-number-key="C"]').tap();for(const k of number)await page.locator(`[data-number-key="${k}"]`).tap();}
 if(region){await page.locator('#t4-rsearch').fill(region);await page.locator(`[data-plate-choice="region"][data-value="${region}"]`).first().tap();await page.locator('#t4-rsearch').fill('');}
 if(cls)await page.locator('[data-plate-choice="kind"]',{hasText:new RegExp(`^${cls}$`)}).tap();
 // Region and kana are shown in the screen's language; pick them by the stored Japanese value.
 if(kana)await page.locator(`[data-plate-choice="kana"][data-value="${kana}"]`).tap();};
const startPage=async(browser,served,options={})=>{
 const context=await browser.newContext({viewport:{width:1200,height:719},isMobile:true,hasTouch:true});
 const page=await context.newPage(),backend=createFakeFieldBackend({startCreated:true,catalogItems:items,...options});page.setDefaultTimeout(10000);await backend.install(page);
 const errors=[];page.on('pageerror',e=>errors.push(String(e)));
 await page.goto(served.origin);await pairAndHome(page);await openDetail(page);return {context,page,backend,errors};};

test('補改車牌 from the detail page',async t=>{
 const served=await serveFakeField(),browser=await chromium.launch(chromiumOptions);
 try{
  await t.test('the tab and the plate chip open the plate page; a corrected plate shows on the detail; a sent visit has to be sent again',async()=>{
   const {context,page,backend,errors}=await startPage(browser,served);
   try{
    // The draft's chip: number, 「車牌詳細 未入力」 and 「補う ＋」 when the details are missing; it is a button.
    assert.equal((await chip(page).textContent()).replace(/\s+/g,''),'0車牌詳細未入力補う＋');
    assert.equal(await chip(page).isDisabled(),false);assert.equal(await page.locator('[data-t4-detail] [data-seg="plate"]').isDisabled(),false);
    await oneRow(page);await send(page);
    assert.match(await page.locator('[data-send-office]').textContent(),/送信済み/);
    await openPlate(page,'chip');
    assert.equal(await page.locator('#t4-plate [data-seg="plate"]').count(),1,'the 車番・車牌｜明細 switch is on the plate page');
    assert.match(await page.locator('[data-amend-save]').textContent(),/明細へ戻る/);
    await typePlate(page,{number:'1234',region:'相模',cls:'300',kana:'さ'});
    await page.locator('[data-amend-save]').tap();await page.locator('[data-t4-detail]').waitFor();await settle(page);
    assert.deepEqual(backend.amendCalls,[{number:'1234',region:'相模',class:'300',kana:'さ'}]);
    await page.waitForFunction(()=>document.querySelector('#t4-platechip')?.textContent.includes('1234'));
    assert.equal((await chip(page).textContent()).replace(/\s+/g,''),'1234相模300さ直す');
    // Sent before the change: back to 送信, told to send again; the server's field part is weighing again.
    assert.equal(backend.whole.fieldState.fieldPart.status,'weighing');
    assert.match(await page.locator('[data-send-office]').textContent(),/^送信/);assert.doesNotMatch(await page.locator('[data-send-office]').textContent(),/送信済み/);
    await page.locator('[data-resend-needed]').waitFor();
    await send(page);assert.equal(backend.whole.fieldState.fieldPart.status,'complete');
    assert.equal(await page.locator('[data-resend-needed]').count(),0);
    assert.deepEqual(errors,[]);
   }finally{await context.close();}
  });
  await t.test('an unchanged plate sends nothing; 「来場一覧」 saves and goes home with the new plate',async()=>{
   const {context,page,backend}=await startPage(browser,served);
   try{
    await openPlate(page,'tab');await page.locator('#t4-plate [data-seg="detail"]').tap();await page.locator('[data-t4-detail]').waitFor();
    assert.deepEqual(backend.amendCalls,[],'nothing changed, nothing sent');
    await openPlate(page,'tab');await typePlate(page,{number:'77'});
    await page.locator('[data-return-arrivals]').tap();await page.locator('[data-visit-id]').first().waitFor();
    assert.deepEqual(backend.amendCalls,[{number:'77',region:null,class:null,kana:null}]);
    await page.waitForFunction(()=>document.querySelector('[data-visit-id]')?.textContent.includes('77'));
   }finally{await context.close();}
  });
  await t.test('a refusal keeps the plate page with the reason (four languages) and a way back without the change',async()=>{
   const {context,page,backend}=await startPage(browser,served);
   try{
    const reasons={ja:'内場で処理中のため、車牌は変更できません。',zh:'内场正在处理，车牌不能修改。',en:'The office is already working on this arrival, so the plate cannot be changed.',vi:'Văn phòng đang xử lý lượt xe này nên không thể sửa biển số.'};
    for(const [locale,reason] of Object.entries(reasons)){
     await openPlate(page,'chip');
     if(locale!=='ja'){await page.locator('#t4-plate .t4-lang button',{hasText:{zh:'中',en:'EN',vi:'VI'}[locale]}).tap();}
     await typePlate(page,{kana:'あ'});backend.refuseNextWrite('WORK_HAS_ASSOCIATIONS');
     await page.locator('[data-amend-save]').tap();
     await page.locator('[data-amend-refused="FIELD_WORK_HAS_ASSOCIATIONS"]').waitFor();
     assert.equal(await page.locator('#t4-plate[data-plate-mode="amend"]').count(),1,'still on the plate page');
     assert.match(await page.locator('#t4-plateHint').textContent(),new RegExp(reason.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')));
     await page.locator('[data-amend-without-change]').tap();await page.locator('[data-t4-detail]').waitFor();
     assert.equal((await chip(page).textContent()).includes('あ'),false,'the plate did not change');
    }
   }finally{await context.close();}
  });
  await t.test('a lost answer is settled by 結果を確認 (the existing recovery), never sent twice',async()=>{
   const {context,page,backend}=await startPage(browser,served);
   try{
    await openPlate(page,'chip');await typePlate(page,{number:'4321'});backend.loseNextWrite();
    await page.locator('[data-amend-save]').tap();await page.locator('[data-t4-detail]').waitFor();
    await page.locator('.t4-toast[data-kind="plateUnknown"]').waitFor();
    const writes=()=>backend.requests.filter(r=>r.path==='shared-work/business-write'&&r.body?.command?.type==='amendPlate').length;
    assert.equal(writes(),1);
    await page.locator('.t4-toast[data-kind="plateUnknown"] [data-query="querySubmit"]').tap();
    await page.waitForFunction(()=>document.querySelector('#t4-platechip')?.textContent.includes('4321'));
    assert.equal(writes(),1,'queried, not sent again');
   }finally{await context.close();}
  });
 }finally{await browser.close();await served.close();}
});
