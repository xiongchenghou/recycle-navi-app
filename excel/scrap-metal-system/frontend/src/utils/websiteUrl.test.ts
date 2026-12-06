import { describe, expect, it } from 'vitest';
import { resolveWebsiteUrl } from './websiteUrl';

describe('resolveWebsiteUrl — 官网 status 的相对 URL', () => {
  it('adminUrl 与 image 的根相对路径都使用传入的官网 Preview 基址', () => {
    const preview = 'https://jinwa-preview.example/';
    expect(resolveWebsiteUrl('/admin?tab=public&item=iron', preview))
      .toBe('https://jinwa-preview.example/admin?tab=public&item=iron');
    expect(resolveWebsiteUrl('/images/materials/iron.webp', preview))
      .toBe('https://jinwa-preview.example/images/materials/iron.webp');
  });

  it('官网返回的绝对 URL 原样保留', () => {
    const absolute = 'https://cdn.jinwa.example/materials/copper.webp?rev=2';
    expect(resolveWebsiteUrl(absolute, 'https://jinwa-preview.example')).toBe(absolute);
  });

  it('空值不制造假链接', () => {
    expect(resolveWebsiteUrl(null, 'https://jinwa-preview.example')).toBeNull();
    expect(resolveWebsiteUrl('', 'https://jinwa-preview.example')).toBeNull();
  });

  it.each([
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'java\nscript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'data\t:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    '//evil.example/admin',
    '\\\\evil.example\\admin',
  ])('危险 URL %s 一律 fail closed', (unsafe) => {
    expect(resolveWebsiteUrl(unsafe, 'https://jinwa-preview.example')).toBeNull();
  });

  it('相对 URL 没有明确官网基址时不静默回退生产', () => {
    expect(resolveWebsiteUrl('/admin?tab=public&item=1', '')).toBeNull();
    expect(resolveWebsiteUrl('/images/iron.webp', undefined)).toBeNull();
  });

  it('相对 URL 只能留在配置官网的同源范围内', () => {
    expect(resolveWebsiteUrl('images/iron.webp', 'https://preview.example/base/'))
      .toBe('https://preview.example/base/images/iron.webp');
    expect(resolveWebsiteUrl('//evil.example/iron.webp', 'https://preview.example')).toBeNull();
  });
});
