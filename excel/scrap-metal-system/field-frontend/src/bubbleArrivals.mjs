export function arrivalIds(previous, current) {
  if (!previous) return [];
  const old = new Map(previous.map(v => [v.id, v]));
  return current.filter(v => {
    if (v.archived || v.status === '現場完了') return false;
    const before = old.get(v.id);
    return !before || (!before.archived && before.status !== v.status &&
      (v.status === '要修正' || (v.status === '内場待ち' && !v.officeStarted)));
  }).map(v => v.id);
}
