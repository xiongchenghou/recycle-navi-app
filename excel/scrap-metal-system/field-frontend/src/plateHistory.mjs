import { NO_VEHICLE_NUMBER, plateNumberOrEmpty as numericOrEmpty } from './plateRules.mjs';
// Local demonstration only: return the four plate fields, never a customer/visit object.
export function needsCandidateReview(number, candidates, decision) {
  return candidates.length > 0 && !(decision?.number === number && ['selected','skip'].includes(decision.action));
}

// B13: compare by numeric value ('0887' and '887' are the same plate); emit the normalised number.

export function plateCandidates(history, number) {
  const wanted=numericOrEmpty(number);
  if (!wanted || wanted===NO_VEHICLE_NUMBER) return []; // 0 is shared by everyone who came without a car
  const unique=new Map();
  for (const source of history) {
    if (numericOrEmpty(source.number)!==wanted) continue;
    const plate={...Object.fromEntries(['region','kind','kana'].map(key=>[key,String(source[key]??'')])),number:wanted};
    const key=JSON.stringify(plate);
    if (!unique.has(key)) unique.set(key,plate);
  }
  const completeness=plate=>['region','kind','kana'].filter(key=>plate[key]).length;
  return [...unique.values()].sort((a,b)=>completeness(b)-completeness(a));
}

// VehicleEntry: new visits always check candidates; an edited visit only while its field check is pending
// (a visit created on the way back to an interrupted one, H2-Quick). The caller passes pendingCheck for the field only.
export function candidateReviewRequired({ isNew = false, pendingCheck = false }, number, candidates, decision) {
  return (isNew || Boolean(pendingCheck)) && needsCandidateReview(number, candidates, decision);
}

// H2-Quick (INTEGRATION §6.1 #2): a visit created by the return pill skips the candidate page. It is marked
// 候補未確認 when candidates exist for its number and none was chosen / skipped on its V1 page yet.
export function quickCreatePending({ quick, number, history, decision = null }) {
  return Boolean(quick) && needsCandidateReview(number, plateCandidates(history, number), decision);
}

// Saving the vehicle details through the field's candidate check settles the mark; the office flow is unchanged.
export function settleCandidateMark(visit, role) {
  if (role === 'office' || !('candidatesPending' in visit)) return visit;
  const { candidatesPending, ...rest } = visit;
  return rest;
}
