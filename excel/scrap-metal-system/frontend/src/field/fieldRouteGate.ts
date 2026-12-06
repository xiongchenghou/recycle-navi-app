/**
 * /field で偽データの見本（FieldDemoRoute）を出してよいか。開発サーバーか、明示的に VITE_FIELD_DEMO=1 で作った版だけ。
 * それ以外（本番の版）の /field は本物の外場（FieldLiveRoute・大王 10-21 切替）。旧 field-frontend への転送（vercel.json）は外した。
 */
export function fieldDemoRouteEnabled(env: { DEV?: boolean; VITE_FIELD_DEMO?: string }): boolean {
  return env.DEV === true || env.VITE_FIELD_DEMO === '1';
}
