import { describe, expect, it } from 'vitest';
import { AgentError } from '../jobs/errors';
import { MALFORMED, STATUS_DOWN_JAM, STATUS_PWG_STATE, STATUS_SCAN_STATE } from './__fixtures__/esclFixtures';
import { isReadyState, parseStatus } from './esclXml';

describe('parseStatus', () => {
  // 参考にした2実装で前綴が食い違っている箇所。どちらでも読めないと機種で全滅する。
  it('reads pwg:State', () => {
    expect(parseStatus(STATUS_PWG_STATE)).toMatchObject({ state: 'Idle', adfState: 'ScannerAdfEmpty' });
  });

  it('reads scan:State', () => {
    expect(parseStatus(STATUS_SCAN_STATE)).toMatchObject({ state: 'Processing' });
  });

  it('leaves adfState undefined when the device omits it', () => {
    expect(parseStatus(STATUS_SCAN_STATE).adfState).toBeUndefined();
  });

  it('reads Down + a jammed ADF', () => {
    expect(parseStatus(STATUS_DOWN_JAM)).toMatchObject({ state: 'Down', adfState: 'ScannerAdfJam' });
  });

  it('maps an unknown state string to Unknown rather than throwing', () => {
    const xml = '<scan:ScannerStatus><pwg:State>Hibernating</pwg:State></scan:ScannerStatus>';
    expect(parseStatus(xml).state).toBe('Unknown');
  });

  it('turns malformed XML into a typed error', () => {
    expect(() => parseStatus(MALFORMED)).toThrowError(AgentError);
  });
});

describe('isReadyState', () => {
  it('only Idle counts as ready', () => {
    expect(isReadyState('Idle')).toBe(true);
    for (const s of ['Processing', 'Testing', 'Stopped', 'Down', 'Unknown'] as const) {
      expect(isReadyState(s)).toBe(false);
    }
  });
});
