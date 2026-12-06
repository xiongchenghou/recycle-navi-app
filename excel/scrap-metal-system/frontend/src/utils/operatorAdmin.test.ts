import { describe, expect, it } from 'vitest';
import type { ManagedOperator, OperatorChangeEvent } from '../api/operators';
import {
  actionPlan, basicsDirty, canContinueAfterRevoke, changeDetail, confirmImpact, filterChangeEvents,
  filterOperators, formatCreatedAt, formatRelative, isDemotion, LOGIN_CODE_PATTERN, loginResultLabel,
  loginResultTone, newDeviceSummaryKey, parseSessionRevoked, recordsSinceLabel, revokeBody,
  revokePasswordLabelKey, revokeTitle, roleKind, rowTags, sortOperators, statusCounts,
} from './operatorAdmin';

/** 鍵と引数をそのまま返す t（文言ではなく「どの鍵を選んだか」を固定する） */
const t = (key: string, params?: Record<string, unknown>) =>
  params ? `${key}${JSON.stringify(params)}` : key;

function op(p: Partial<ManagedOperator> & { id: number }): ManagedOperator {
  return { name: `架空${p.id}`, loginCode: `u${p.id}`, role: 'OPERATOR', active: true, lastLoginAt: null, ...p };
}

describe('roleKind / rowTags', () => {
  it('特別アカウントは役割より先に「緊急ロック用」', () => {
    expect(roleKind({ role: 'ADMIN', emergencyLock: true })).toBe('emergency');
    expect(roleKind({ role: 'ADMIN' })).toBe('admin');
    expect(roleKind({ role: 'OPERATOR' })).toBe('operator');
    expect(roleKind({ role: 'FIELD_OPERATOR' })).toBe('retired');
  });
  it('自分・特別・検証用・パスワード変更待ちを順に付ける', () => {
    expect(rowTags(op({ id: 1, emergencyLock: true, testAccount: true, mustChangePassword: true }), 1))
      .toEqual(['self', 'special', 'test', 'pwPending']);
    expect(rowTags(op({ id: 2 }), 1)).toEqual([]);
    expect(rowTags(op({ id: 2 }), null)).toEqual([]);
  });
});

describe('並びと絞り込み', () => {
  const list = [
    op({ id: 1, testAccount: true }),
    op({ id: 2, active: false }),
    op({ id: 3, name: '架空 太郎', loginCode: 'taro' }),
    op({ id: 4 }),
  ];
  it('ふだんの人 → 検証用 → 停止（組の中は来た順）', () => {
    expect(sortOperators(list).map(o => o.id)).toEqual([3, 4, 1, 2]);
  });
  it('数は全体で数える', () => {
    expect(statusCounts(list)).toEqual({ all: 4, active: 3, inactive: 1 });
  });
  it('名前の空白・大小を無視して探す。ID でも当たる', () => {
    expect(filterOperators(list, '架空太郎', 'all').map(o => o.id)).toEqual([3]);
    expect(filterOperators(list, ' TARO ', 'all').map(o => o.id)).toEqual([3]);
    expect(filterOperators(list, 'ＴＡＲＯ', 'all').map(o => o.id), '全角英字でも探せる').toEqual([3]);
    expect(filterOperators(list, '架空　太郎', 'all').map(o => o.id), '全角空白は無視').toEqual([3]);
    expect(filterOperators(list, '', 'inactive').map(o => o.id)).toEqual([2]);
    expect(filterOperators(list, '', 'active').map(o => o.id)).toEqual([3, 4, 1]);
  });
});

describe('時刻', () => {
  const now = new Date(2026, 10, 21, 10, 0).getTime();
  const at = (d: Date) => d.toISOString();
  it('近い順に言い方を変える', () => {
    expect(formatRelative(at(new Date(2026, 10, 21, 9, 59, 30)), now, t)).toBe('operators.time.justNow');
    expect(formatRelative(at(new Date(2026, 10, 21, 9, 57)), now, t)).toBe('operators.time.minutesAgo{"n":3}');
    expect(formatRelative(at(new Date(2026, 10, 21, 8, 5)), now, t)).toBe('operators.time.today{"time":"08:05"}');
    expect(formatRelative(at(new Date(2026, 10, 20, 18, 40)), now, t)).toBe('operators.time.yesterday{"time":"18:40"}');
    expect(formatRelative(at(new Date(2026, 10, 16, 12, 0)), now, t)).toBe('operators.time.daysAgo{"n":5}');
    expect(formatRelative(at(new Date(2026, 8, 28, 12, 0)), now, t)).toBe('operators.time.monthDay{"month":9,"day":28}');
    expect(formatRelative(at(new Date(2025, 11, 1, 12, 0)), now, t)).toBe('2025-12-01');
  });
  it('無い・読めないは「—」（0 や今日にしない）', () => {
    expect(formatRelative(null, now, t)).toBe('—');
    expect(formatRelative('xx', now, t)).toBe('—');
    expect(formatCreatedAt(null, t)).toBe('operators.detail.createdUnknown');
  });
  it('記録の始まりが分からないときは日付を出さない', () => {
    expect(recordsSinceLabel(null, t)).toBe('operators.records.sinceUnknown');
    expect(recordsSinceLabel(new Date(2026, 10, 21, 12).toISOString(), t))
      .toBe('operators.records.since{"month":11,"day":21}');
  });
});

