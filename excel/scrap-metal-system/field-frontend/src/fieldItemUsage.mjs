// How often THIS terminal picked each item, so the picker can offer the common ones first. Display ordering only (localStorage,
// per terminal); with no data the first catalog items are offered. Never sent anywhere.
const KEY = 'jinwa-field-item-usage-v1';
const read = () => { try { const value = JSON.parse(localStorage.getItem(KEY)); return value && typeof value === 'object' ? value : {}; } catch { return {}; } };
export const readItemUsage = read;
export function bumpItemUsage(productId) {
  if (typeof productId !== 'string' || !productId) return;
  try { const all = read(); all[productId] = (Number(all[productId]) || 0) + 1; localStorage.setItem(KEY, JSON.stringify(all)); } catch { /* the order just stays as it was */ }
}
// The n most used items (ties and unused ones keep catalog order); only items that can actually be picked (they have a unit).
export function topItems(items, usage, n = 8) {
  const pickable = (Array.isArray(items) ? items : []).filter(item => item && item.unitCode);
  return pickable.map((item, index) => ({ item, index, count: Number(usage?.[item.productId]) || 0 }))
    .sort((a, b) => b.count - a.count || a.index - b.index).slice(0, n).map(entry => entry.item);
}

// Q35: the last eight products successfully chosen on THIS terminal. Keep
// legacy frequency counts separate: they cannot tell us when a product was used.
const RECENT_KEY='jinwa-field-recent-items-v1';
const recentIds=value=>Array.isArray(value)?[...new Set(value.filter(id=>typeof id==='string'&&id))].slice(0,8):[];
export function readRecentItemIds(){
 try{return recentIds(JSON.parse(localStorage.getItem(RECENT_KEY)));}catch{return [];}
}
export function rememberRecentItem(productId){
 if(typeof productId!=='string'||!productId)return;
 try{localStorage.setItem(RECENT_KEY,JSON.stringify([productId,...readRecentItemIds().filter(id=>id!==productId)].slice(0,8)));}catch{/* Display history must not block selection. */}
}
export function recentItems(items,ids=readRecentItemIds()){
 const catalog=new Map((Array.isArray(items)?items:[]).filter(item=>item&&item.unitCode).map(item=>[item.productId,item]));
 return recentIds(ids).map(id=>catalog.get(id)).filter(Boolean);
}
// Observe a guarded action and its captured controller confirmation without
// replacing its result or changing its queue. Local unknown intent can return true.
// Capture the selected ID here; a later render may show a different reading.
export function rememberSuccessfulItemSelection(result,productId,isConfirmed=()=>false){
 Promise.resolve(result).then(ok=>{if(ok===true&&isConfirmed()===true)rememberRecentItem(productId);}).catch(()=>{});
 return result;
}
