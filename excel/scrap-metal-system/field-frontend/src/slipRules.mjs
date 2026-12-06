// Formal slips (mock). F2: 7 items per slip, no multi-page printing. F8: an unknown print result
// waits for a person to confirm paper. F13: same-name supplementary slips are paid together once.
export const MAX_ITEMS_PER_SLIP = 7;

export function allocateItems(itemNames, slips) {
  const assigned = new Set(slips.flatMap(s => s.itemNames || []));
  const queue = itemNames.filter(name => !assigned.has(name));
  return slips.map(s => {
    const own = (s.itemNames || []).filter(name => itemNames.includes(name));
    while (own.length < MAX_ITEMS_PER_SLIP && queue.length) own.push(queue.shift());
    return { ...s, itemNames: own };
  });
}

export const overflowCount = (itemNames, slips) =>
  Math.max(0, itemNames.length - slips.reduce((n, s) => n + (s.itemNames || []).length, 0));

// F2: an item over 7 goes on another formal slip — the visit cannot finish splitting while any item
// is on no slip (otherwise it would leave the board unprinted and unpaid).
export function closeBlockReason(itemNames, slips) {
  const missing = overflowCount(itemNames, slips);
  return missing > 0 ? `あと ${missing} 品目が正式単に入っていません。「同名義の追加単」で分けてください。` : '';
}

export const printState = s => (s.printed ? 'printed' : s.printUnknown ? 'unknown' : 'waiting');

export const markPrintUnknown = s => ({ ...s, printed: false, printUnknown: true });

export const confirmPrinted = (s, actor, time) => ({
  ...s,
  printed: true,
  printUnknown: false,
  printConfirmedBy: actor,
  printConfirmedAt: time,
});

export const markNotPrinted = s => ({ ...s, printed: false, printUnknown: false });

// F13: a slip already paid stays with the slips it was paid with (same paymentId). An unpaid
// same-name supplement joins an unpaid group of that name — never a group that has been paid,
// otherwise the paid first slip would be paid a second time together with the supplement.
export function paymentGroups(slips) {
  const groups = [];
  for (const s of slips) {
    const home = s.paid
      ? s.paymentId && groups.find(g => g[0].paymentId === s.paymentId)
      : s.supplement && groups.find(g => g[0].nameKey === s.nameKey && g.every(x => !x.paid));
    if (home) home.push(s);
    else groups.push([s]);
  }
  return groups;
}

export function groupPayable(group) {
  const notPrinted = group.find(s => !s.printed);
  return notPrinted ? { ok: false, reason: `${notPrinted.id} の印刷がまだです` } : { ok: true, reason: '' };
}

// F13: a same-name supplementary slip joins the first slip's payment group while that is unpaid.
// The number continues after the highest one in use, so a removed slip's id is never handed out twice.
export function addSupplementSlip(slips) {
  const last = slips.reduce((n, s) => Math.max(n, Number(s.id.replace(/\D/g, '')) || 0), 0);
  const id = `SLIP-${String(last + 1).padStart(2, '0')}`;
  return [...slips, { id, label: '同名義・追加単', nameKey: slips[0]?.nameKey, supplement: true, itemNames: [], printed: false, paid: false }];
}

// F13: one payment for the whole group, recorded on every slip in it with one shared paymentId.
// A slip that is already paid is refused — the same slip is never recorded as paid twice.
export function payGroup(slips, ids) {
  const group = slips.filter(s => ids.includes(s.id));
  const already = group.find(s => s.paid);
  if (already) throw new Error(`${already.id} は付款済みです`);
  const { ok, reason } = groupPayable(group);
  if (!ok) throw new Error(reason);
  const paymentId = `PAY-${ids.join('+')}`;
  return slips.map(s => (ids.includes(s.id) ? { ...s, paid: true, paymentId } : s));
}

// F2/F7: a formal slip with no items is never printed (it would put an empty slip on paper).
export const slipPrintBlockReason = s => (s.itemNames?.length ? '' : '品目のない正式単は印刷できません');

// F7: an empty supplement that has not gone to the printer can be taken back, so a visit with a
// mistaken 追加単 can still reach 全単印刷 → 現場完了. The first slip and anything printed stay.
export const mayRemoveSlip = s => Boolean(s.supplement && !s.itemNames?.length && !s.printed && !s.printUnknown && !s.paid);

export function removeSupplementSlip(slips, id) {
  const target = slips.find(s => s.id === id);
  if (!target || !mayRemoveSlip(target)) throw new Error('この追加単は取り消せません');
  return slips.filter(s => s.id !== id);
}

// C-O10: the office stepper's 正式単・印刷 step (6) is done only when every slip's paper is confirmed —
// otherwise the payment page would tick it while a slip still waits for printing.
export const openOfficeSteps = slips => (slips.some(s => !s.printed) ? [6] : []);