describe('actionPlan（何を押せるか）', () => {
  it('特別アカウントを別の人が開くと「開く」だけ＋理由の一行・何も変えられない', () => {
    const p = actionPlan(op({ id: 9, role: 'ADMIN', emergencyLock: true }), 1);
    expect(p.actions).toEqual(['open']);
    expect(p.reasonKey).toBe('operators.special.reason');
    expect(p.canEditBasics).toBe(false);
    expect(p.canChangeRole).toBe(false);
  });
  it('自分は自分のパスワードとほかの端末だけ・役割と停止は無い', () => {
    const p = actionPlan(op({ id: 1, role: 'ADMIN' }), 1);
    expect(p.actions).toEqual(['open', 'ownPassword', 'logoutOthers']);
    expect(p.canChangeRole).toBe(false);
    expect(p.canEditBasics).toBe(true);
  });
  it('特別アカウント本人は名前・ID を変えられる', () => {
    const p = actionPlan(op({ id: 9, role: 'ADMIN', emergencyLock: true }), 9);
    expect(p.reasonKey).toBeNull();
    expect(p.canEditBasics).toBe(true);
  });
  it('ほかの人: 有効なら停止・停止中なら再開', () => {
    expect(actionPlan(op({ id: 2 }), 1).actions).toEqual(['open', 'role', 'password', 'logout', 'deactivate']);
    expect(actionPlan(op({ id: 2, active: false }), 1).actions).toEqual(['open', 'role', 'password', 'logout', 'reactivate']);
  });
});

describe('確認框の影響の一行', () => {
  it('今日の端末があれば台数で・無ければ「次のログインから」', () => {
    expect(confirmImpact('deactivate', 2, t)).toBe('operators.impact.deactivate.now{"n":2}');
    expect(confirmImpact('deactivate', 0, t)).toBe('operators.impact.deactivate.none');
    expect(confirmImpact('deactivate', undefined, t)).toBe('operators.impact.deactivate.none');
    expect(confirmImpact('role', 1, t, { toRole: 'OPERATOR' }))
      .toBe('operators.impact.role.now{"n":1,"role":"operators.roleTag.operator"}');
    expect(confirmImpact('password', 0, t)).toBe('operators.impact.password.none');
    expect(confirmImpact('logout', 3, t)).toBe('operators.impact.logout.now{"n":3}');
    expect(confirmImpact('reactivate', 3, t)).toBeNull();
  });
  it('管理者→操作員だけが「下げる」', () => {
    expect(isDemotion('ADMIN', 'OPERATOR')).toBe(true);
    expect(isDemotion('OPERATOR', 'ADMIN')).toBe(false);
  });
});

describe('相手の画面（SESSION_REVOKED）', () => {
  it('後端の本文を読む・ROLE_CHANGED は前後を割る', () => {
    expect(parseSessionRevoked({ code: 'SESSION_REVOKED', reason: 'ROLE_CHANGED', detail: 'ADMIN→OPERATOR' }))
      .toEqual({ reason: 'ROLE_CHANGED', fromRole: 'ADMIN', toRole: 'OPERATOR' });
    expect(parseSessionRevoked({ code: 'SESSION_REVOKED', reason: 'DEACTIVATED' })).toEqual({ reason: 'DEACTIVATED' });
  });
  it('知らない理由は「管理者がログアウト」・形が違えば null（今までの期限切れ）', () => {
    expect(parseSessionRevoked({ code: 'SESSION_REVOKED', reason: 'WHAT' })).toEqual({ reason: 'LOGGED_OUT_BY_ADMIN' });
    expect(parseSessionRevoked({ error: 'expired' })).toBeNull();
    expect(parseSessionRevoked(null)).toBeNull();
    expect(parseSessionRevoked('SESSION_REVOKED')).toBeNull();
  });
  it('停止だけは続けられない', () => {
    expect(canContinueAfterRevoke({ reason: 'DEACTIVATED' })).toBe(false);
    expect(canContinueAfterRevoke({ reason: 'ROLE_CHANGED' })).toBe(true);
    expect(canContinueAfterRevoke(null)).toBe(true);
  });
  it('見出し・本文・欄の名前', () => {
    expect(revokeTitle(null, t)).toBe('auth.reauth.title');
    expect(revokeTitle({ reason: 'ROLE_CHANGED', fromRole: 'ADMIN', toRole: 'OPERATOR' }, t))
      .toBe('auth.revoked.role.title{"from":"operators.roleTag.admin","to":"operators.roleTag.operator"}');
    expect(revokeTitle({ reason: 'ROLE_CHANGED' }, t)).toBe('auth.revoked.role.titlePlain');
    expect(revokeTitle({ reason: 'LOGGED_OUT_BY_SELF' }, t)).toBe('auth.revoked.self.title');
    expect(revokeBody({ reason: 'LOGGED_OUT_BY_ADMIN' }, t)).toBe('auth.reauth.body');
    expect(revokeBody({ reason: 'DEACTIVATED' }, t)).toBe('auth.revoked.deactivated.body');
    expect(revokePasswordLabelKey({ reason: 'PASSWORD_RESET' })).toBe('auth.revoked.password.field');
    expect(revokePasswordLabelKey(null)).toBe('auth.login.password');
  });
});

