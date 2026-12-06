// Local display metadata only. Reading identities and business amounts stay in
// their existing records; legacy entries never receive a fabricated reading ID.
const identity = value => typeof value === 'string' && value.length ? value : null;

function currentEntries(visit) {
  const entries = [];
  (visit.items || []).forEach((row, itemIndex) => row.weights.forEach((_, index) => {
    const id = identity(row.readingIds?.[index]);
    entries.push({kind:'recorded',id,key:id || `legacy-view:${itemIndex}:${index}`,row,index,itemIndex});
  }));
  (visit.fieldDraftReadings || []).forEach(row => {
    const id = identity(row.id);
    if (!id) throw new Error('未入力明細の識別を確認してください。');
    entries.push({kind:'draft',id,key:id,row});
  });
  const seen = new Set();
  for (const entry of entries) if (entry.id) {
    if (seen.has(entry.id)) throw new Error('計量の識別が重複しています。');
    seen.add(entry.id);
  }
  return entries;
}

// Only first observation supplies a fallback for older visits. No historical
// creation chronology can be inferred from random IDs or completion order.
export function withFieldReadingOrder(visit) {
  const entries = currentEntries(visit), order = [], seen = new Set();
  for (const id of visit.fieldReadingOrder || []) if (identity(id) && !seen.has(id)) {
    seen.add(id); order.push(id);
  }
  for (const {id} of entries) if (id && !seen.has(id)) {
    seen.add(id); order.push(id);
  }
  // Numeric display slots reserve the observed legacy positions; they are not
  // identities and are never written into readingIds or business source rows.
  const legacySlots = Array.isArray(visit.fieldReadingLegacySlots)
    ? [...new Set(visit.fieldReadingLegacySlots.filter(n=>Number.isSafeInteger(n)&&n>0))].sort((a,b)=>a-b)
    : entries.flatMap((entry,index)=>entry.id ? [] : [index+1]);
  const legacyCount=entries.filter(entry=>!entry.id).length;
  while(legacySlots.length<legacyCount) {
    const lastKnown=ordinalForRank(order.length,legacySlots);
    legacySlots.push(Math.max(lastKnown,...legacySlots,0)+1);
  }
  return {...visit,fieldReadingOrder:order,fieldReadingLegacySlots:legacySlots};
}

function ordinalForRank(rank,slots) {
  let ordinal=rank;
  for(const slot of slots) if(slot<=ordinal) ordinal++;
  return ordinal;
}

export function projectFieldReadings(visit) {
  const entries = currentEntries(visit);
  const {fieldReadingOrder:order,fieldReadingLegacySlots:slots}=withFieldReadingOrder(visit);
  const rank = new Map(order.map((id,index) => [id,index]));
  let legacy=0;
  const projected = entries.map(entry => ({...entry,ordinal:entry.id ? ordinalForRank(rank.get(entry.id)+1,slots) : slots[legacy++]}));
  projected.sort((a,b) => a.ordinal-b.ordinal);
  const groups = new Set();
  return projected.map(entry => {
    const firstForProduct = entry.kind==='recorded' && !groups.has(entry.row);
    if (entry.kind==='recorded') groups.add(entry.row);
    return {...entry,firstForProduct};
  });
}
