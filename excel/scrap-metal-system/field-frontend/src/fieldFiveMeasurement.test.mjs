import test from 'node:test';
import assert from 'node:assert/strict';
import {calculateFieldFiveMeasurement as calculate,verifyFieldFiveMeasurementSource as verify} from './fieldFiveMeasurement.mjs';
const raw=(weight='85.2',tareWeight='5.2',dustRate='5',deductionWeight='3.2',unitCode='kg')=>({weight,tareWeight,dustRate,deductionWeight,unitCode});
test('five-measurement exact PC parity, HALF_UP dust/net rounding and zero boundary',()=>{
 for(const [input,dust,net] of [
  [raw(),'4','72.8'],[raw('1.41','0','50','0'),'0.71','0.7'],[raw('100','10','10','81'),'9','0'],
  [raw('0.005','0','0','0'),'0','0.01'],[raw('99999.9','0','100','0'),'99999.9','0'],
  [raw('0.3','0.1','0','0.1'),'0','0.1'],[raw('1','0','0','0.999'),'0','0'],
 ]){const actual=calculate(input);assert.equal(actual.dustDecimal,dust);assert.equal(actual.netDecimal,net);assert.equal(actual.valid,true);}
});
test('five-measurement raw scales are retained without mutating absent optional fields',()=>{
 const input={weight:'085.200',unitCode:'kg'},before=structuredClone(input),actual=calculate(input);
 assert.deepEqual(input,before);assert.deepEqual(Object.keys(input),['weight','unitCode']);
 assert.equal(actual.grossDecimal,'85.200');assert.equal(actual.tareDecimal,'0');assert.equal(actual.dustRateDecimal,'0');assert.equal(actual.deductionDecimal,'0');
 assert.equal(calculate(raw('85.2','05.200','5.00','3.200')).tareDecimal,'5.200');
 assert.equal(calculate(raw('1.','', '', '')).netDecimal,'1');assert.equal(calculate(raw('.5','0','0','0')).netDecimal,'0.5');
 assert.equal(Object.isFrozen(actual),true);
});
test('five-measurement rejects over-deduction before rounding; preview never grants valid status',()=>{
 for(const input of [raw('100','10','10','81.01'),raw('100','10','10','81.00000000000000000001'),raw('1','2','0','0')]){
  assert.throws(()=>calculate(input),TypeError);const preview=calculate(input,{preview:true});assert.equal(preview.valid,false);assert.equal(preview.netDecimal,'0');
 }
});
test('five-measurement exact ranges and nonkg preserve no hidden kg adjustments',()=>{
 for(const input of [raw('100000'),raw('99999.900000000000001'),raw('1','0','100.00000000000001','0'),raw('1','0','-0.1','0'),raw('1','0','5','0','本'),raw('1','0.001','0','0','本'),raw('1','0','0','0.001','本')])
  for(const preview of [false,true])assert.throws(()=>calculate(input,{preview}),TypeError);
 assert.equal(calculate(raw('3','0.00','0','0','本')).netDecimal,'3');
 for(const value of [undefined,null,0,NaN,'-','1e1',' 1','', '1..0','0.'+'0'.repeat(128)])assert.throws(()=>calculate({...raw(),weight:value}),TypeError);
});
test('five-measurement source validates version2 original decimals and one final Double conversion',()=>{
 const s={measurementVersion:2,grossDecimal:'85.200',tareDecimal:'5.200',dustRateDecimal:'5.00',deductionDecimal:'3.200',unitCode:'kg'},before=structuredClone(s);
 assert.equal(verify(s,72.8).netDecimal,'72.8');assert.deepEqual(s,before);assert.throws(()=>verify(s,82),TypeError);
 for(const patch of [{measurementVersion:1},{measurementVersion:'2'},{tareDecimal:undefined},{dustRateDecimal:'5.'},{grossDecimal:'085.2'},{deductionDecimal:'3e0'}])assert.throws(()=>verify({...s,...patch}),TypeError);
 assert.throws(()=>verify({...s,grossDecimal:'0',tareDecimal:'0',dustRateDecimal:'0',deductionDecimal:'0'},-0),TypeError);
});
test('five-measurement input/source getters are never executed',()=>{
 for(const [fn,input,key] of [[calculate,raw(),'dustRate'],[verify,{measurementVersion:2},'measurementVersion']]){
  let calls=0;Object.defineProperty(input,key,{enumerable:true,get(){calls++;throw Error('getter');}});
  assert.throws(()=>fn(input),TypeError);assert.equal(calls,0);
 }
});
