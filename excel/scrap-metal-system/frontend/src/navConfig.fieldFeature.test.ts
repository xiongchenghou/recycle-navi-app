import { describe, expect, it } from 'vitest';
import { ROUTE_ENTRIES, canAccess, visibleEntries, visibleGroups } from './navConfig';
import { orderedNavEntries, mobileMoreEntries, mobileTabEntries, DEFAULT_NAV_PREFS } from './navPrefs';

const FIELD = '/field-work';
const has = (entries: { to: string }[]) => entries.some(e => e.to === FIELD);

describe('FIELD 読取専用の菜单は後端の外場開関が開いているときだけ出る', () => {
  it.each(['ADMIN', 'OPERATOR'])('%s: 開関の実測が無い／閉じている間は隠れる（fail-closed）', role => {
    expect(has(visibleEntries(role))).toBe(false);
    expect(has(visibleEntries(role, {}))).toBe(false);
    expect(has(visibleEntries(role, { field: false }))).toBe(false);
    expect(visibleGroups(role).flatMap(g => g.items).some(e => e.to === FIELD)).toBe(false);
    expect(has(orderedNavEntries(role, DEFAULT_NAV_PREFS))).toBe(false);
  });

  it.each(['ADMIN', 'OPERATOR'])('%s: 開関が開いていれば出る（陽性対照）', role => {
    expect(has(visibleEntries(role, { field: true }))).toBe(true);
    expect(visibleGroups(role, { field: true }).flatMap(g => g.items).some(e => e.to === FIELD)).toBe(true);
    expect(has(orderedNavEntries(role, DEFAULT_NAV_PREFS, { features: { field: true } }))).toBe(true);
  });

  it('開関が開いていてもロールが無い（復元失敗）／対象外のロールには出さない', () => {
    expect(has(visibleEntries(null, { field: true }))).toBe(false);
    expect(has(visibleEntries('GUEST', { field: true }))).toBe(false);
  });

  it('手機の底部タブ・その他は開関を知らないので出さない', () => {
    for (const role of ['ADMIN', 'OPERATOR']) {
      expect(has(mobileTabEntries(role, DEFAULT_NAV_PREFS))).toBe(false);
      expect(has(mobileMoreEntries(role, DEFAULT_NAV_PREFS))).toBe(false);
    }
  });

  it('隠すのはナビだけ: ルートのロール判定は従来どおり（ADMIN/OPERATOR 可・他は不可）', () => {
    expect(canAccess(FIELD, 'ADMIN')).toBe(true);
    expect(canAccess(FIELD, 'OPERATOR')).toBe(true);
    expect(canAccess(FIELD, null)).toBe(false);
  });

  it('開関で隠れる項目は FIELD だけ（増やすなら意図して）', () => {
    expect(ROUTE_ENTRIES.filter(e => e.requiresFeature).map(e => e.to)).toEqual([FIELD]);
  });
});
