import { describe, expect, it } from 'vitest';
import { formatSlackTestResults } from './slackTestResults';
import { jaJP } from '../i18n/locales/ja-JP';

const t = (k: string) => (jaJP as Record<string, string>)[k] ?? k;

describe('formatSlackTestResults', () => {
  it('🔴 宛先 3 つを既定→買取→販売の順に、結果つきで並べる', () => {
    expect(formatSlackTestResults({ SALE: 'NOT_SET', DEFAULT: 'SENT', PURCHASE: 'FAILED' }, t))
      .toBe('既定 ✓・#買取伝票 ✗ 届かず・#販売伝票 未設定');
  });

  it('旧サーバー（results なし）は空文字で、従来の文言だけになる', () => {
    expect(formatSlackTestResults(undefined, t)).toBe('');
  });
});
