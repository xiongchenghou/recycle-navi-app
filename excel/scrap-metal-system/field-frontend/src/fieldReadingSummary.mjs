import {calculateFieldFiveMeasurement} from './fieldFiveMeasurement.mjs';
// Pure display helpers for the connected detail cards. Amounts are exact decimal strings from the verified view;
// they are added as scaled integers, never as floating point, and nothing here changes what is stored.
const DECIMAL = /^-?\d+(\.\d+)?$/;
const scaleOf = text => (text.split('.')[1] || '').length;
const toUnits = (text, scale) => { const negative = text.startsWith('-'), [whole, frac = ''] = text.replace('-', '').split('.'); const n = BigInt(whole + frac.padEnd(scale, '0')); return negative ? -n : n; };
const format = (units, scale) => {
  const negative = units < 0n, digits = (negative ? -units : units).toString().padStart(scale + 1, '0');
  return `${negative ? '-' : ''}${scale ? `${digits.slice(0, -scale)}.${digits.slice(-scale)}` : digits}`;
};
const positive = text => typeof text === 'string' && DECIMAL.test(text) && /[1-9]/.test(text.replace('-', ''));

// Net = gross − deduction on the exact decimal strings of the recorded source (snapshot grossDecimal/deductionDecimal),
// kept at their larger scale. The double recorded_value is never used for display. null when either is not a decimal.
export function exactNet(gross, deduction) {
  if (typeof gross !== 'string' || typeof deduction !== 'string' || !DECIMAL.test(gross) || !DECIMAL.test(deduction)) return null;
  const scale = Math.max(scaleOf(gross), scaleOf(deduction));
  return format(toUnits(gross, scale) - toUnits(deduction, scale), scale);
}
// No raw normalization: absence is legacy/zero-compatible only while calculating.
export function readingMeasurement(row,currentDraft=null){
 const original=row.original,raw=currentDraft||(row.recorded?{weight:original?.gross,deductionWeight:original?.deduction,unitCode:original?.unit,...(original?.measurementVersion===2?{tareWeight:original.tare,dustRate:original.dustRate}:{})}:row.raw||{});
 const full=Object.hasOwn(raw,'tareWeight')||Object.hasOwn(raw,'dustRate');
 if(full){try{return calculateFieldFiveMeasurement({...raw,unitCode:raw.unitCode||'kg'},{preview:true});}catch{return null;}}
 const canon=v=>typeof v==='string'&&v.length<=128&&/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(v)?v.startsWith('.')?'0'+v:v.endsWith('.')?v.slice(0,-1):v:null;
 const gross=canon(raw.weight),deduction=canon(raw.deductionWeight||'0');
 if(gross===null||deduction===null)return null;
 const net=exactNet(gross,deduction);return {grossDecimal:gross,tareDecimal:'0',dustRateDecimal:'0',deductionDecimal:deduction,dustDecimal:'0',netDecimal:net,valid:net!==null&&!net.startsWith('-')};
}
export function readingDisplay(row) {
  const recorded = row.recorded === true;
  const gross = recorded ? row.original?.gross : row.raw?.weight;
  const deduction = recorded ? row.original?.deduction : row.raw?.deductionWeight;
  return {
    recorded, name: row.name || null, missingItem: !row.productId && !row.name,
    gross: gross === undefined || gross === null || gross === '' ? null : gross, missingWeight: gross === undefined || gross === null || gross === '',
    unit: (recorded ? row.original?.unit : row.raw?.unitCode) || null,
    deduction: positive(deduction) ? deduction : null,
    net: recorded && row.net?.value !== undefined ? row.net.value : null,
  };
}

// Totals over the recorded kg rows only (drafts and counted units are not weights); null when there is nothing to total
// or any value cannot be read exactly, so a wrong number is never shown.
export function readingTotals(rows) {
  const kg = rows.filter(row => row.recorded === true && row.original?.unit === 'kg' && row.net?.unit === 'kg');
  if (!kg.length) return null;
  const values = kg.flatMap(row => [row.original.gross, row.original.deduction, row.net.value]);
  if (!values.every(value => typeof value === 'string' && DECIMAL.test(value))) return null;
  const scale = Math.max(...values.map(scaleOf));
  const sum = pick => format(kg.reduce((total, row) => total + toUnits(pick(row), scale), 0n), scale);
  // Only recorded rows count as items: an unrecorded draft is not part of the weighing yet.
  const products = new Set(rows.filter(row => row.recorded === true).map(row => row.productId || row.name).filter(Boolean));
  return { items: products.size, gross: sum(row => row.original.gross), deduction: sum(row => row.original.deduction), net: sum(row => row.net.value), unit: 'kg' };
}
