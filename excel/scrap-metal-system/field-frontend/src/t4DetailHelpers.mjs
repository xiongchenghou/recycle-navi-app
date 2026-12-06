import {exactNet,readingMeasurement} from './fieldReadingSummary.mjs';
const DECIMAL=/^(?:\d+(?:\.\d*)?|\.\d+)$/;
const complete=text=>DECIMAL.test(text);
const canonical=text=>text.startsWith('.')?`0${text}`:text.endsWith('.')?text.slice(0,-1):text;
// Only presentation arithmetic. Raw decimal input is unchanged; expressions
// commit one exact decimal through the existing reading controller.
export function evaluateDetailExpression(expression){
 if(typeof expression!=='string')return {ok:false};
 if(expression==='')return {ok:true,value:''};
 const text=expression.replaceAll('−','-').replaceAll('＋','+');
 if(complete(text))return {ok:true,value:text};
 const terms=text.match(/[+-]?(?:\d+(?:\.\d*)?|\.\d+)/g);
 if(!terms||terms.join('')!==text||terms.length<2||/[+-]$/.test(text))return {ok:false};
 const values=terms.map(term=>{const negative=term[0]==='-',body=canonical(term.replace(/^[+-]/,''));return {negative,body,scale:(body.split('.')[1]||'').length};});
 const scale=Math.max(...values.map(v=>v.scale));
 const sum=values.reduce((n,v)=>{const [w,f='']=v.body.split('.');const u=BigInt(w+f.padEnd(scale,'0'));return n+(v.negative?-u:u);},0n);
 const neg=sum<0n, digits=(neg?-sum:sum).toString().padStart(scale+1,'0');
 let value=scale?`${digits.slice(0,-scale)}.${digits.slice(-scale)}`:digits;
 if(scale)value=value.replace(/0+$/,'').replace(/\.$/,'');
 return {ok:true,value:(neg?'-':'')+value};
}
// The draft's placePop: the keypad (392 wide, its measured height) opens 8px below the tapped cell, or above it when it
// would pass the screen bottom less 44px, kept 8px inside the screen. ox/oy are its scale origin (the cell centre).
export function placeDetailPop(cell,height,viewport,width=392){
 const ph=height||470,vw=viewport.width,vh=viewport.height-44;
 let top=cell.bottom+8,below=true;
 if(top+ph>vh){top=cell.top-ph-8;below=false;}
 if(top<8)top=Math.max(8,vh-ph);
 const centre=cell.left+(cell.right-cell.left)/2,left=Math.min(Math.max(8,centre-width/2),vw-width-8);
 return {left,top,ox:centre-left,oy:below?0:ph,above:!below};
}
export function missingDetailFields(rows,currentKey=null,currentDraft=null){
 return rows.flatMap((row,index)=>{
  const current=row.key===currentKey&&currentDraft;
  const raw=current||row.raw||{},weight=current?raw.weight:row.recorded?row.original?.gross:raw.weight;
  const item=current?raw.itemId:row.productId;
  if(!item&&!weight)return [];
  if(!item)return [{key:row.key,ordinal:index+1,field:'itemId'}];
  if(!complete(weight||'')||!(Number(weight)>0))return [{key:row.key,ordinal:index+1,field:'weight'}];
  if(Object.hasOwn(raw,'tareWeight')||Object.hasOwn(raw,'dustRate')){
   const invalid=['tareWeight','dustRate','deductionWeight'].find(k=>raw[k]!==undefined&&raw[k]!==''&&(!complete(raw[k])||Number(raw[k])<0||Number(raw[k])>(k==='dustRate'?100:99999.9)));
   const measurement=readingMeasurement(row,current||raw);
   if(invalid||!measurement?.valid)return [{key:row.key,ordinal:index+1,field:invalid||(Number(raw.tareWeight)>Number(weight)?'tareWeight':'deductionWeight')}];
  }
  return [];
 });
}
export function detailRowNet(row,currentDraft=null){return readingMeasurement(row,currentDraft)?.netDecimal??null;}
// Include valid kg rows only, preserving exact decimal addition and source version.
export function detailNetTotal(rows,currentKey=null,currentDraft=null){
 let total='0',included=false;
 for(const row of rows){
  const current=row.key===currentKey?currentDraft:null,unit=current?current.unitCode:row.recorded?row.original?.unit:row.raw?.unitCode;
  if(unit!=='kg'&&!(current&&!current.itemId&&unit===''))continue;
  const measurement=readingMeasurement(row,current);if(!measurement?.valid||measurement.grossDecimal.length>128)continue;
  const [whole,fraction='']=measurement.grossDecimal.split('.');
  if(BigInt(whole+fraction)*10n>999999n*10n**BigInt(fraction.length))continue;
  total=exactNet(total,`-${measurement.netDecimal}`);included=true;
 }
 return included?total:'0.0';
}
