import type { CounterSession } from '../api/counter';
/** 受取の応答を失ったときは状態を読み直す。同一受付の poll/印刷を一本にまとめる。 */
export function createCounterCollectionFlight(read: (id: string) => Promise<CounterSession>, collect: (id: string) => Promise<CounterSession>) {
  const flights = new Map<string, Promise<CounterSession>>();
  return (id: string): Promise<CounterSession> => {
    const pending = flights.get(id);
    if (pending) return pending;
    const flight = (async () => {
      const current = await read(id);
      if (current.collectedAt) return current;
      try { return await collect(id); }
      catch (error) {
        const recovered = await read(id).catch(() => null);
        if (recovered?.collectedAt) return recovered;
        throw error;
      }
    })();
    flights.set(id, flight);
    void flight.then(() => flights.delete(id), () => flights.delete(id));
    return flight;
  };
}
