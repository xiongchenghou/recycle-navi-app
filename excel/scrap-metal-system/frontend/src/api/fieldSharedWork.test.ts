// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import client from './client';
import { fieldSharedWorkApi } from './fieldSharedWork';
import { SHIFT, WORK, shiftsFixture, snapshotFixture } from '../utils/fieldSharedWorkSnapshot.fixtures';
const originalAdapter = client.defaults.adapter;
afterEach(() => {
  vi.useRealTimers();
  client.defaults.adapter = originalAdapter;
  localStorage.clear();
});
describe('STAFF-only FIELD transport', () => {
  it('encodes the paired canonical time/UUID cursor without converting microseconds or +09:00', async () => {
    const cursor = { beforeOpenedAt: '2026-10-04T09:00:00.123456+09:00', beforeShiftId: SHIFT };
    let requestUrl = '';
    client.defaults.adapter = async (config) => {
      requestUrl = client.getUri(config);
      return { data: JSON.stringify(shiftsFixture()), status: 200, statusText: 'OK', headers: {}, config };
    };
    await fieldSharedWorkApi.shifts(cursor, new AbortController().signal);
    expect(requestUrl).toContain('%2B09:00');
    const query = new URL(requestUrl, 'http://local.invalid').searchParams;
    expect(query.get('beforeOpenedAt')).toBe('2026-10-04T09:00:00.123456+09:00');
    expect(query.get('beforeShiftId')).toBe(SHIFT);
  });
  it('does not mix a CLOSED page into the requested OPEN selector', async () => {
    const page = shiftsFixture();
    Object.assign(page, {
      state: 'CLOSED',
      items: [{ ...page.items[0], shiftState: 'CLOSED', closedAt: '2026-10-04T12:00:00+09:00' }],
    });
    client.defaults.adapter = async (config) => ({
      data: JSON.stringify(page),
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    });
    await expect(fieldSharedWorkApi.shifts(null, new AbortController().signal)).rejects.toThrow();
  });
  it('restoration cannot silently replace the device key being verified', async () => {
    const page = shiftsFixture();
    client.defaults.adapter = async (config) => ({
      data: JSON.stringify({
        wireVersion: 'staff-work-context/1',
        principalKind: 'STAFF',
        principalId: '7',
        deviceKey: 'other_key',
        shiftId: SHIFT,
        mode: 'TEST',
      }),
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    });
    await expect(
      fieldSharedWorkApi.context('7', page.items[0] as never, 'pc_key', new AbortController().signal)
    ).rejects.toThrow();
  });
  it('uses current JWT / exact profiles and nullable request fields; no terminal or business writes', async () => {
    localStorage.setItem('auth_token', 'synthetic-jwt');
    const requests: { url: string; method: string; body: unknown; params: unknown; bearer: unknown }[] = [];
    const context = {
      wireVersion: 'staff-work-context/1',
      principalKind: 'STAFF',
      principalId: '7',
      deviceKey: 'pc_key',
      shiftId: SHIFT,
      mode: 'TEST',
    };
    client.defaults.adapter = async (config) => {
      requests.push({
        url: config.url!,
        method: config.method!,
        body: config.data ? JSON.parse(config.data) : null,
        params: config.params,
        bearer: config.headers.Authorization,
      });
      const data =
        config.url === '/field-shifts'
          ? shiftsFixture()
          : config.url === '/shared-work/context'
            ? context
            : config.url === '/shared-work/list'
              ? {
                  wireVersion: 'sw-wire/1',
                  kind: 'list',
                  result: { items: [snapshotFixture().result.kernel.result.summary], nextToken: null },
                }
              : snapshotFixture();
      return { data: JSON.stringify(data), status: 200, statusText: 'OK', headers: {}, config };
    };
    const signal = new AbortController().signal;
    const page = await fieldSharedWorkApi.shifts(null, signal);
    expect(page.items[0].shiftId).toBe(SHIFT);
    const c = await fieldSharedWorkApi.context('7', page.items[0], null, signal);
    expect(c.deviceKey).toBe('pc_key');
    expect((await fieldSharedWorkApi.list(c.deviceKey, 'page_1', null, signal)).items[0].workId).toBe(WORK);
    expect((await fieldSharedWorkApi.snapshot(c.deviceKey, 'page_1', WORK, null, signal)).atCursor).toEqual({
      epoch: 2,
      seq: 20,
    });
    expect(requests).toEqual([
      {
        url: '/field-shifts',
        method: 'get',
        body: null,
        params: { state: 'OPEN', limit: 20 },
        bearer: 'Bearer synthetic-jwt',
      },
      {
        url: '/shared-work/context',
        method: 'post',
        body: { shiftId: SHIFT, existingDeviceKey: null },
        params: undefined,
        bearer: 'Bearer synthetic-jwt',
      },
      {
        url: '/shared-work/list',
        method: 'post',
        body: {
          wireVersion: 'field-pc-tab-list/1',
          deviceKey: 'pc_key',
          clientSessionKey: 'page_1',
          afterToken: null,
          limit: 100,
        },
        params: undefined,
        bearer: 'Bearer synthetic-jwt',
      },
      {
        url: '/shared-work/business-snapshot-v2',
        method: 'post',
        body: {
          wireVersion: 'field-producer/1',
          deviceKey: 'pc_key',
          clientSessionKey: 'page_1',
          workId: WORK,
          minCursor: null,
        },
        params: undefined,
        bearer: 'Bearer synthetic-jwt',
      },
    ]);
  });
});

