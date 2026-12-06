import {mkdirSync,writeFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {chromium,chromiumOptions} from './browserRuntime.mjs';
import {createFakeFieldBackend} from './fakeFieldBackend.mjs';
import {serveFakeField,pairAndHome,fieldRoot} from './serveFakeField.mjs';

// Draft-against-product comparison for the T4 screens (v19 rev3, 大王 定稿).
// Same viewport (1200×719 and 720×1199, DPR 1.5), same state, two pages: the approved draft (file://) and the real
// FIELD build on the synthetic wire. For every paired element it compares the computed style (font family/size/weight,
// colour, background, borders, radius, padding) and the box (x, y, width, height; >1px is a difference), records the
// font the browser actually used for key elements, writes both screenshots and a pixel-difference image, and lists
// every difference. Text that differs because the data differs is listed separately (with the boxes it moves).
// Run: CHROMIUM=... node tests/browser/v19-style-diff.mjs   (V19_DRAFT overrides the draft path; FIELD_DIST reuses a build)
const draftPath=process.env.V19_DRAFT||'/Users/kuma/recycle-navi/docs/claude-coordination/handoff/D-drafts-20261011/field-entry-v20.html';
if(!existsSync(draftPath))throw new Error(`draft not found: ${draftPath}`);
const out=join(fieldRoot,'output','v19-pairs');mkdirSync(out,{recursive:true});
const VIEWPORTS=[{width:1200,height:719},{width:720,height:1199}].filter(v=>!process.env.V19_VIEWPORTS||process.env.V19_VIEWPORTS.split(',').includes(String(v.width)));
const ONLY=process.env.V19_STATES?.split(',');

// Draft selector -> product selector. Default: every .class -> .t4-class, #id -> #t4-id, under [data-t4].
const rename=s=>s.replace(/\.(-?[_a-zA-Z][\w-]*)/g,'.t4-$1').replace(/#(-?[_a-zA-Z][\w-]*)/g,'#t4-$1');
const product=s=>`[data-t4] ${rename(s)}`;
const OVERRIDE={'.menu':'[data-t4] summary.t4-menu','.zone h2 span:last-child':'[data-t4] .t4-zone h2 .t4-movenote','#plateMode':'[data-t4] .t4-platemode'};
const PROPS=['fontFamily','fontSize','fontWeight','color','backgroundColor','borderTopWidth','borderTopStyle','borderTopColor','borderRightWidth','borderRightColor',
 'borderBottomWidth','borderBottomColor','borderLeftWidth','borderLeftColor','borderTopLeftRadius','borderTopRightRadius','borderBottomRightRadius','borderBottomLeftRadius',
 'paddingTop','paddingRight','paddingBottom','paddingLeft','lineHeight','textAlign','boxShadow','opacity'];
const BOX=['x','y','width','height'];

const SCREEN={home:'#home',plate:'#plate',detail:'#detail'};
const COMMON_TOP=['.topbar','.backhome','.grow','.lang','.lang svg','.lang button'];
const SEL={
 home:['.home-head','#newbtn','.hright','.badge','.lang','.lang svg','.lang button','.menu','.zone','.zone h2','#homecount','.zone h2 span:last-child','.cars','.carwrap','.tk','.tk-art','.tk-plate','.tk-pt','.tk-pt span','.tk-pb','.tk-kana','.tk-pb b','.tk-state','.tk-state b','.tk-state span','.tk-no','.xbtn','.xbtn svg'],
 plate:[...COMMON_TOP,'#plateMode','.platebody','.panel','.panel h3','.panel h3 .req','.panel h3 .clr','.pvw','.pvw .t','.pvw .b','.pvw .k','.mis','.kp','.kp button','.search','.lbl','#regions','#regions .chip','.h3sub','.cgrid2','.cgrid2 .c','.kin','.kinh','.kdisp','.kdisp i','.kpad','.kpad button','#kanas','.krow','.krow .rl','.krow .kana','.foot','.foot .left','.foot .mid','.foot .go','.foot .go small'],
 detail:[...COMMON_TOP,'.seg','.seg button','.seg .dot','.platechip','.platechip .no','.platechip .det','.platechip .need','.band','.tablewrap','table','th','th small','#rows tr','#rows td','#rows td .u','#rows .hint0','#rows .ph','#rows .nn','#rows td.del button','#rows td.calc>span:first-child','.callout','.addrow','.foot','.foot .left','.foot .mid','.ftot','.ftot small','.ftot b','.ftot b i','.foot .go','.foot .go small'],
 pop:['#scrim','#pop','.popt','.popt .lab','.popt .val','.popt .res','.pad','.pad button','#rows td.cell.act'],
};
const STATES=[
 {name:'home-2cars',screen:'home',sel:SEL.home},
 {name:'plate-new',screen:'plate',sel:SEL.plate},
 {name:'plate-eng',screen:'plate',sel:SEL.plate},
 {name:'detail-empty',screen:'detail',sel:SEL.detail},
 {name:'detail-2rows',screen:'detail',sel:SEL.detail},
 {name:'detail-keypad',screen:'detail',sel:[...SEL.detail,...SEL.pop]},
 {name:'detail-missing',screen:'detail',sel:SEL.detail},
 {name:'detail-sent',screen:'detail',sel:SEL.detail},
 // Guide §13 / v19 additions: empty home, a full class number (keys greyed), other interface languages.
 {name:'home-empty',screen:'home',sel:SEL.home,backend:{startCreated:false,extraCars:0}},
 {name:'plate-full',screen:'plate',sel:SEL.plate},
 {name:'home-2cars-zh',screen:'home',sel:SEL.home,lang:'zh',base:'home-2cars'},
 {name:'plate-new-en',screen:'plate',sel:SEL.plate,lang:'en',base:'plate-new'},
 {name:'detail-2rows-vi',screen:'detail',sel:SEL.detail,lang:'vi',base:'detail-2rows'},
 // The item picker with the draft's six categories as the catalog (this terminal's recent list cleared first).
 {name:'detail-picker',screen:'detail',sel:['.picker','.picker .top','.picker .same','.picker .s','.board','.col','.col h4','.tile'],
  // The product's own leading column (this terminal's recent items) has no draft counterpart; the category columns are compared.
  override:{'.col':'[data-t4] .t4-col:not([data-recent-items])','.col h4':'[data-t4] .t4-col:not([data-recent-items]) h4','.tile':'[data-t4] .t4-col:not([data-recent-items]) .t4-tile'},backend:{catalogItems:(()=>{let id=200;const m=r=>'a'.repeat(64);
  return [['鉄',['鉄くず','H2','H1','鋳物']],['銅',['ピカ銅','込銅','真鍮','砲金']],['アルミ',['アルミ缶','サッシ','アルミ雑']],['ステン',['SUS304','SUS430']],['非鉄',['鉛','亜鉛','雑線']],['その他',['基板','モーター','バッテリー']]]
   .flatMap(([category,names],c)=>names.map(name=>({productId:String(++id),name,categoryId:'c'+c,category,unitCode:'kg',unitState:'RESOLVED',defaultWeightDeductionRaw:'0',defaultDustRateRaw:null,masterRevision:m()})));})()}},
].filter(s=>!ONLY||ONLY.includes(s.name));

// ---- draft states (the draft's own functions, data matched to the synthetic backend) ----
const DRAFT_DATA=`(()=>{const rows=r=>{while(r.length<7)r.push(blankRow());return r};
 visits=[{id:1,no:'0',region:'',cls:'',kana:'',sent:false,rows:rows([])},{id:2,no:'1000',region:'相模',cls:'300',kana:'さ',sent:false,rows:rows([{name:'ピカ銅',g:'85.2',t:'',r:'',d:''},{name:'真鍮',g:'63.2',t:'',r:'',d:''}])}];
 window.__rows=rows;
 // The draft's region list is a mock; the product shows the PC's shared list (16 without a shop ranking). Same data both sides.
 COMMON.splice(0,COMMON.length,'相模','横浜','湘南','川崎','品川','多摩','八王子','練馬','足立','大宮','所沢','川越','川口','千葉','習志野','船橋');})()`;
const draftSetup={
 'home-2cars':`${DRAFT_DATA};go('home')`,
 'plate-new':`${DRAFT_DATA};openPlate('new')`,
 'plate-eng':`${DRAFT_DATA};openPlate('new');draft.no='1234';draft.cls='31';engMode=true;renderPlate()`,
 'detail-empty':`${DRAFT_DATA};cur=1;go('detail')`,
 'detail-2rows':`${DRAFT_DATA};visits[0].rows=__rows([{name:'ピカ銅',g:'85.2',t:'',r:'',d:''},{name:'真鍮',g:'63.2',t:'',r:'',d:''}]);cur=1;go('detail')`,
 'detail-keypad':`${DRAFT_DATA};visits[0].rows=__rows([{name:'ピカ銅',g:'85.2',t:'',r:'',d:''},{name:'真鍮',g:'63.2',t:'',r:'',d:''}]);cur=1;go('detail');sel(1,'g',document.querySelector('td[data-r="1"][data-f="g"]'))`,
 'detail-missing':`${DRAFT_DATA};visits[0].rows=__rows([{name:'',g:'12',t:'',r:'',d:''}]);cur=1;go('detail');$('sendbtn').click()`,
 'home-empty':`${DRAFT_DATA};visits=[];go('home')`,
 'detail-picker':`${DRAFT_DATA};visits[0].rows=__rows([{name:'ピカ銅',g:'85.2',t:'',r:'',d:''},{name:'真鍮',g:'63.2',t:'',r:'',d:''}]);cur=1;go('detail');document.getElementById('same').textContent='前と同じ　真鍮';openPick()`,
 'plate-full':`${DRAFT_DATA};openPlate('new');draft.no='1234';draft.cls='30A';renderPlate()`,
 'detail-sent':`${DRAFT_DATA};visits[0].rows=__rows([{name:'ピカ銅',g:'85.2',t:'',r:'',d:''},{name:'真鍮',g:'63.2',t:'',r:'',d:''}]);visits[0].sent=true;cur=1;go('detail')`,
};

// ---- product states (real taps on the real build) ----
const settle=async page=>{await page.waitForFunction(()=>{const d=document.querySelector('[data-t4-detail]')?.dataset;return !d||d.pending==='0'&&!('buf' in d);},null,{timeout:15000});};
const keys=async(page,text)=>{for(const k of text)await page.locator(`[data-floating-keypad] [data-key="${k}"]`).tap();};
const typeWeight=async(page,cell,text)=>{await cell.tap();await page.locator('[data-floating-keypad]').waitFor();await keys(page,text);await page.locator('[data-floating-keypad] [data-key="Enter"]').tap();
 await page.waitForFunction(()=>!document.querySelector('[data-floating-keypad]'));await settle(page);};
const pickNext=async(page,name)=>{await page.locator('[data-next-empty="true"] [data-et-name]').tap();await page.locator('[data-item-picker] [data-pick="list"]').filter({hasText:new RegExp(`^${name}$`)}).tap();
 await page.waitForFunction(()=>!document.querySelector('[data-item-picker]'));await settle(page);};
const openDetail=async page=>{await page.locator('[data-visit-id]').first().tap();await page.locator('[data-t4-detail]').waitFor();await settle(page);};
const twoRows=async page=>{await openDetail(page);
 await pickNext(page,'ピカ銅');await typeWeight(page,page.locator('#t4-rows tr').nth(0).locator('[data-et-weight]'),'85.2');
 await pickNext(page,'真鍮');await typeWeight(page,page.locator('#t4-rows tr').nth(1).locator('[data-et-weight]'),'63.2');};
const productSetup={
 'home-2cars':async page=>{await page.waitForFunction(()=>document.querySelectorAll('[data-visit-id]').length===2&&[...document.querySelectorAll('[data-visit-id]')].every(c=>c.dataset.truckStage!=='sent'));},
 'plate-new':async page=>{await page.locator('[data-home-new]').tap();await page.locator('[data-arrival-t4]').waitFor();},
 'plate-eng':async page=>{await page.locator('[data-home-new]').tap();await page.locator('[data-arrival-t4]').waitFor();
  for(const k of '1234')await page.locator(`[data-number-key="${k}"]`).tap();for(const k of '31')await page.locator(`[data-class-key="${k}"]`).tap();await page.locator('[data-class-key="E"]').tap();},
 'detail-empty':openDetail,
 'detail-2rows':twoRows,
 'detail-keypad':async page=>{await twoRows(page);await page.locator('#t4-rows tr').nth(1).locator('[data-et-weight]').tap();await page.locator('[data-floating-keypad]').waitFor();await page.waitForTimeout(400);},
 'detail-missing':async page=>{await openDetail(page);await typeWeight(page,page.locator('[data-add-weight="true"]'),'12');await page.locator('[data-send-office]').tap();await page.locator('[data-et-name][data-attention="true"]').waitFor();},
 'detail-picker':async page=>{await twoRows(page);await page.evaluate(()=>{try{localStorage.removeItem('jinwa-field-item-usage-v1');}catch{}});
  await page.locator('[data-next-empty="true"] [data-et-name]').tap();await page.locator('[data-item-picker]').waitFor();await page.waitForTimeout(300);},
 'home-empty':async page=>{await page.locator('[data-home-new]').waitFor();await page.waitForTimeout(300);},
 'plate-full':async page=>{await page.locator('[data-home-new]').tap();await page.locator('[data-arrival-t4]').waitFor();
  for(const k of '1234')await page.locator(`[data-number-key="${k}"]`).tap();for(const k of '30')await page.locator(`[data-class-key="${k}"]`).tap();
  await page.locator('[data-class-key="E"]').tap();await page.locator('[data-class-key="A"]').tap();},
 'detail-sent':async page=>{await twoRows(page);await page.locator('[data-send-office]').tap();await page.locator('[data-send-dialog] [data-dialog-confirm]').tap();await page.locator('[data-detail-sent]').waitFor();await settle(page);},
};

// ---- measurement ----
const collect=(page,list,isProduct,screen,extra={})=>page.evaluate(({list,props,isProduct,screen,override})=>{
 const rename=s=>s.replace(/\.(-?[_a-zA-Z][\w-]*)/g,'.t4-$1').replace(/#(-?[_a-zA-Z][\w-]*)/g,'#t4-$1');
 const out={};
 for(const s of list){
  const query=isProduct?(override[s]||`[data-t4] ${rename(s)}`):(s.startsWith('#pop')||s.startsWith('#scrim')||s.startsWith('.popt')||s.startsWith('.pad')||/^\.(picker|board|col|tile)/.test(s)?s:`${screen} ${s}`);
  out[s]=[...document.querySelectorAll(query)].filter(el=>{const st=getComputedStyle(el);return st.display!=='none'&&st.visibility!=='hidden';}).map(el=>{
   const c=getComputedStyle(el),b=el.getBoundingClientRect(),v={};for(const p of props)v[p]=c[p];
   return {...v,x:Math.round(b.x*10)/10,y:Math.round(b.y*10)/10,width:Math.round(b.width*10)/10,height:Math.round(b.height*10)/10,text:(el.innerText||el.textContent||'').trim().replace(/\s+/g,' ').slice(0,80)};});
 }
 return out;
},{list,props:PROPS,isProduct,screen,override:{...OVERRIDE,...extra}});
async function renderedFonts(page,selectors){
 const cdp=await page.context().newCDPSession(page);await cdp.send('DOM.enable');await cdp.send('CSS.enable');
 const {root}=await cdp.send('DOM.getDocument',{depth:-1}),res={};
 for(const [label,sel] of selectors){try{const {nodeId}=await cdp.send('DOM.querySelector',{nodeId:root.nodeId,selector:sel});if(!nodeId){res[label]=null;continue;}
  const {fonts}=await cdp.send('CSS.getPlatformFontsForNode',{nodeId});res[label]=fonts.map(f=>`${f.familyName}${f.isCustomFont?' (web)':''}×${f.glyphCount}`).join(', ');}catch(e){res[label]=`error ${e.message}`;}}
 await cdp.detach();return res;
}
async function pixelDiff(browser,a,b,file){
 const page=await browser.newPage();
 const r=await page.evaluate(async([a,b])=>{const load=src=>new Promise(ok=>{const i=new Image();i.onload=()=>ok(i);i.src=src;});const [ia,ib]=await Promise.all([load(a),load(b)]);
  const w=Math.max(ia.width,ib.width),h=Math.max(ia.height,ib.height),c=document.createElement('canvas');c.width=w;c.height=h;const x=c.getContext('2d');
  x.drawImage(ia,0,0);const da=x.getImageData(0,0,w,h);x.clearRect(0,0,w,h);x.drawImage(ib,0,0);const db=x.getImageData(0,0,w,h);const o=x.createImageData(w,h);let n=0;
  for(let i=0;i<da.data.length;i+=4){const d=Math.abs(da.data[i]-db.data[i])+Math.abs(da.data[i+1]-db.data[i+1])+Math.abs(da.data[i+2]-db.data[i+2]);
   if(d>48){n++;o.data[i]=255;o.data[i+1]=0;o.data[i+2]=80;o.data[i+3]=255;}else{const g=(da.data[i]+da.data[i+1]+da.data[i+2])/3;o.data[i]=o.data[i+1]=o.data[i+2]=200+g/5;o.data[i+3]=255;}}
  x.putImageData(o,0,0);return {changed:n,total:w*h,png:c.toDataURL('image/png')};},[`data:image/png;base64,${a.toString('base64')}`,`data:image/png;base64,${b.toString('base64')}`]);
 writeFileSync(file,Buffer.from(r.png.split(',')[1],'base64'));await page.close();return {changed:r.changed,ratio:Math.round(r.changed/r.total*10000)/100};
}
function compare(d,p){
 const style=[],box=[],text=[],count=[];
 for(const s of Object.keys(d)){
  const a=d[s],b=p[s]||[];
  if(a.length!==b.length)count.push(`${s}: draft ${a.length} / product ${b.length}`);
  for(let i=0;i<Math.min(a.length,b.length);i++){
   const id=`${s}[${i}]`,textDiffers=a[i].text!==b[i].text;
   if(textDiffers)text.push(`${id}: draft "${a[i].text}" / product "${b[i].text}"`);
   for(const k of PROPS)if(a[i][k]!==b[i][k])style.push(`${id} ${k}: draft ${a[i][k]} / product ${b[i][k]}`);
   for(const k of BOX)if(Math.abs(a[i][k]-b[i][k])>1)box.push(`${id} ${k}: draft ${a[i][k]} / product ${b[i][k]}${textDiffers?' (text differs)':''}`);
  }
 }
 return {style,box,text,count};
}
const FONT_PROBES=s=>({home:[['newbtn','#newbtn'],['plate serial','.tk-pb b'],['state','.tk-state b']],plate:[['preview','.pvw .b'],['class','.cgrid2 .c'],['kana','.krow .kana']],
 detail:[['header','th'],['cell','#rows td.cell'],['send','.foot .go'],['total','.ftot b']]})[s];

const served=await serveFakeField();
const browser=await chromium.launch(chromiumOptions);
const summary=[];
try{
 for(const viewport of VIEWPORTS){
  const vp=`${viewport.width}x${viewport.height}`;
  for(const state of STATES){
   const context=await browser.newContext({viewport,deviceScaleFactor:1.5,isMobile:true,hasTouch:true,reducedMotion:'reduce'});
   const draft=await context.newPage(),page=await context.newPage();page.setDefaultTimeout(10000);
   const errors=[];page.on('pageerror',e=>errors.push(String(e)));draft.on('pageerror',e=>errors.push('draft: '+String(e)));
   const backend=createFakeFieldBackend({startCreated:true,extraCars:1,discardEligible:true,extraPlates:[{number:'1000',region:'相模',class:'300',kana:'さ'}],
    catalogItems:[{productId:'201',name:'ピカ銅',categoryId:'c1',category:'銅',unitCode:'kg',unitState:'RESOLVED',defaultWeightDeductionRaw:'0',defaultDustRateRaw:null,masterRevision:'a'.repeat(64)},
     {productId:'202',name:'真鍮',categoryId:'c1',category:'銅',unitCode:'kg',unitState:'RESOLVED',defaultWeightDeductionRaw:'0',defaultDustRateRaw:null,masterRevision:'a'.repeat(64)}],...state.backend});
   await backend.install(page);
   try{
    await page.addInitScript(()=>{try{localStorage.setItem('jinwa-field-card-summary-v1',JSON.stringify({'00000000-0000-4000-8000-000000000900':[{name:'ピカ銅',value:85.2,unit:'kg'},{name:'真鍮',value:63.2,unit:'kg'}]}));}catch{}});
    const setupName=state.base||state.name;
    if(state.lang)await page.addInitScript(lang=>{try{localStorage.setItem('jinwa-field-locale-v1',lang);}catch{}},state.lang);
    await page.goto(served.origin);await pairAndHome(page);await productSetup[setupName](page);
    await draft.goto(pathToFileURL(draftPath).href);await draft.evaluate(draftSetup[setupName]);
    if(state.lang)await draft.evaluate(lang=>setLang(lang),state.lang);
    await draft.evaluate(()=>{document.getElementById('notebox').style.display='none';}); // the draft's review annotation is not a screen element
    await Promise.all([page.evaluate(()=>document.fonts.ready),draft.evaluate(()=>document.fonts.ready)]);
    await page.waitForTimeout(250);await draft.waitForTimeout(250);
    const screen=SCREEN[state.screen];
    const [d,p]=await Promise.all([collect(draft,state.sel,false,screen),collect(page,state.sel,true,screen,state.override)]);
    const result=compare(d,p);
    const probes=FONT_PROBES(state.screen),fonts={draft:await renderedFonts(draft,probes.map(([l,s])=>[l,`${screen} ${s}`])),product:await renderedFonts(page,probes.map(([l,s])=>[l,`[data-t4] ${rename(s)}`]))};
    const blues=await page.evaluate(()=>{const set=new Set();for(const el of document.querySelectorAll('[data-t4], [data-t4] *')){if(!el.getClientRects().length)continue;const c=getComputedStyle(el);for(const v of [c.color,c.backgroundColor,c.borderTopColor])if(/^rgb\((\d+), (\d+), (\d+)\)$/.test(v)){const [r,g,b]=v.match(/\d+/g).map(Number);if(b>150&&b-r>80&&b-g>40)set.add(v);}}return [...set];});
    // Guide §5: no older FIELD class inside the T4 scope (the existing ≡ menu body is the one known exception).
    const foreign=await page.evaluate(()=>[...new Set([...document.querySelectorAll('[data-t4] [class]')].filter(el=>!el.closest('.c-field-connection-menu-body'))
     .flatMap(el=>[...el.classList]).filter(c=>!c.startsWith('t4-')))]);
    const base=join(out,`${state.name}-${vp}`);
    const [shotD,shotP]=[await draft.screenshot({path:`${base}-draft.png`}),await page.screenshot({path:`${base}-product.png`})];
    const pixels=await pixelDiff(browser,shotD,shotP,`${base}-diff.png`);
    const entry={state:state.name,viewport:vp,...result,fonts,blues,foreign,pixels,errors,unhandled:backend.unhandled};
    writeFileSync(`${base}.json`,JSON.stringify({entry,draft:d,product:p},null,1));
    summary.push(entry);
    console.log(`${state.name} ${vp}: style ${result.style.length} · box ${result.box.length} · count ${result.count.length} · text ${result.text.length} · pixels ${pixels.ratio}%${errors.length?` · errors ${errors.length}`:''}`);
   }catch(error){console.log(`${state.name} ${vp}: FAILED ${String(error).slice(0,300)}`);summary.push({state:state.name,viewport:vp,failed:String(error)});await page.screenshot({path:join(out,`${state.name}-${vp}-failure.png`)}).catch(()=>{});}
   finally{await context.close();}
  }
 }
}finally{await browser.close();await served.close();}
const lines=[];
for(const e of summary){lines.push(`## ${e.state} ${e.viewport}`);if(e.failed){lines.push('FAILED '+e.failed);continue;}
 for(const k of ['count','style','box','text'])for(const l of e[k])lines.push(`${k}: ${l}`);
 lines.push(`fonts draft: ${JSON.stringify(e.fonts.draft)}`,`fonts product: ${JSON.stringify(e.fonts.product)}`,`blues in product: ${e.blues.join(' ')}`,`non-t4 classes in the T4 scope: ${e.foreign.join(' ')||'none'}`,`pixels changed: ${e.pixels.changed} (${e.pixels.ratio}%)`);
 if(e.errors.length)lines.push('page errors: '+e.errors.join(' | '));if(e.unhandled?.length)lines.push('unhandled: '+e.unhandled.join(','));}
writeFileSync(join(out,'differences.txt'),lines.join('\n')+'\n');writeFileSync(join(out,'summary.json'),JSON.stringify(summary,null,1));
const totals=summary.reduce((t,e)=>({style:t.style+(e.style?.length||0),box:t.box+(e.box?.length||0),count:t.count+(e.count?.length||0),failed:t.failed+(e.failed?1:0)}),{style:0,box:0,count:0,failed:0});
console.log(`TOTAL style ${totals.style} · box ${totals.box} · count ${totals.count} · failed ${totals.failed} → ${join(out,'differences.txt')}`);
process.exitCode=totals.style+totals.box+totals.count+totals.failed?1:0;
