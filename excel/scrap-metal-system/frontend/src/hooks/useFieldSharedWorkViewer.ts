import { useEffect, useRef, useState } from 'react';
import { fieldSharedWorkApi, type FieldSharedWorkApi } from '../api/fieldSharedWork';
import { useAuthStore } from '../stores/useAuthStore';
import { createEpochGuard } from '../utils/epochGuard';
import {
  acceptFieldSnapshot,
  FieldProtocolError,
  type Cursor,
  type FieldSnapshot,
  type FieldShift,
  type ShiftCursor,
  type ViewerStatus,
  type WorkSummary,
} from '../utils/fieldSharedWorkSnapshot';

type View = {
  owner: string;
  shiftId: string | null;
  workId: string | null;
  shifts: FieldShift[];
  nextShiftCursor: ShiftCursor | null;
  works: WorkSummary[];
  nextWorkToken: string | null;
  snapshot: FieldSnapshot | null;
  status: ViewerStatus;
  lastSuccessAt: number | null;
};
function blank(owner: string): View {
  return {
    owner,
    shiftId: null,
    workId: null,
    shifts: [],
    nextShiftCursor: null,
    works: [],
    nextWorkToken: null,
    snapshot: null,
    status: 'idle',
    lastSuccessAt: null,
  };
}
function statusCode(error: unknown): number | undefined {
  return (error as { response?: { status?: number } })?.response?.status;
}
function bindingKey(actor: number, shift: FieldShift) {
  return `field-viewer/1:${actor}:${shift.mode}:${shift.shiftId}`;
}
function binding(actor: number, shift: FieldShift): { deviceKey: string } | 'unknown' | null {
  try {
    const raw = sessionStorage.getItem(bindingKey(actor, shift));
    if (!raw) return null;
    const value = JSON.parse(raw);
    return typeof value.deviceKey === 'string' && value.deviceKey
      ? { deviceKey: value.deviceKey }
      : 'unknown';
  } catch {
    return 'unknown';
  }
}

