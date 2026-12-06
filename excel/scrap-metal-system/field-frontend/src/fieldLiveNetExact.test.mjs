import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { projectLiveReadings } from './fieldLivePresentation.mjs';
import { exactNet } from './fieldReadingSummary.mjs';
const fixture = JSON.parse(readFileSync(new URL('../docs/acceptance/fixtures/field-source-v2-three-states.json', import.meta.url), 'utf8')).result;

test('net is gross − deduction on the exact decimal strings, keeping their scale', () => {
  assert.equal(exactNet('55.00', '2.00'), '53.00');
  assert.equal(exactNet('0.3', '0.1'), '0.2');
  assert.equal(exactNet('74', '0'), '74');
  assert.equal(exactNet('12.5', '0.05'), '12.45');
  assert.equal(exactNet('x', '1'), null);
});
test('a recorded card takes its net from grossDecimal/deductionDecimal, never from the double recorded_value', () => {
  const view = structuredClone(fixture);
  const source = view.readingSources.find(r => r.sourceStatus === 'AUTHORITATIVE' && r.recordedSource.unitCode === 'kg');
  view.kernel.result.state.lines[source.lineId].readings[source.readingId].recorded.value = 52.99999999999999; // what a double can hold
  const rows = projectLiveReadings({ work: { workId: view.workId, view }, catalogItems: [], localDrafts: [] });
  const row = rows.find(r => r.scope.readingId === source.readingId);
  assert.equal(row.net.value, exactNet(source.recordedSource.grossDecimal, source.recordedSource.deductionDecimal));
});
