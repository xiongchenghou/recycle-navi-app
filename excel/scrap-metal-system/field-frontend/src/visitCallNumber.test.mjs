import test from 'node:test';
import assert from 'node:assert/strict';
import { japanDate, reserveCallNumber, callLabel } from './visitCallNumber.mjs';
const storage = () => { const data=new Map();return {getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,value)}; };
test('Japan midnight resets new numbers without changing existing visits',()=>{
 const s=storage(), before=new Date('2026-09-24T14:59:59Z'), after=new Date('2026-09-24T15:00:00Z');
 assert.equal(japanDate(before),'2026-09-24');assert.equal(japanDate(after),'2026-09-25');
 const old=reserveCallNumber([],s,before);
 assert.equal(reserveCallNumber([old],s,after).callNumber,1);
 assert.equal(callLabel(old),'来場 1 番 · 2026-09-24');
});
test('voided numbers and persisted high-water marks are never reused',()=>{
 const s=storage(),now=new Date('2026-09-24T10:00:00Z');
 const visits=[{callDate:'2026-09-24',callNumber:8,archived:true}];
 assert.equal(reserveCallNumber(visits,s,now).callNumber,9);
 assert.equal(reserveCallNumber([],s,now).callNumber,10);
});
test('invalid or unavailable storage fails instead of silently recycling',()=>{
 const s=storage();s.setItem('bubble-call-sequence:2026-09-24','bad');
 assert.throws(()=>reserveCallNumber([],s,new Date('2026-09-24T10:00:00Z')));
 assert.throws(()=>reserveCallNumber([],{getItem:()=>null,setItem:()=>{throw Error('full')}}));
});
