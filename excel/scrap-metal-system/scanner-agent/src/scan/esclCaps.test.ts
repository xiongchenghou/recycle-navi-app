import { describe, expect, it } from 'vitest';
import { AgentError } from '../jobs/errors';
import { CAPS_NO_PREFIX, CAPS_WITH_EXT, CAPS_WITHOUT_EXT, MALFORMED } from './__fixtures__/esclFixtures';
import { parseCapabilities } from './esclXml';

describe('parseCapabilities', () => {
  it('reads the identity block', () => {
    const caps = parseCapabilities(CAPS_WITH_EXT);
    expect(caps.makeAndModel).toBe('EPSON PX-M791FT');
    expect(caps.manufacturer).toBe('EPSON');
    expect(caps.serialNumber).toBe('XXPZ000000');
    expect(caps.version).toBe('2.63');
  });

  it('reads the platen limits as numbers', () => {
    const p = parseCapabilities(CAPS_WITH_EXT).platen;
    expect(p?.maxWidth).toBe(2551);
    expect(p?.maxHeight).toBe(3508);
    expect(p?.minWidth).toBe(16);
    expect(p?.maxOpticalXResolution).toBe(1200);
    expect(p?.maxOpticalYResolution).toBe(2400);
  });

  it('reads colour modes, formats and discrete resolutions', () => {
    const p = parseCapabilities(CAPS_WITH_EXT).platen;
    expect(p?.colorModes).toEqual(['BlackAndWhite1', 'Grayscale8', 'RGB24']);
    expect(p?.documentFormats).toEqual(['image/jpeg', 'application/pdf']);
    expect(p?.discreteResolutions).toEqual([
      { x: 100, y: 100 },
      { x: 300, y: 300 },
      { x: 600, y: 600 },
    ]);
    expect(p?.intents).toEqual(['Document', 'TextAndGraphic', 'Photo']);
  });

  // これを取り違えると eSCL 1.x 機で ScanJobs が丸ごと拒否される。
  it('detects DocumentFormatExt when advertised', () => {
    expect(parseCapabilities(CAPS_WITH_EXT).supportsDocumentFormatExt).toBe(true);
    expect(parseCapabilities(CAPS_WITH_EXT).platen?.documentFormatsExt).toEqual([
      'image/jpeg',
      'application/pdf',
    ]);
  });

  it('detects its absence', () => {
    const caps = parseCapabilities(CAPS_WITHOUT_EXT);
    expect(caps.supportsDocumentFormatExt).toBe(false);
    expect(caps.platen?.documentFormatsExt).toEqual([]);
  });

  it('survives a device with no <Adf> block', () => {
    const caps = parseCapabilities(CAPS_WITHOUT_EXT);
    expect(caps.hasAdf).toBe(false);
    expect(parseCapabilities(CAPS_WITH_EXT).hasAdf).toBe(true);
  });

  it('handles a device that uses no namespace prefixes at all', () => {
    const caps = parseCapabilities(CAPS_NO_PREFIX);
    expect(caps.makeAndModel).toBe('NO PREFIX MFP');
    expect(caps.platen?.maxWidth).toBe(2400);
    expect(caps.platen?.colorModes).toEqual(['RGB24']);
  });

  it('degrades to an empty resolution list rather than throwing', () => {
    expect(parseCapabilities(CAPS_NO_PREFIX).platen?.discreteResolutions).toEqual([]);
  });

  it('turns malformed XML into a typed error, not a crash', () => {
    expect(() => parseCapabilities(MALFORMED)).toThrowError(AgentError);
    try {
      parseCapabilities(MALFORMED);
    } catch (e) {
      expect((e as AgentError).code).toBe('protocol_error');
    }
  });

  it('rejects XML whose root is not ScannerCapabilities', () => {
    expect(() => parseCapabilities('<?xml version="1.0"?><html><body>404</body></html>')).toThrowError(
      AgentError
    );
  });
});
