import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appSettings, PRODUCTION_API, SettingsError } from './settings';

test('既定は正式の 1 つだけ', () => {
  assert.deepEqual(appSettings({}), { apiBase: PRODUCTION_API, production: true, uiPort: 47820 });
  assert.equal(appSettings({ STORE_APP_API_BASE: `${PRODUCTION_API}/` }).production, true);
});

test('試験は手元の後端だけ・よその宛先へは鍵を送らない', () => {
  assert.deepEqual(appSettings({ STORE_APP_API_BASE: 'http://127.0.0.1:8080/api/' }),
    { apiBase: 'http://127.0.0.1:8080/api', production: false, uiPort: 47820 });
  for (const bad of ['https://evil.example/api', 'http://192.168.1.5:8080/api', 'http://user:pw@localhost/api', 'not a url']) {
    assert.throws(() => appSettings({ STORE_APP_API_BASE: bad }), SettingsError, bad);
  }
  assert.throws(() => appSettings({ STORE_APP_UI_PORT: '80' }), SettingsError);
});