const pcTabAck = () => ({ wireVersion: 'field-pc-tab/1', workId: WORK, registered: true });
describe('trusted STAFF PC tab registration', () => {
  it('posts the exact registration with the current staff JWT before accepting its ACK', async () => {
    localStorage.setItem('auth_token', 'synthetic-jwt');
    let request: unknown;
    client.defaults.adapter = async (config) => {
      request = { url: config.url, method: config.method, body: JSON.parse(config.data), bearer: config.headers.Authorization };
      return { data: JSON.stringify(pcTabAck()), status: 200, statusText: 'OK', headers: {}, config };
    };
    expect(await fieldSharedWorkApi.registerPcTab('pc_key', 'page_1', WORK, new AbortController().signal)).toEqual(pcTabAck());
    expect(request).toEqual({ url: '/shared-work/register-pc-tab', method: 'post',
      body: { wireVersion: 'field-producer/1', deviceKey: 'pc_key', clientSessionKey: 'page_1', workId: WORK },
      bearer: 'Bearer synthetic-jwt' });
  });
  it.each([
    { ...pcTabAck(), workId: SHIFT },
    { ...pcTabAck(), registered: false },
    { ...pcTabAck(), wireVersion: 'field-pc-tab/2' },
    { ...pcTabAck(), extra: true },
    { wireVersion: 'field-pc-tab/1', workId: WORK },
    null,
    `{"wireVersion":"field-pc-tab/1","workId":"${WORK}","registered":false,"registered":true}`,
  ])('rejects a noncanonical or mismatched ACK %j', async (reply) => {
    client.defaults.adapter = async (config) => ({ data: typeof reply === 'string' ? reply : JSON.stringify(reply),
      status: 200, statusText: 'OK', headers: {}, config });
    await expect(fieldSharedWorkApi.registerPcTab('pc_key', 'page_1', WORK, new AbortController().signal)).rejects.toThrow();
  });
});

describe('PC work list: both protocol profiles during the rollout', () => {
  const listBody = (version: string) => ({
    wireVersion: version, kind: 'list', result: { items: [snapshotFixture().result.kernel.result.summary], nextToken: null },
  });
  it('falls back to sw-wire/1 only when the backend rejects the new profile with 400, stays there for 60 s, then tries the new one again', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-12T10:00:00Z'));
    const seen: string[] = [];
    let backendKnowsNewProfile = false;
    client.defaults.adapter = async (config) => {
      const version = JSON.parse(config.data).wireVersion as string;
      seen.push(version);
      if (version === 'field-pc-tab-list/1' && !backendKnowsNewProfile) {
        return Promise.reject(Object.assign(new Error('400'), { response: { status: 400, data: {}, config }, config }));
      }
      return { data: JSON.stringify(listBody('sw-wire/1')), status: 200, statusText: 'OK', headers: {}, config };
    };
    const signal = new AbortController().signal;
    expect((await fieldSharedWorkApi.list('pc_key', 's', null, signal)).items).toHaveLength(1);
    expect(seen).toEqual(['field-pc-tab-list/1', 'sw-wire/1']);                  // 新→400→旧
    await fieldSharedWorkApi.list('pc_key', 's', null, signal);
    expect(seen.slice(2)).toEqual(['sw-wire/1']);                                // 60 秒のあいだは旧い形だけ（毎回 400 を叩かない）
    backendKnowsNewProfile = true;                                               // 後端が配布された
    vi.setSystemTime(new Date('2026-10-12T10:01:01Z'));
    await fieldSharedWorkApi.list('pc_key', 's', null, signal);
    expect(seen.slice(3)).toEqual(['field-pc-tab-list/1']);                      // 時間が過ぎたら新しい形へ戻る（旧い形に居続けると「PC 已見」が付く）
    await fieldSharedWorkApi.list('pc_key', 's', null, signal);
    expect(seen.slice(4)).toEqual(['field-pc-tab-list/1']);
  });
  it('does not fall back on other failures (500, network): those are real failures, not a missing profile', async () => {
    const seen: string[] = [];
    client.defaults.adapter = async (config) => {
      seen.push(JSON.parse(config.data).wireVersion);
      return Promise.reject(Object.assign(new Error('500'), { response: { status: 500, data: {}, config }, config }));
    };
    await expect(fieldSharedWorkApi.list('pc_key', 's', null, new AbortController().signal)).rejects.toThrow();
    expect(seen).toEqual(['field-pc-tab-list/1']);
  });
});

describe('office-close (裁定 128 ②・145)', () => {
  it('「この来場を終わらせる」だけ open:true を送り、「戻したまま閉じる」は open を送らない', async () => {
    const bodies: unknown[] = [];
    client.defaults.adapter = async (config) => {
      bodies.push({ url: config.url, body: JSON.parse(config.data) });
      // 返事の中身はこの試験の対象外（送った本文だけを見る）
      return { data: '{}', status: 200, statusText: 'OK', headers: {}, config };
    };
    await fieldSharedWorkApi.officeClose('pc_key', WORK).catch(() => undefined);
    await fieldSharedWorkApi.officeClose('pc_key', WORK, true).catch(() => undefined);
    expect(bodies).toEqual([
      { url: '/shared-work/office-close', body: { wireVersion: expect.any(String), deviceKey: 'pc_key', workId: WORK } },
      { url: '/shared-work/office-close', body: { wireVersion: expect.any(String), deviceKey: 'pc_key', workId: WORK, open: true } },
    ]);
  });
});
