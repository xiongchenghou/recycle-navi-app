import { describe, expect, it, vi } from 'vitest';
import client from './client';
import { yardArrivalApi } from './yardArrivals';

describe('yardArrivalApi.scaleNow', () => {
  it('初めは trip を付けず、聞き直しは trip を付ける', async () => {
    const get = vi.spyOn(client, 'get').mockResolvedValue({ data: { state: 'NONE' } });
    await yardArrivalApi.scaleNow(null);
    await yardArrivalApi.scaleNow(7);
    expect(get.mock.calls).toEqual([
      ['/yard/arrivals/scale-now', { params: undefined }],
      ['/yard/arrivals/scale-now', { params: { trip: 7 } }],
    ]);
    get.mockRestore();
  });
});
