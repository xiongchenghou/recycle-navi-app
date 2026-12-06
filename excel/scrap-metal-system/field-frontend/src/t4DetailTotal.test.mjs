import test from 'node:test';
import assert from 'node:assert/strict';
import * as helpers from './t4DetailHelpers.mjs';
const draft=(key,weight,deductionWeight='',unitCode='kg')=>({key,recorded:false,raw:{weight,deductionWeight,unitCode}});
const recorded=(key,gross,deduction='0',unit='kg')=>({key,recorded:true,original:{gross,deduction,unit}});
test('T4 presentation total combines exact recorded and draft kg decimal strings',()=>{
 const rows=[recorded('r','1.2','0.2'),draft('d','12','2'),draft('tiny','0.20000000000000000001','0.1')];
 assert.equal(helpers.detailNetTotal(rows),'11.10000000000000000001');
 assert.equal(helpers.detailNetTotal([]),'0.0');
 assert.equal(helpers.detailNetTotal([draft('tail','12.')]),'12');
});
test('latest local buffered field replaces current snapshot value exactly once',()=>{
 const rows=[recorded('r','5.5','0.5'),draft('d','12','2')];
 const snapshot=structuredClone(rows);
 assert.equal(helpers.detailNetTotal(rows,'d',{weight:'20.1',deductionWeight:'2.1',unitCode:'kg'}),'23.0');
 assert.equal(helpers.detailNetTotal(rows,'r',{weight:'7',deductionWeight:'1',unitCode:'kg'}),'16');
 assert.deepEqual(rows,snapshot,'presentation total does not mutate persisted or recorded rows');
});
test('illegal decimals, deduction larger than gross and counting units never mix into kg total',()=>{
 const rows=[draft('valid','12','2'),draft('count','100','0','本'),recorded('rec-count','100','0','個'),draft('unknown','500','0',''),draft('badweight','12+2'),draft('baddeduction','12','no'),draft('negative','-4'),draft('overdeduction','12','13'),draft('overmax','100000','0')];
 assert.equal(helpers.detailNetTotal(rows),'10');
 assert.equal(helpers.detailNetTotal(rows,'valid',{weight:12,deductionWeight:'2',unitCode:'kg'}),'0.0','numeric coercion is forbidden');
});
