import test from 'node:test';
import assert from 'node:assert/strict';
import {featureTags, featureText, migrateFeature, setFeatureTag, withFeatureFields} from './vehicleFeatures.mjs';
test('editing detailed vehicle preserves specific type instead of falling back to generic truck',()=>{
  assert.deepEqual(featureTags('青・10tダンプ'),{色:'青',車種:'10tダンプ'});
  assert.deepEqual(featureTags('白い軽トラック・入口側'),{色:'白',車種:'軽トラック'});
  assert.deepEqual(featureTags('黒・大型バン'),{色:'黒',車種:'大型バン'});
  assert.deepEqual(featureTags(''),{色:'',車種:''});
});

test('tags and the hand-written note are stored separately and never overwrite each other', () => {
  const legacy = migrateFeature('白いトラック・入口側');
  assert.deepEqual(legacy, { featureTags: { 色: '白', 車種: 'トラック' }, featureNote: '白いトラック・入口側' });
  const changed = setFeatureTag({ featureTags: {}, featureNote: '入口側' }, '色', '青');
  assert.deepEqual(changed, { featureTags: { 色: '青' }, featureNote: '入口側' });
  assert.equal(featureText({ featureTags: { 色: '白', 車種: 'トラック' }, featureNote: '入口側' }), '白・トラック・入口側');
  assert.equal(featureText({ featureTags: {}, featureNote: '' }), '');
  assert.equal(featureText({ featureTags: { 車種: '10tダンプ' } }), '10tダンプ');
});

test('visits read without featureTags/featureNote are migrated from the legacy sentence; stored fields win', () => {
  const legacy = withFeatureFields({ id: 'V1', feature: '白いトラック・入口側' });
  assert.equal(legacy.id, 'V1');
  assert.deepEqual(legacy.featureTags, { 色: '白', 車種: 'トラック' });
  assert.equal(legacy.featureNote, '白いトラック・入口側');
  assert.equal(featureText(legacy), '白いトラック・入口側');
  const stored = { feature: '白いトラック', featureTags: { 色: '青' }, featureNote: '入口側' };
  assert.equal(withFeatureFields(stored), stored);
  assert.deepEqual(withFeatureFields({ feature: '赤い軽トラック', featureNote: '奥側' }).featureNote, '奥側');
  assert.deepEqual(withFeatureFields({}).featureTags, {});
});
