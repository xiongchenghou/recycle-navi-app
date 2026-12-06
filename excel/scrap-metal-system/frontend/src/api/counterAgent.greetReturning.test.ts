import { beforeEach, describe, expect, it, vi } from 'vitest';
const http = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('axios', () => ({ default: { create: () => ({ post: http.post, interceptors: { request: { use: vi.fn() }, response: { use: vi.fn() } } }) } }));
import { fetchCurrentCounterSession } from './counterAgent';

/** 3-10: /session の greetReturning を真偽だけ通す。古い後端（鍵が無い）・変な値は null＝「初めて」の句 */
const standard = { id: 'visit-G', step: 'PROFILE', displayJson: '{}' };
beforeEach(() => { vi.clearAllMocks(); });
describe('greetReturning', () => {
  it.each([[true, true], [false, false], [undefined, null], [null, null], ['true', null], [1, null]])('%s → %s', async (raw, want) => {
    http.post.mockResolvedValue({ data: { session: standard, ended: null, version: 'v1', ...(raw === undefined ? {} : { greetReturning: raw }) } });
    expect((await fetchCurrentCounterSession('visit-G')).greetReturning).toBe(want);
  });
});
