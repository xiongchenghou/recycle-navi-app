import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Synthetic browser coverage checks hit testing and layout; these guards retain the minimum sizes.
test('the connection menu button is at least 48 × 48', () => {
  const css = readFileSync(new URL('./FieldConnectionEntry.css', import.meta.url), 'utf8');
  const rule = css.match(/\.c-field-connection-menu summary\{([^}]*)\}/)[1];
  assert.ok(Number(rule.match(/width:(\d+)px/)[1]) >= 48);
  assert.ok(Number(rule.match(/height:(\d+)px/)[1]) >= 48);
});

test('the four language buttons in the menu are at least 48 high and 48 wide', () => {
  const css = readFileSync(new URL('./FieldConnectionEntry.css', import.meta.url), 'utf8');
  const rule = css.match(/\.c-field-connection-languages button\s*\{([^}]*)\}/)[1];
  assert.ok(Number(rule.match(/min-height:\s*(\d+)px/)[1]) >= 48);
  assert.ok(Number(rule.match(/min-width:\s*(\d+)px/)[1]) >= 48);
});
