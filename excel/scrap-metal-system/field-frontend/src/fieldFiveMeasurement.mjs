// Exact v2 measurement arithmetic only. No raw mutation, transport, master
// defaults or permission inference. Legacy four-field sources keep their v1 math.
const fail=()=>{throw new TypeError('field five measurement: invalid measurement');};
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
function value(o,k,fallback){
 if(!o||![Object.prototype,null].includes(Object.getPrototypeOf(o)))fail();
 if(!own(o,k))return fallback;
 const d=Object.getOwnPropertyDescriptor(o,k);
 if(!d?.enumerable||!own(d,'value'))fail();
 return d.value;
}
function decimal(raw,optional=false){
 if(raw===''&&optional)raw='0';
 if(typeof raw!=='string'||raw.length>128||!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw))fail();
 let [whole,fraction='']=raw.split('.');whole=(whole||'0').replace(/^0+(?=\d)/,'');
 return {n:BigInt(whole+fraction),s:fraction.length,text:whole+(fraction?'.'+fraction:'')};
}
const pow=n=>10n**BigInt(n);
function subtract(a,b){const s=Math.max(a.s,b.s);return {n:a.n*pow(s-a.s)-b.n*pow(s-b.s),s};}
function compare(a,b){const n=subtract(a,b).n;return n<0n?-1:n>0n?1:0;}
const halfUp=(n,d)=>(n+d/2n)/d;
function cents(a){return a.s<=2?a.n*pow(2-a.s):halfUp(a.n,pow(a.s-2));}
function text(n,s){
 const digits=n.toString().padStart(s+1,'0');
 return s?`${digits.slice(0,-s)}.${digits.slice(-s)}`.replace(/0+$/,'').replace(/\.$/,''):digits;
}
export function calculateFieldFiveMeasurement(raw,{preview=false}={}){
 const gross=decimal(value(raw,'weight',undefined)),tare=decimal(value(raw,'tareWeight','0'),true),
  rate=decimal(value(raw,'dustRate','0'),true),deduction=decimal(value(raw,'deductionWeight','0'),true),unit=value(raw,'unitCode',undefined);
 if(typeof preview!=='boolean'||typeof unit!=='string'||!unit||compare(gross,{n:999999n,s:1})>0||compare(rate,{n:100n,s:0})>0||
  (unit!=='kg'&&(tare.n!==0n||rate.n!==0n||deduction.n!==0n)))fail();
 const base=subtract(gross,tare);
 // A negative base is an invalid temporary entry; only the UI preview may
 // display clamped zero. It never becomes a valid recorded measurement.
 const dustCents=base.n<0n?0n:halfUp(base.n*rate.n,pow(base.s+rate.s));
 const net=subtract(subtract(base,{n:dustCents,s:2}),deduction),valid=base.n>=0n&&net.n>=0n;
 if(!valid&&!preview)fail();
 return Object.freeze({grossDecimal:gross.text,tareDecimal:tare.text,dustRateDecimal:rate.text,deductionDecimal:deduction.text,
  dustDecimal:text(dustCents,2),netDecimal:valid?text(cents(net),2):'0',valid});
}
// Full source exact shape belongs to its ACK/snapshot decoder. This validates
// v2 arithmetic and, when supplied, the sole conversion to the wire Double net.
export function verifyFieldFiveMeasurementSource(source,recordedValue){
 if(value(source,'measurementVersion',undefined)!==2)fail();
 const raw={unitCode:value(source,'unitCode',undefined)};
 for(const [src,key] of [['grossDecimal','weight'],['tareDecimal','tareWeight'],['dustRateDecimal','dustRate'],['deductionDecimal','deductionWeight']]){
  const v=value(source,src,undefined);
  if(typeof v!=='string'||v.length>128||!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(v))fail();raw[key]=v;
 }
 const result=calculateFieldFiveMeasurement(raw);
 if(arguments.length>1&&!Object.is(Number(result.netDecimal),recordedValue))fail();
 return result;
}
