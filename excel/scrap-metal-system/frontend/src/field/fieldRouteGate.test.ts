import { describe, expect, it } from 'vitest';
import { fieldDemoRouteEnabled } from './fieldRouteGate';

describe('外場の見本の入口', () => {
  it('本番の版（DEV でなく旗も無い）では開かない', () => {
    expect(fieldDemoRouteEnabled({ DEV: false })).toBe(false);
    expect(fieldDemoRouteEnabled({ DEV: false, VITE_FIELD_DEMO: '0' })).toBe(false);
    expect(fieldDemoRouteEnabled({ DEV: false, VITE_FIELD_DEMO: 'true' })).toBe(false);
  });
  it('開発サーバー、または VITE_FIELD_DEMO=1 の版だけ開く', () => {
    expect(fieldDemoRouteEnabled({ DEV: true })).toBe(true);
    expect(fieldDemoRouteEnabled({ DEV: false, VITE_FIELD_DEMO: '1' })).toBe(true);
  });
});
