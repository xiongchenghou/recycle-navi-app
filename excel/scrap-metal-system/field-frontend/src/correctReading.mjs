import { catalog } from './catalog.mjs';
import { validateDeduction } from './visitRecords.mjs';

export function correctVisitReading(visit, edit, actor, time = new Date().toLocaleString('ja-JP')) {
  if (visit.archived) throw new Error('この来場は作業一覧から外されています。');
  if (JSON.stringify(visit.items) !== edit.expectedItems) throw new Error('記録が更新されました。現在の記録を開き直してください。');
  const source = visit.items.find(row => row.name === edit.sourceName);
  if (!source || !Number.isInteger(edit.index) || edit.index < 0 || edit.index >= source.weights.length) throw new Error('対象の計量が見つかりません。');
  const name = edit.name.trim(), weight = Number(edit.weight);
  if (!catalog.some(product => product.name === name)) throw new Error('商品マスタから品目を選択してください。');
  if (!Number.isFinite(weight) || weight <= 0) throw new Error('0 より大きい重量を入力してください。');
  const oldDeduction = source.deductions?.[edit.index] || 0;
  const deduction = validateDeduction(name, weight, edit.deduction ?? oldDeduction);
  const before = { name: source.name, weight: Number(source.weights[edit.index]) };
  if (name === before.name && weight === before.weight && deduction === oldDeduction) return visit;
  const tracked = Boolean(source.deductions || deduction);
  if (tracked) before.deduction = oldDeduction;
  const readingId=source.readingIds?.[edit.index];
  let items = visit.items.map(row => ({ ...row, weights: [...row.weights], ...(row.readingIds ? {readingIds:row.weights.map((_,index)=>row.readingIds[index]??null)} : {}), ...(row.deductions ? {deductions:[...row.deductions]} : {}), recorders: row.weights.map((_,index)=>row.recorders?.[index]||row.by) }));
  const sourceCopy = items.find(row => row.name === edit.sourceName);
  if (name === source.name) {
    sourceCopy.weights[edit.index] = weight;
    if (tracked) { sourceCopy.deductions = sourceCopy.weights.map((_,i)=>sourceCopy.deductions?.[i]||0); sourceCopy.deductions[edit.index] = deduction; }
  }
  else {
    const recorder = sourceCopy.recorders[edit.index];
    sourceCopy.weights.splice(edit.index, 1);
    sourceCopy.recorders.splice(edit.index, 1);
    sourceCopy.deductions?.splice(edit.index, 1);
    sourceCopy.readingIds?.splice(edit.index, 1);
    items = items.filter(row => row.weights.length);
    const target = items.find(row => row.name === name);
    if (target) {
      if(target.readingIds||readingId)target.readingIds=[...target.weights.map((_,i)=>target.readingIds?.[i]??null),readingId??null];
      if (target.deductions || tracked) target.deductions = [...target.weights.map((_,i)=>target.deductions?.[i]||0),deduction];
      target.weights.push(weight); target.recorders.push(recorder);
    }
    else items.push({ name, weights: [weight], by: recorder, recorders: [recorder], ...(readingId ? {readingIds:[readingId]} : {}), ...(tracked ? {deductions:[deduction]} : {}) });
  }
  return { ...visit, items, changedAfterHandoff: visit.status === '内場待ち' || visit.changedAfterHandoff,
    corrections: [...(visit.corrections || []), { before, after: { name, weight, ...(tracked ? {deduction} : {}) }, ...(readingId ? {readingId} : {}), readingNumber: edit.index + 1, originalRecorder: source.recorders?.[edit.index]||source.by, actor, time }] };
}
