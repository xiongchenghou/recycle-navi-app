import { describe, expect, it } from 'vitest';
import { buildScanSettingsXml } from './esclXml';

const REGION = { xOffset: 0, yOffset: 0, width: 1181, height: 827 };

const BASE = {
  region: REGION,
  xResolution: 300,
  yResolution: 300,
  includeDocumentFormatExt: false,
};

const GOLDEN = `<?xml version="1.0" encoding="UTF-8"?>
<scan:ScanSettings xmlns:pwg="http://www.pwg.org/schemas/2010/12/sm" xmlns:scan="http://schemas.hp.com/imaging/escl/2011/05/03">
  <pwg:Version>2.0</pwg:Version>
  <pwg:ScanRegions>
    <pwg:ScanRegion>
      <pwg:ContentRegionUnits>escl:ThreeHundredthsOfInches</pwg:ContentRegionUnits>
      <pwg:XOffset>0</pwg:XOffset>
      <pwg:YOffset>0</pwg:YOffset>
      <pwg:Width>1181</pwg:Width>
      <pwg:Height>827</pwg:Height>
    </pwg:ScanRegion>
  </pwg:ScanRegions>
  <pwg:InputSource>Platen</pwg:InputSource>
  <scan:ColorMode>RGB24</scan:ColorMode>
  <pwg:DocumentFormat>image/jpeg</pwg:DocumentFormat>
  <scan:XResolution>300</scan:XResolution>
  <scan:YResolution>300</scan:YResolution>
</scan:ScanSettings>
`;

describe('buildScanSettingsXml', () => {
  it('matches the golden request byte for byte', () => {
    expect(buildScanSettingsXml(BASE)).toBe(GOLDEN);
  });

  // sane-airscan はこの前綴を宣言せずに出す。機器は不透明なトークンとして扱う。
  // 「XML として正しくないから直そう」としたら壊れる、という一点。
  it('emits the escl: prefix unbound — no xmlns:escl is declared', () => {
    const xml = buildScanSettingsXml(BASE);
    expect(xml).toContain('<pwg:ContentRegionUnits>escl:ThreeHundredthsOfInches</pwg:ContentRegionUnits>');
    expect(xml).not.toContain('xmlns:escl');
  });

  it('keeps the element order the schema-strict devices expect', () => {
    const xml = buildScanSettingsXml({ ...BASE, includeDocumentFormatExt: true });
    const order = [
      'pwg:Version',
      'pwg:ScanRegions',
      'pwg:ContentRegionUnits',
      'pwg:XOffset',
      'pwg:YOffset',
      'pwg:Width',
      'pwg:Height',
      'pwg:InputSource',
      'scan:ColorMode',
      'pwg:DocumentFormat>',
      'scan:DocumentFormatExt',
      'scan:XResolution',
      'scan:YResolution',
    ];
    const positions = order.map((tag) => xml.indexOf(`<${tag}`));
    expect(positions.every((p) => p >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it('emits DocumentFormatExt only when the capabilities advertise it', () => {
    expect(buildScanSettingsXml(BASE)).not.toContain('DocumentFormatExt');
    expect(buildScanSettingsXml({ ...BASE, includeDocumentFormatExt: true })).toContain(
      '<scan:DocumentFormatExt>image/jpeg</scan:DocumentFormatExt>'
    );
  });

  it('omits Intent by default and emits it only when asked', () => {
    expect(buildScanSettingsXml(BASE)).not.toContain('Intent');
    expect(buildScanSettingsXml({ ...BASE, intent: 'Document' })).toContain(
      '<scan:Intent>Document</scan:Intent>'
    );
  });

  it('omits MustHonor by default (sane-airscan does not send it)', () => {
    expect(buildScanSettingsXml(BASE)).toContain('<pwg:ScanRegions>');
    expect(buildScanSettingsXml(BASE)).not.toContain('MustHonor');
  });

  it('adds MustHonor as an attribute on ScanRegions when opted in', () => {
    expect(buildScanSettingsXml({ ...BASE, mustHonor: true })).toContain(
      '<pwg:ScanRegions pwg:MustHonor="true">'
    );
  });

  // Platen からしか読まない。Duplex は Feeder 専用要素。
  it('never emits Duplex for the platen', () => {
    expect(buildScanSettingsXml(BASE)).not.toContain('Duplex');
    expect(buildScanSettingsXml({ ...BASE, intent: 'Photo', mustHonor: true })).not.toContain('Duplex');
  });

  it('reflects the region and resolution it was given', () => {
    const xml = buildScanSettingsXml({
      ...BASE,
      region: { xOffset: 59, yOffset: 118, width: 787, height: 551 },
      xResolution: 200,
      yResolution: 200,
    });
    expect(xml).toContain('<pwg:XOffset>59</pwg:XOffset>');
    expect(xml).toContain('<pwg:YOffset>118</pwg:YOffset>');
    expect(xml).toContain('<pwg:Width>787</pwg:Width>');
    expect(xml).toContain('<pwg:Height>551</pwg:Height>');
    expect(xml).toContain('<scan:XResolution>200</scan:XResolution>');
  });

  it('honours a non-default colour mode and format', () => {
    const xml = buildScanSettingsXml({ ...BASE, colorMode: 'Grayscale8', documentFormat: 'application/pdf' });
    expect(xml).toContain('<scan:ColorMode>Grayscale8</scan:ColorMode>');
    expect(xml).toContain('<pwg:DocumentFormat>application/pdf</pwg:DocumentFormat>');
  });
});
