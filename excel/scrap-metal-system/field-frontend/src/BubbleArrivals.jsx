import { createContext, useEffect, useRef, useState } from 'react';
import { arrivalIds } from './bubbleArrivals.mjs';

export const BubbleArrivalContext = createContext(null);
export function BubbleArrivals({ visits, children }) {
  const previous = useRef(visits);
  const sequence = useRef(0);
  const consumed = useRef(new Set());
  const [events, setEvents] = useState({});
  useEffect(() => {
    const ids = arrivalIds(previous.current, visits);
    previous.current = visits;
    if (ids.length) setEvents(old => ({...old, ...Object.fromEntries(ids.map(id =>
      [id, {key: ++sequence.current, expires: Date.now() + 1200}]))}));
  }, [visits]);
  return <BubbleArrivalContext.Provider value={{events, consumed: consumed.current}}>{children}</BubbleArrivalContext.Provider>;
}
