import { describe, expect, it } from 'vitest';
import { describeDevice, deviceStatus } from './lookupDeviceInfo';

const NOW = new Date('2026-09-16T21:00:00');
const at = (iso: string) => iso;

describe('deviceStatus: いま生きているか', () => {
  it('停止中は最終使用より優先（止めたのに「使用中」と出ない）', () => {
    expect(deviceStatus(at('2026-09-16T20:59:00'), at('2026-09-16T20:59:30'), NOW).kind).toBe('stopped');
  });
  it('5 分以内は使用中、24 時間以内は今日、それ以上は放置', () => {
    expect(deviceStatus(at('2026-09-16T20:58:00'), null, NOW).kind).toBe('live');
    expect(deviceStatus(at('2026-09-16T12:00:00'), null, NOW).kind).toBe('today');
    expect(deviceStatus(at('2026-09-10T12:00:00'), null, NOW).kind).toBe('idle');
  });
  it('一度も使っていない・読めない日付は never（推測しない）', () => {
    expect(deviceStatus(null, null, NOW).kind).toBe('never');
    expect(deviceStatus('こわれた日付', null, NOW).kind).toBe('never');
  });
  it('判定の根拠（何分前か）を返す', () => {
    expect(deviceStatus(at('2026-09-16T20:30:00'), null, NOW).minutesAgo).toBe(30);
  });
});

describe('describeDevice: User-Agent から機種とブラウザ（推定）', () => {
  it('iPhone / iPad / Android / Windows / Mac を見分ける', () => {
    expect(describeDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605 Version/18.0 Mobile/15E148 Safari/604.1'))
      .toBe('iPhone・Safari');
    expect(describeDevice('Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605 Version/18.0 Safari/604.1'))
      .toBe('iPad・Safari');
    expect(describeDevice('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537 Chrome/128 Mobile Safari/537'))
      .toBe('Android スマホ・Chrome');
    expect(describeDevice('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537 Chrome/128 Safari/537 Edg/128'))
      .toBe('Windows パソコン・Edge');
    expect(describeDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605 Version/17 Safari/605'))
      .toBe('Mac・Safari');
  });
  it('読めないときは null（嘘の機種名を出さない）', () => {
    expect(describeDevice(null)).toBeNull();
    expect(describeDevice('')).toBeNull();
    expect(describeDevice('curl/8.4.0')).toBeNull();
  });
});
