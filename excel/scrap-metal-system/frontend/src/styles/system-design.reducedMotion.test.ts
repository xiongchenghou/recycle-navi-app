import { describe, expect, it } from 'vitest';
import designCss from './system-design.css?raw';

describe('system design reduced motion contract', () => {
  it('lets the OS preference override transition utility classes on shared controls', () => {
    const reducedBlock = designCss.slice(designCss.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(reducedBlock).toMatch(/\.system-action[\s\S]*transition:\s*none\s*!important/);
    expect(reducedBlock).toMatch(/\.system-action[\s\S]*animation:\s*none\s*!important/);
  });
});
