import { describe, it, expect } from 'vitest';
import SlipFormSource from './SlipForm.tsx?raw';
import { codeOnly } from '../utils/testing/sourceGuards';

/**
 * 外場で消された来場の札は刷らない（D 草稿 v5 ③・出口は帯の「この札を閉じる」）。
 * 判断は isFieldDeleted（fieldLaunch.test.ts）。ここは開単頁がその判断を釦と、釦を通らない入口（F8・自動印刷・強制印刷・実行）に繋いでいることを字面で止める（A #1067 変異 ①）。
 */
describe('開単頁: 外場で消された札の門', () => {
  const code = codeOnly(SlipFormSource);
  const body = (start: RegExp, len: number) => { const i = code.search(start); expect(i).toBeGreaterThan(-1); return code.slice(i, i + len); };
  // 開単の軌跡（記録だけ・止め方は変えない）の 1 行が門の前に入ってよい
  const blocked = /if \(isFieldDeleted\(.+?\)\) \{ (?:getPcTrace\(pcTraceKeyRef\.current\)\?\.block\('(?:PRINT|SAVE)', '[\w.]+'\); )?toast\.error\(t\('field\.band\.deletedBlocked'\)\); return; \}/;

  it('🔴 印刷の本体（F8・自動印刷・強制印刷も通る）は消された札で止まる', () => {
    expect(body(/const handlePrint = useCallback\(async \(\) => \{/, 900)).toMatch(blocked);
  });
  it('🔴「実行」（保存→印刷→記帳）も保存の前に止まる', () => {
    const exec = body(/const handleExecuteActions = useCallback\(async \(\) => \{/, 1600);
    expect(exec).toMatch(blocked);
    expect(exec.search(blocked)).toBeLessThan(exec.indexOf('handleManualSave'));
  });
  it('🔴 実行の釦・強制印刷の釦（帯・横幅）は消された札で押せない', () => {
    expect(code).toMatch(/const fieldDeleted = isFieldDeleted\(tab\);/);
    expect(code).toMatch(/onClick=\{\(\) => \{ void handleExecuteActions\(\); \}\}\s*disabled=\{[^}]*\|\| fieldDeleted\}/);
    const force = code.match(/<ForcePrintButton variant="(bar|rail|banner)" disabled=\{[^}]*\}/g) ?? [];
    // 底部条・新しい配置の状態行の右端（裁定 333）・横幅の 3 か所。足したら必ずここも数え直し、全部に門を付ける
    expect(force).toHaveLength(3);
    // 外場へ戻した札（fieldReturned）も同じ 3 か所で押せない
    for (const f of force) expect(f).toMatch(/\|\| fieldReturned \|\| fieldDeleted\}$/);
  });
});