/** One serial lane, abort + generation guards, and no automatic null registration. */
export function useFieldSharedWorkViewer(api: FieldSharedWorkApi = fieldSharedWorkApi) {
  const token = useAuthStore((s) => s.token),
    actor = useAuthStore((s) => s.operatorId),
    role = useAuthStore((s) => s.role);
  const owner = `${actor ?? ''}:${role ?? ''}:${token ?? ''}`;
  const [shift, setShift] = useState<{ owner: string; value: FieldShift } | null>(null);
  const [work, setWork] = useState<{ owner: string; shiftId: string; id: string } | null>(null);
  const selectedShift = shift?.owner === owner ? shift.value : null;
  const workId = work?.owner === owner && work.shiftId === selectedShift?.shiftId ? work.id : null;
  const [initialize, setInitialize] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [shiftPage, setShiftPage] = useState<{ owner: string; cursor: ShiftCursor } | null>(null);
  const shiftCursor = shiftPage?.owner === owner ? shiftPage.cursor : null;
  const [view, setView] = useState<View>(() => blank(owner));
  const [hidden, setHidden] = useState(() => document.hidden);
  const guard = useRef(createEpochGuard());
  const controller = useRef<AbortController | null>(null);
  const lane = useRef<Promise<unknown>>(Promise.resolve());
  const listRange = useRef({ owner, shiftId: null as string | null, depth: 1, requestedDepth: null as number | null });
  const watermarks = useRef<{ owner: string; values: Map<string, { cursor: Cursor; leaseAsOfMs: number }> }>({
    owner,
    values: new Map(),
  });
  const session = useRef(`viewer_${crypto.randomUUID()}`);
  const latest = useRef({ owner, shiftId: selectedShift?.shiftId ?? null, workId });
  latest.current = { owner, shiftId: selectedShift?.shiftId ?? null, workId };
  const viewRef = useRef(view);
  viewRef.current = view;
  const invalidate = () => {
    guard.current.next();
    controller.current?.abort();
  };
  useEffect(() => {
    const visibility = () => {
      guard.current.next();
      controller.current?.abort();
      setHidden(document.hidden);
    };
    document.addEventListener('visibilitychange', visibility);
    return () => document.removeEventListener('visibilitychange', visibility);
  }, []);

  useEffect(() => {
    const epoch = guard.current;
    const generation = epoch.next();
    const abort = new AbortController();
    controller.current = abort;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    let lastListAt = 0;
    const active = () => {
      const auth = useAuthStore.getState();
      return (
        epoch.isCurrent(generation) &&
        !abort.signal.aborted &&
        !document.hidden &&
        auth.operatorId === actor &&
        auth.token === token &&
        auth.role === role &&
        latest.current.owner === owner &&
        latest.current.shiftId === (selectedShift?.shiftId ?? null) &&
        latest.current.workId === workId
      );
    };
    const request = async <T>(operation: () => Promise<T>): Promise<T> => {
      const queued = lane.current
        .catch(() => {})
        .then(() => {
          if (!active()) throw new DOMException('Aborted', 'AbortError');
          return operation();
        });
      lane.current = queued.catch(() => {});
      return queued;
    };
    const update = (change: Partial<View>) => {
      if (active()) setView((v) => ({ ...v, ...change }));
    };
    const stopFor = (error: unknown) => {
      const code = statusCode(error);
      if (code === 401 || code === 403 || code === 404) {
        update({ status: 'denied', snapshot: null, works: [], nextWorkToken: null });
        return true;
      }
      if (error instanceof FieldProtocolError) {
        update({ status: 'unavailable', snapshot: null });
        return true;
      }
      return false;
    };
    if (actor === null || !token || !['ADMIN', 'OPERATOR'].includes(role ?? '') || hidden) {
      return () => {
        abort.abort();
        epoch.next();
      };
    }
    if (watermarks.current.owner !== owner) {
      watermarks.current = { owner, values: new Map() };
    }
    if (listRange.current.owner !== owner || listRange.current.shiftId !== (selectedShift?.shiftId ?? null)) {
      listRange.current = { owner, shiftId: selectedShift?.shiftId ?? null, depth: 1, requestedDepth: null };
    }
    setView((v) => {
      const prior = v.owner === owner ? v : blank(owner);
      const sameShift = prior.shiftId === selectedShift?.shiftId;
      return {
        ...prior,
        shiftId: selectedShift?.shiftId ?? null,
        workId,
        works: sameShift ? prior.works : [],
        nextWorkToken: sameShift ? prior.nextWorkToken : null,
        snapshot: sameShift && prior.workId === workId ? prior.snapshot : null,
        status: 'loading',
        lastSuccessAt: sameShift && prior.workId === workId ? prior.lastSuccessAt : null,
      };
    });
    const run = async () => {
      if (!selectedShift) {
        try {
          const page = await request(() => api.shifts(shiftCursor, abort.signal));
          if (!active()) return;
          const prior = shiftCursor ? viewRef.current.shifts : [];
          const shifts = [...new Map([...prior, ...page.items].map((s) => [s.shiftId, s])).values()];
          update({ shifts, nextShiftCursor: page.nextCursor, status: 'idle' });
        } catch (error) {
          if (!active()) return;
          // 一覧（GET /field-shifts）の 404 は「権限なし」ではなく、後端の外場機能（app.field.enabled）が
          // 閉じていて controller 自体が無い状態。ここ（まだ何も選んでいない発見の段）でだけ区別する
          if (statusCode(error) === 404) {
            update({ status: 'disabled', shifts: [], nextShiftCursor: null, snapshot: null, works: [], nextWorkToken: null });
            return;
          }
          if (!stopFor(error)) update({ status: 'unavailable' });
        }
        return;
      }
      const stored = binding(actor, selectedShift);
      if (stored === 'unknown') {
        update({ status: 'contextUnknown' });
        return;
      }
      if (!stored && initialize !== bindingKey(actor, selectedShift)) {
        update({ status: 'contextRequired' });
        return;
      }
      if (!stored) {
        // Mark before sending: timeout/reload/StrictMode cannot create another binding implicitly.
        try {
          sessionStorage.setItem(bindingKey(actor, selectedShift), JSON.stringify({ unknown: true }));
        } catch {
          update({ status: 'contextUnknown' });
          return;
        }
      }
      let deviceKey: string;
      try {
        const context = await request(() =>
          api.context(String(actor), selectedShift, stored?.deviceKey ?? null, abort.signal)
        );
        deviceKey = context.deviceKey;
        // A successfully returned key can be retained in its exact original actor/shift scope even
        // if selection changed while the response was in flight. Never expose its data there.
        sessionStorage.setItem(bindingKey(actor, selectedShift), JSON.stringify({ deviceKey }));
        if (!active()) return;
      } catch (error) {
        if (active()) {
          if (!stored) update({ status: 'contextUnknown', snapshot: null, works: [] });
          else if (!stopFor(error)) update({ status: 'unavailable', snapshot: null });
        }
        return;
      }
      let cut: FieldSnapshot | null =
        viewRef.current.owner === owner &&
        viewRef.current.shiftId === selectedShift.shiftId &&
        viewRef.current.workId === workId
          ? viewRef.current.snapshot
          : null;
      // Every refresh traverses a new legal cursor chain. Publish only a complete loaded range,
      // so deleted rows disappear without dropping the user's expanded pages or showing half a cut.
      const readRange = async (depth: number) => {
        for (let retry = 0; ; retry++) {
          let after: string | null = null;
          const items = new Map<string, WorkSummary>();
          try {
            for (let pageIndex = 0; pageIndex < depth; pageIndex++) {
              const page = await request(() => api.list(deviceKey, session.current, after, abort.signal));
              if (!active()) throw new DOMException('Aborted', 'AbortError');
              for (const item of page.items) items.set(item.workId, item);
              after = page.nextToken;
              if (after === null) break;
            }
            return { items: [...items.values()], nextToken: after };
          } catch (error) {
            // A continuation may expire mid-range. Restart from null once, never mix its old
            // head with the restarted chain, and retain no partial result if restart also fails.
            if (retry !== 0 || after === null || statusCode(error) !== 400 || !active()) throw error;
          }
        }
      };
      let initial = true;
      let listedWorks = viewRef.current.works;
      const poll = async () => {
        if (!active()) return;
        try {
          if (initial || Date.now() - lastListAt >= 10000) {
            const range = listRange.current;
            const depth = range.requestedDepth ?? range.depth;
            const page = await readRange(depth);
            if (!active()) return;
            range.depth = depth;
            range.requestedDepth = null;
            listedWorks = page.items;
            update({
              works: listedWorks,
              nextWorkToken: page.nextToken,
              ...(workId ? {} : { lastSuccessAt: Date.now() }),
            });
            lastListAt = Date.now();
          }
          initial = false;
          if (workId) {
            const hint = listedWorks.find((w) => w.workId === workId);
            const watermarkKey = `${selectedShift.shiftId}:${workId}`;
            const remembered = watermarks.current.values.get(watermarkKey);
            const prior = remembered?.cursor ?? cut?.atCursor;
            const min =
              prior || hint
                ? {
                    epoch: Math.max(prior?.epoch ?? 0, hint?.epoch ?? 0),
                    seq: Math.max(prior?.seq ?? 0, hint?.seq ?? 0),
                  }
                : null;
            const next = await request(() =>
              api.snapshot(deviceKey, session.current, workId, min, abort.signal)
            );
            if (!active()) return;
            if (!acceptFieldSnapshot(cut, next, workId)) throw new FieldProtocolError();
            if (min && (next.atCursor.epoch < min.epoch || next.atCursor.seq < min.seq))
              throw new FieldProtocolError();
            if (
              remembered &&
              (next.atCursor.epoch < remembered.cursor.epoch ||
                next.atCursor.seq < remembered.cursor.seq ||
                next.kernel.result.leaseAsOfMs < remembered.leaseAsOfMs)
            )
              throw new FieldProtocolError();
            watermarks.current.values.set(watermarkKey, {
              cursor: next.atCursor,
              leaseAsOfMs: next.kernel.result.leaseAsOfMs,
            });
            cut = next;
            update({ snapshot: next, status: 'fresh', lastSuccessAt: Date.now() });
          } else update({ status: 'fresh' });
          failures = 0;
        } catch (error) {
          if (!active() || stopFor(error)) return;
          failures++;
          const prior = viewRef.current;
          const hasOldList = prior.owner === owner && prior.shiftId === selectedShift.shiftId && prior.works.length > 0;
          update({ status: cut || hasOldList ? 'stale' : 'unavailable' });
          if (failures >= 5) return;
        }
        if (active())
          timer = setTimeout(
            () => {
              void poll();
            },
            Math.min(1000 * 2 ** failures, 16000)
          );
      };
      await poll();
    };
    void run();
    return () => {
      if (timer) clearTimeout(timer);
      abort.abort();
      epoch.next();
    };
  }, [
    api,
    actor,
    token,
    role,
    owner,
    selectedShift,
    workId,
    initialize,
    revision,
    hidden,
    shiftCursor,
  ]);

  const actorView = view.owner === owner ? view : blank(owner);
  const sameShift = actorView.shiftId === (selectedShift?.shiftId ?? null);
  const visible = sameShift
    ? actorView
    : {
        ...actorView,
        works: [],
        nextWorkToken: null,
        snapshot: null,
        lastSuccessAt: null,
        status: 'loading' as const,
      };
  return {
    ...visible,
    snapshot: visible.workId === workId ? visible.snapshot : null,
    selectedShift,
    selectedWorkId: workId,
    paused: hidden,
    selectShift: (id: string) => {
      if (id === latest.current.shiftId) return;
      const next = actorView.shifts.find((s) => s.shiftId === id);
      if (!next || next.shiftState !== 'OPEN') return;
      invalidate();
      latest.current.shiftId = id;
      latest.current.workId = null;
      setInitialize(null);
      setWork(null);
      listRange.current = { owner, shiftId: id, depth: 1, requestedDepth: null };
      setShift({ owner, value: next });
      setRevision((n) => n + 1);
    },
    selectWork: (id: string) => {
      if (id === latest.current.workId) return;
      if (!selectedShift || !visible.works.some((w) => w.workId === id)) return;
      invalidate();
      latest.current.workId = id;
      setWork({ owner, shiftId: selectedShift.shiftId, id });
      setRevision((n) => n + 1);
    },
    connect: () => {
      if (actor === null || !selectedShift || binding(actor, selectedShift) !== null) return;
      setInitialize(bindingKey(actor, selectedShift));
    },
    refresh: () => {
      invalidate();
      setRevision((n) => n + 1);
    },
    refreshShifts: () => {
      invalidate();
      latest.current.shiftId = null;
      latest.current.workId = null;
      setShift(null);
      setWork(null);
      setInitialize(null);
      setShiftPage(null);
      listRange.current = { owner, shiftId: null, depth: 1, requestedDepth: null };
      setRevision((n) => n + 1);
    },
    moreShifts: () => {
      if (!selectedShift && visible.nextShiftCursor) {
        if (
          shiftCursor?.beforeOpenedAt === visible.nextShiftCursor.beforeOpenedAt &&
          shiftCursor?.beforeShiftId === visible.nextShiftCursor.beforeShiftId
        ) return;
        invalidate();
        setShiftPage({ owner, cursor: visible.nextShiftCursor });
      }
    },
    moreWorks: () => {
      if (selectedShift && visible.nextWorkToken && latest.current.shiftId === selectedShift.shiftId) {
        const range = listRange.current;
        if (range.owner !== owner || range.shiftId !== selectedShift.shiftId || range.requestedDepth !== null) return;
        range.requestedDepth = range.depth + 1;
        invalidate();
        setRevision((n) => n + 1);
      }
    },
  };
}
