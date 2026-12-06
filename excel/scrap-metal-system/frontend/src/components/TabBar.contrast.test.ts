// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { STATE_COLORS, tabStatusTextColor } from './TabBar';
import shellCss from '../styles/entry-shell.css?raw';
import badgeCss from '../styles/order-tabs.css?raw';
import tabBarSource from './TabBar.tsx?raw';
import { TAB_MAX_W, TAB_MIN_W } from '../utils/tabBarLayout';

type RGB = [number, number, number];

function rule(source: string, selector: string): string {
  const line = source.split('\n').find(candidate => {
    const trimmed = candidate.trim();
    return trimmed.startsWith(selector) && /^\s*\{/.test(trimmed.slice(selector.length));
  });
  if (!line) throw new Error(`Missing rendered colour rule: ${selector}`);
  const start = source.indexOf(line);
  return source.slice(start, source.indexOf('}', start));
}
function hex(value: string): RGB {
  return [1, 3, 5].map(start => parseInt(value.slice(start, start + 2), 16)) as RGB;
}
function luminance(rgb: RGB): number {
  const linear = rgb.map(channel => {
    const s = channel / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
}
function contrast(foreground: RGB, background: RGB): number {
  const levels = [luminance(foreground), luminance(background)].sort((a, b) => a - b);
  return (levels[1] + 0.05) / (levels[0] + 0.05);
}
function property(block: string, name: string): string {
  const match = block.match(new RegExp(`(?:^|[;{])\\s*${name}:\\s*(#[0-9a-fA-F]{6})`));
  if (!match) throw new Error(`Missing rendered colour property: ${name}`);
  return match[1];
}
function surfaces(dark: boolean): RGB[] {
  const block = rule(shellCss, dark ? '.dark .entry-shell' : '.entry-shell');
  const errorBlock = rule(shellCss, dark ? '.dark .entry-shell .entry-tab.accent-red' : '.entry-shell .entry-tab.accent-red');
  return ['surface', 'hover', 'finished']
    .map(name => hex(property(block, `--entry-shell-${name}`)))
    .concat([hex(property(errorBlock, 'background'))]);
}

describe('small tab labels retain contrast on the actual shell surfaces', () => {
  for (const dark of [false, true]) {
    const theme = dark ? 'dark' : 'light';
    for (const [state, colours] of Object.entries(STATE_COLORS)) {
      if (state === 'empty') continue;
      it(`${theme} ${state} stays readable on normal, hovered, completed and error tabs`, () => {
        const foreground = hex(tabStatusTextColor(colours[theme], dark));
        for (const background of surfaces(dark)) {
          expect(contrast(foreground, background)).toBeGreaterThanOrEqual(4.5);
        }
      });
    }

    for (const type of ['PURCHASE', 'SALE']) {
      it(`${theme} ${type} badge is the approved solid fill with white bold text (known contrast accepted by the owner)`, () => {
        const selector = type === 'SALE' ? ".slip-type-badge[data-slip-type='SALE']" : '.slip-type-badge';
        const block = rule(badgeCss, selector);
        const fill = type === 'SALE' ? '#FF7900' : '#0071E3';
        expect(block.toUpperCase()).toContain(`BACKGROUND: VAR(--TAB-SOLID-${type === 'SALE' ? 'SALE' : 'PURCHASE'}, ${fill})`);
        if (type === 'PURCHASE') {
          expect(block).toContain('color: #ffffff');
          expect(Number(block.match(/font-weight:\s*(\d+)/)?.[1])).toBeGreaterThanOrEqual(700);
          expect(Number(block.match(/font-size:\s*(\d+)px/)?.[1])).toBeGreaterThanOrEqual(15);
        }
        // 白字の対比度（3.98／2.63）は大王が承知のうえで受け入れた。これより悪くならないことだけ守る。
        expect(contrast(hex('#ffffff'), hex(fill))).toBeGreaterThanOrEqual(type === 'SALE' ? 2.6 : 3.9);
      });
    }

    it(`${theme}: no gradient, animation or dark-theme override on the badge`, () => {
      const lines = badgeCss.split('\n').filter(line => line.includes('.slip-type-badge'));
      expect(lines.join('\n')).not.toMatch(/gradient|animation/);
      expect(lines.some(line => line.trim().startsWith('.dark'))).toBe(false);
    });
  }

  // ── 订单标签・纯色方案：选中标签的白字（大王已知情并接受低对比度，用加粗加大补）──────────
  describe('selected tab solid fills', () => {
    const variable = (name: string) => {
      const match = shellCss.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`));
      if (!match) throw new Error(`Missing variable ${name}`);
      return match[1];
    };
    it('records the known contrast of white text on the approved fills (3.98 / 2.63) so a silent worsening is stopped', () => {
      const white = hex(variable('--tab-solid-ink'));
      expect(contrast(white, hex(variable('--tab-solid-purchase')))).toBeGreaterThanOrEqual(3.9);
      expect(contrast(white, hex(variable('--tab-solid-sale')))).toBeGreaterThanOrEqual(2.6);
    });
    it('the badge text on its white pill keeps readable contrast (sale 4.98, purchase 3.98)', () => {
      const white = hex('#ffffff');
      expect(contrast(hex(variable('--tab-badge-sale-on-white')), white)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(hex(variable('--tab-solid-purchase')), white)).toBeGreaterThanOrEqual(3.9);
    });
    it('the white status/signature pills on a selected tab keep 4.5:1 for their text colours', () => {
      const white = hex('#ffffff');
      const pill = (state: string) => {
        const m = shellCss.match(new RegExp(`data-tab-state='${state}'\\]\\.chrome-tab-active:not\\(\\.accent-red\\) \\.entry-tab__status\\s*\\{\\s*color:\\s*(#[0-9a-fA-F]{6})`));
        if (!m) throw new Error(`Missing pill colour rule for ${state}`);
        return m[1];
      };
      expect(contrast(hex(pill('modified')), white)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(hex(pill('void')), white)).toBeGreaterThanOrEqual(4.5);
      const signed = shellCss.match(/entry-tab__counter-signed\s*\{[^}]*color:\s*(#[0-9a-fA-F]{6})/);
      expect(signed).not.toBeNull();
      expect(contrast(hex(signed![1]), white)).toBeGreaterThanOrEqual(4.5);
    });
    it('every tab (selected too) shares one width: up to 360, down to 190（大王 2026-10-24「乙 等宽」）', () => {
      expect(tabBarSource).toContain('style={{ flex: `0 1 ${TAB_MAX_W}px`, maxWidth: TAB_MAX_W, minWidth: TAB_MIN_W }}');
      expect(tabBarSource).not.toMatch(/isActive\s*\?\s*\{\s*flex:/);
      expect(TAB_MAX_W).toBe(360);
      expect(TAB_MIN_W).toBe(190);
    });
    it('selected-tab text is bold and large to offset the low contrast', () => {
      expect(shellCss).toMatch(/chrome-tab-active:not\(\.accent-red\) \.entry-tab__plate\s*\{[^}]*font-size:\s*(1[89]|[2-9]\d)px[^}]*font-weight:\s*[78]00/);
      expect(shellCss).toMatch(/chrome-tab-active:not\(\.accent-red\) \.entry-tab__customer\s*\{[^}]*font-size:\s*(1[6-9]|[2-9]\d)px[^}]*font-weight:\s*[78]00/);
    });
  });

  it('does not manufacture a colour for a blank tab', () => {
    expect(tabStatusTextColor(STATE_COLORS.empty.light, false)).toBe('transparent');
  });

  it('the open overflow button has sufficient text and icon contrast', () => {
    const block = rule(shellCss, ".system-shell .entry-nav [data-nav-overflow][aria-expanded='true']");
    expect(contrast(hex(property(block, 'color')), hex(property(block, 'background')))).toBeGreaterThanOrEqual(4.5);
  });

  it('reduced motion covers the resizing navigation container itself', () => {
    const reduced = shellCss.slice(shellCss.indexOf('@media (prefers-reduced-motion: reduce)'));
    const selectors = reduced.slice(reduced.indexOf('{') + 1, reduced.indexOf('{', reduced.indexOf('{') + 1));
    expect(selectors.split(',').map(value => value.trim())).toContain('.system-shell .entry-nav');
    expect(reduced).toContain('transition: none !important');
  });
});
