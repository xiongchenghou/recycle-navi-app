import test from 'node:test';
import assert from 'node:assert/strict';
import * as completion from './plateCompletion.mjs';

test('missing plate fields follow actual current values, not edit history', () => {
  assert.equal(typeof completion.missingPlateFields, 'function');
  const plate = {number:'5678', region:'', kind:'', kana:''};
  assert.deepEqual(completion.missingPlateFields(plate).map(f=>f.key), ['region','kind','kana']);
  assert.deepEqual(completion.missingPlateFields({...plate,region:'相模',kind:'130'}).map(f=>f.key), ['kana']);
  assert.deepEqual(completion.missingPlateFields({...plate,region:'相模',kind:'130',kana:'そ'}), []);
  assert.deepEqual(plate, {number:'5678',region:'',kind:'',kana:''});
});

test('blank and absent optional fields never count as completed', () => {
  assert.equal(typeof completion.missingPlateFields, 'function');
  assert.deepEqual(completion.missingPlateFields({number:'41',region:'  ',kind:null}).map(f=>f.key), ['region','kind','kana']);
});

test('the detail reminder names the one missing field, or counts several (C-Detail / C-S6)', () => {
  assert.equal(completion.plateReminder({number:'8359', region:'相模', kind:'300', kana:'あ'}), null);
  assert.deepEqual(completion.plateReminder({number:'8359', region:'相模', kind:'300', kana:''}), {field:'kana', label:'かな を入力', count:1});
  assert.deepEqual(completion.plateReminder({number:'5678', region:'', kind:'', kana:''}), {field:'details', label:'車牌を補足', count:3});
});
