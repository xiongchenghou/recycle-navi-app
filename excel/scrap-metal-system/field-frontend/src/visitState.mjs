import { bubblePresentation } from './bubblePresentation.mjs';
import { featureText, withFeatureFields } from './vehicleFeatures.mjs';
import { slipLineCount, unassignedLoadCount } from './bigScale.mjs';

// One state label per visit for the C cards/badges. Tone picks the colour
// (new → work → wait → return, light to dark); the label always carries text.
// 'working' = the office's own view of a visit it has started (C-O1 来場 5: pale gold, person icon).
export function visitState(visit, role) {
  const field = role !== 'office';
  // 明細 count = small items + assigned 大秤 loads (bigScale.slipLineCount), for both roles: the count is data
  // (fix round 1, I-3 / I-4). The office still shows no 大秤 wording or details.
  const lines = slipLineCount(visit);
  const count = `${lines} 品目`;
  if(field&&visit.connected&&visit.fieldStageLabel)return{tone:visit.fieldStageTone,label:visit.fieldStageLabel};
  if (visit.status === '要修正') return { tone: 'return', label: bubblePresentation(visit, field).label };
  if (visit.status === '内場待ち') {
    const { label } = bubblePresentation(visit, field);
    // A connected card carries no item count (the list does not have it): the state alone.
    if (visit.connected) return { tone: !field && visit.officeStarted ? 'working' : 'wait', label };
    if (!field && visit.officeStarted) return { tone: 'working', label };
    return { tone: 'wait', label: field && !visit.officeStarted ? `${label} · ${count}` : label };
  }
  // 大秤 (task-22, S3-Big-Sequence / Done): the field badge names an open or unassigned truck-scale weighing (the
  // draft's 「入力中・」 prefix is dropped: the identity row has no room for it in en/vi — the tone says 入力中) and
  // counts assigned loads with the small items (as bubbleLines does). Office is frozen: it never sees bigScale.
  // A connected-mode card carries no reading totals, so it must not claim 「新規」: it names the state only.
  if (visit.connected && visit.status === '現場作業中') return { tone: 'work', label: '現場作業中' };
  if (visit.status === '現場作業中' && field && visit.bigScale) {
    const { bigScale } = visit;
    if (!bigScale.closed) return { tone: 'work', label: '大秤 計量中' };
    if (unassignedLoadCount(bigScale)) return { tone: 'work', label: '大秤 品目未定' };
    const total = slipLineCount(visit);
    // Nothing for the slip (only garbage): 新規, the same as the board line (bigScale bubbleLines, task-21).
    return total ? { tone: 'work', label: `入力中 · ${total} 品目` } : { tone: 'new', label: '新規' };
  }
  if (visit.status === '現場作業中') return lines ? { tone: 'work', label: `入力中 · ${count}` } : { tone: 'new', label: '新規' };
  return { tone: 'new', label: visit.status };
}

// Small line under the feature on a board card: the item count where the state label does not
// already carry it (office 要修正 / 未対応 / 対応中, C-O1), and the date of a visit from an earlier day.
export function cardMeta(visit, role, today) {
  const { tone, label } = visitState(visit, role);
  const count = role === 'office' && ['return', 'wait', 'working'].includes(tone) && !label.includes('品目') ? slipLineCount(visit) : null;
  return { count, date: visit.callDate && visit.callDate !== today ? visit.callDate : '' };
}

// Tint of the whole home-board bubble (C-Home-ChatBubble): the state tone, except that the field
// sees a visit the office has started in the same pale-gold bordered bubble as the office (来場 5).
export function bubbleTone(visit, role) {
  const { tone } = visitState(visit, role);
  return tone === 'wait' && visit.officeStarted ? 'working' : tone;
}

// Text lines of a home-board bubble (H2-Home): the feature line only when there is feature text
// (no empty line otherwise), the state line with the item count where the label lacks it, and the
// date of a visit from an earlier day (shown beside the call badge).
//
// H2-Quick-Board: on the field board the visit a worker left half-done (the return point) reads
// 「作業途中 · N 品目」 with a pause mark (`paused`), and a visit created on the way back without its
// candidate check (INTEGRATION §6.1 #2) reads 「候補未確認」 until the check is done. Field only: the office is frozen.
export function bubbleLines(visit, role, today, { pausedId } = {}) {
  const { label } = visitState(visit, role);
  const { count, date } = cardMeta(visit, role, today);
  const feature = featureText(withFeatureFields(visit));
  if(role!=='office'&&visit.connected&&visit.fieldStageLabel)return{feature,state:label,date,...(visit.inProgress?{inProgress:true}:{})};
  const items = slipLineCount(visit);
  const withCount = text => items ? `${text} · ${items} 品目` : text;
  if (visit.status === '現場作業中') {
    if (role !== 'office' && pausedId && visit.id === pausedId) return { feature, state: withCount('作業途中'), date, paused: true };
    if (role !== 'office' && visit.candidatesPending) return { feature, state: withCount('候補未確認'), date };
    // 大秤（トラックスケール）: office is frozen (bigScale.mjs), only the field board reflects it.
    if (role !== 'office' && visit.bigScale) {
      const { bigScale } = visit;
      if (!bigScale.closed) return { feature, state: `大秤 計量中 · ${bigScale.weighings.length} 回目まで`, date };
      const unassigned = unassignedLoadCount(bigScale);
      if (unassigned) return { feature, state: `大秤 品目未定 · ${unassigned} 件`, date };
      const total = slipLineCount(visit);
      return { feature, state: total ? `入力中 · ${total} 品目` : '新規', date };
    }
  }
  if (visit.connected && visit.inProgress === true && visit.status === '現場作業中') return { feature, state: '入力中', date, inProgress: true };
  return { feature, state: count === null ? label : `${label} · ${count} 品目`, date };
}
