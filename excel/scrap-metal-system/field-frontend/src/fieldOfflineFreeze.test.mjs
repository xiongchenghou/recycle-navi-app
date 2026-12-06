import test from 'node:test';
import assert from 'node:assert/strict';
import { freezeOffline } from './fieldOfflineFreeze.mjs';

test('🔴 離線: 書く口はすべて何もしない・書ける印は false（大王 10-19 外場は手を止める）', async () => {
  const calls = [];
  const spy = name => (...args) => { calls.push(name); return true; };
  const writes = ['rawInput', 'selectProduct', 'startWithProduct', 'beginWeightOnly', 'recordReading', 'recordAndNext', 'removeReading',
    'beginCorrection', 'correctReading', 'cancelCorrection', 'nextReading', 'newWork', 'selectReading', 'acknowledgeReview', 'prepareSend', 'sendToOffice', 'openPlate'];
  const actions = Object.fromEntries(writes.map(name => [name, spy(name)]));
  const status = { rereadWork: { enabled: true, run: spy('reread') } };
  const frozen = freezeOffline(
    { input: true, deduction: true, tare: true, dustRate: true, record: true, next: true, beginWeightOnly: true, sendOffice: true, newWork: true, selectProduct: true, prepareSend: true, fullMeasurement: true },
    { ...actions, status, navigate: spy('navigate'), home: spy('home'), target: spy('target'), catalogRead: spy('catalogRead') });
  for (const name of writes) {
    assert.equal(typeof frozen.actions[name], 'function', `${name} は形を残す（押せる形は画面が灰色にする）`);
    assert.equal(await frozen.actions[name]({ workId: 'w' }), false, name);
  }
  assert.deepEqual(calls, [], '書く口は 1 つも呼ばれない');
  for (const [key, value] of Object.entries(frozen.capabilities)) assert.equal(value, key === 'fullMeasurement', key);
  frozen.actions.navigate('detail'); frozen.actions.home(); frozen.actions.target('weight'); frozen.actions.catalogRead('loadFirst');
  assert.equal(frozen.actions.status, status, '照会・再送（同じ要求）・読み直しは残す');
  assert.deepEqual(calls, ['navigate', 'home', 'target', 'catalogRead']);
});
