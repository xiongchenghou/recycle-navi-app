// App.tsx の /field を釘で止める: 偽データの見本（FieldDemoRoute）は門（FIELD_DEMO_ROUTE）の内側だけ、本番の版は本物（FieldLiveRoute）。
// 門の関数（fieldRouteGate.test.ts）が正しくても、App.tsx で門を外せば本番の版にも偽データの見本が出る。
import { describe, expect, it } from 'vitest';
import appSource from '../App.tsx?raw';
import liveSource from './FieldLiveRoute.tsx?raw';

describe('App.tsx の /field: 見本は門の内側だけ・本番は本物', () => {
  const lines = appSource.split('\n');
  const fieldRoutes = lines.filter((l) => /path=["']\/field(["'/])/.test(l));

  it('門の値は fieldDemoRouteEnabled(import.meta.env) から取る', () => {
    expect(appSource.length).toBeGreaterThan(2000);
    expect(appSource).toMatch(/const FIELD_DEMO_ROUTE = fieldDemoRouteEnabled\(import\.meta\.env\);/);
  });

  it('/field の Route は 1 本だけで、門が開いていれば見本・閉じていれば本物', () => {
    expect(fieldRoutes).toHaveLength(1);
    expect(fieldRoutes[0]).toMatch(/\{FIELD_DEMO_ROUTE \? <FieldDemoRoute \/> : <FieldLiveRoute \/>\}/);
    // 見本の部品が門の外（三項の外）に出ていない
    expect(appSource.match(/<FieldDemoRoute \/>/g)).toHaveLength(1);
  });

  it('本番の FieldLiveRoute は偽データ・見本の部品を読み込まない', () => {
    const imports = liveSource.split('\n').filter((l) => /^\s*import\b/.test(l));
    expect(imports.length).toBeGreaterThan(0);
    for (const l of imports) expect(l).not.toMatch(/fake|demo|Demo|Fake/);
    expect(liveSource).toMatch(/realFieldRuntime\(\)/);
  });
});
