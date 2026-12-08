/**
 * 正式版（網上・1 台ずつ登録・大王 11-20）の manifest と構築の切り替えを見張る。
 *   manifest.prod.xml … 店の PC。https://excel.recycle-navi.co.jp から。localhost は 1 つも無い
 *   manifest.xml      … 外出 Mac の本機版（local-host/server.mjs）。表示名「開単パネル（外出・断網用）」
 * 2 つの違いは Id・版・表示名・住所・冒頭の説明だけ（ボタンや Runtimes を片方だけ変えて、店の PC だけ壊れるのを防ぐ）。
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LOCAL_OFFICE, OFFICE_CDN, hostedEnvProblems, isHosted, officeJsHtml } from '../scripts/hosted.mjs';

const dir = path.dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => fs.readFileSync(path.join(dir, rel), 'utf8');
const dev = read('../manifest.xml');
const prod = read('../manifest.prod.xml');
const HOST = 'https://excel.recycle-navi.co.jp';
const tag = (xml: string, t: string) => new RegExp(`<${t}>([^<]*)</${t}>`).exec(xml)?.[1];
const displayName = (xml: string) => /<DisplayName DefaultValue="([^"]*)"/.exec(xml)?.[1];

describe('manifest.prod.xml（正式版）', () => {
  it('localhost・127.0.0.1 が 1 つも無い', () => {
    expect(prod).not.toMatch(/localhost|127\.0\.0\.1/i);
  });
  it('住所は配信元か SupportUrl（Web）だけ・すべて https', () => {
    const urls = [...prod.matchAll(/(?:DefaultValue|Url)="(https?:[^"]+)"|<AppDomain>([^<]+)<\/AppDomain>/g)].map((m) => m[1] ?? m[2]);
    expect(urls.length).toBeGreaterThan(8);
    for (const u of urls) expect(u.startsWith(`${HOST}/`) || u === HOST || u === 'https://app.recycle-navi.co.jp', u).toBe(true);
  });
  it('Id は本機版と違う GUID（同じ账号に両方入っても打ち合わない・方案甲）', () => {
    expect(tag(prod, 'Id')).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(tag(prod, 'Id')).not.toBe(tag(dev, 'Id'));
  });
  it('表示名: 正式版「開単パネル」・本機版「開単パネル（外出・断網用）」（大王 11-20 方案甲）', () => {
    expect(displayName(prod)).toBe('開単パネル');
    expect(displayName(dev)).toBe('開単パネル（外出・断網用）');
  });
  it('版は 4 桁の数字（正式版は 1.0.0.0 から）', () => {
    expect(tag(prod, 'Version')).toMatch(/^\d+\.\d+\.\d+\.\d+$/);
  });
  it('Id・版・表示名・住所・冒頭の説明のほかは本機版と 1 字も違わない', () => {
    const norm = (xml: string) => xml
      .replace(/<!--[\s\S]*?-->/, '')
      .replace(/<Id>[^<]*<\/Id>/, '<Id/>')
      .replace(/<Version>[^<]*<\/Version>/, '<Version/>')
      .replace(/<DisplayName DefaultValue="[^"]*"/, '<DisplayName')
      .split('https://localhost:3100').join('@HOST').split(HOST).join('@HOST');
    expect(norm(prod)).toBe(norm(dev));
    expect(norm(prod)).toContain('@HOST/taskpane.html'); // 置換が空振りしていない
  });
});

describe('構築の切り替え（scripts/hosted.mjs）', () => {
  const pages = ['../taskpane.html', '../dialog.html'].map(read);
  it('本機版の html は /office/office.js を読む（本機小服務の写し）', () => {
    for (const h of pages) expect(h).toContain(LOCAL_OFFICE);
    for (const h of pages) expect(officeJsHtml(h, false)).toBe(h);
  });
  it('正式版の html は微軟 CDN から読み、/office/ は残らない（dialog の document.write の中も）', () => {
    for (const h of pages) {
      const out = officeJsHtml(h, true);
      expect(out).toContain(OFFICE_CDN);
      expect(out).not.toContain('/office/');
    }
    expect(OFFICE_CDN).toBe('https://appsforoffice.microsoft.com/lib/1/hosted/office.js');
  });
  it('VITE_HOSTED=1 のときだけ正式版', () => {
    expect(isHosted({})).toBe(false);
    expect(isHosted({ VITE_HOSTED: '0' })).toBe(false);
    expect(isHosted({ VITE_HOSTED: '1' })).toBe(true);
  });
  it('正式版で後端の住所が無い・相対・http・商品選択と食い違い → 構築を止める理由が出る', () => {
    const ok = { VITE_HOSTED: '1', VITE_API_BASE: 'https://api.recycle-navi.co.jp/api', VITE_API_URL: 'https://api.recycle-navi.co.jp/api' };
    expect(hostedEnvProblems(ok)).toEqual([]);
    expect(hostedEnvProblems({ VITE_HOSTED: '1' })[0]).toMatch(/VITE_API_BASE/);
    expect(hostedEnvProblems({ ...ok, VITE_API_BASE: '/api', VITE_API_URL: '/api' })[0]).toMatch(/https の絶対住所/);
    expect(hostedEnvProblems({ ...ok, VITE_API_BASE: 'http://api.example.jp/api', VITE_API_URL: 'http://api.example.jp/api' })[0]).toMatch(/https/);
    expect(hostedEnvProblems({ ...ok, VITE_API_URL: '' })[0]).toMatch(/VITE_API_URL/);
    expect(hostedEnvProblems({})).toEqual([]); // 本機版は何も要らない
  });
  it('package.json に正式版の構築口（build:hosted）がある', () => {
    const pkg = JSON.parse(read('../package.json'));
    expect(pkg.scripts['build:hosted']).toMatch(/VITE_HOSTED=1/);
    expect(pkg.scripts['build:hosted']).toMatch(/VITE_API_URL=/);
  });
});