describe('ログインの記録', () => {
  it('結果の色と名前', () => {
    expect(loginResultTone('SUCCESS')).toBe('ok');
    expect(loginResultTone('LOCKDOWN')).toBe('lock');
    expect(loginResultTone('FORCED_LOGOUT')).toBe('out');
    expect(loginResultTone('UNKNOWN_ID')).toBe('ng');
    expect(loginResultLabel({ result: 'BAD_PASSWORD', attemptNo: 3 }, t)).toBe('operators.loginResult.BAD_PASSWORD_N{"n":3}');
    expect(loginResultLabel({ result: 'BAD_PASSWORD', attemptNo: null }, t)).toBe('operators.loginResult.BAD_PASSWORD');
    expect(loginResultLabel({ result: 'NEW_THING', attemptNo: null }, t)).toBe('NEW_THING');
  });
  it('送れなかった分があるのに「送りました」と書かない', () => {
    expect(newDeviceSummaryKey(0, 0)).toBeNull();
    expect(newDeviceSummaryKey(2, 2)).toBe('operators.logins.summary.slackSent');
    expect(newDeviceSummaryKey(2, 1)).toBe('operators.logins.summary.slackPartial');
  });
});

describe('変更の記録', () => {
  const ev = (p: Partial<OperatorChangeEvent>): OperatorChangeEvent => ({
    id: 1, occurredAt: '2026-11-21T01:00:00Z', actorName: '架空 管理', actorLoginCode: 'kanri',
    targetId: 2, targetName: '架空 花子', targetLoginCode: 'hana', action: 'ROLE', before: null, after: null, ...p,
  });
  it('前 → 後を言う・パスワードの値は無い', () => {
    expect(changeDetail(ev({ action: 'ROLE', before: { role: 'ADMIN' }, after: { role: 'OPERATOR' } }), t))
      .toBe('operators.roleTag.admin → operators.roleTag.operator');
    expect(changeDetail(ev({ action: 'RENAME', before: { name: 'A' }, after: { name: 'B' } }), t))
      .toBe('operators.changeDetail.rename{"from":"A","to":"B"}');
    expect(changeDetail(ev({ action: 'DEACTIVATE' }), t)).toBe('operators.status.active → operators.status.stopped');
    expect(changeDetail(ev({ action: 'TEST_ACCOUNT', after: { testAccount: true } }), t)).toBe('operators.changeDetail.testOn');
    expect(changeDetail(ev({ action: 'PROFILE', after: { fields: ['phone', 'address'] } }), t))
      .toBe('operators.changeDetail.profile{"n":2}');
    expect(changeDetail(ev({ action: 'PASSWORD_RESET' }), t)).toBe('operators.changeDetail.passwordReset');
  });
  it('誰が・誰を で探す', () => {
    const list = [ev({ id: 1 }), ev({ id: 2, actorName: '架空 次郎', actorLoginCode: 'jiro', targetName: '架空 三郎', targetLoginCode: 'sab' })];
    expect(filterChangeEvents(list, 'hana').map(e => e.id)).toEqual([1]);
    expect(filterChangeEvents(list, '次郎').map(e => e.id)).toEqual([2]);
    expect(filterChangeEvents(list, '').map(e => e.id)).toEqual([1, 2]);
  });
});

describe('保存の前', () => {
  it('ログイン ID の形は後端と同じ（2〜32・英数字 _ -）', () => {
    expect(LOGIN_CODE_PATTERN.test('ab')).toBe(true);
    expect(LOGIN_CODE_PATTERN.test('a')).toBe(false);
    expect(LOGIN_CODE_PATTERN.test('a.b')).toBe(false);
    expect(LOGIN_CODE_PATTERN.test('a'.repeat(33))).toBe(false);
  });
  it('空欄や同じ値は変更と数えない', () => {
    expect(basicsDirty({ name: '架空', loginCode: 'k' }, { name: ' 架空 ', loginCode: '' })).toEqual({ name: false, loginCode: false });
    expect(basicsDirty({ name: '架空', loginCode: 'k' }, { name: '架空2', loginCode: 'k2' })).toEqual({ name: true, loginCode: true });
  });
});
