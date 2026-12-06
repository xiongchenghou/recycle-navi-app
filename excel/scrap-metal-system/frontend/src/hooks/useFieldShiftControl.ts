import { useCallback, useEffect, useRef, useState } from 'react';
import { fieldShiftApi, FieldShiftHttpError, type FieldShiftApi } from '../api/fieldShifts';
import type { FieldMode, FieldShift } from '../utils/fieldSharedWorkSnapshot';

export type ShiftErrorKind = 'forbidden' | 'unavailable' | 'notFound' | 'generic' | 'disabled' | 'refreshFailed';
export type ShiftBusy = null | 'list' | { open: FieldMode } | { close: string };

/**
 * `closing`＝閉じる操作の失敗。閉じるの 404 は「既に閉じている／他人のテスト」だが、一覧と開くの 404 は
 * 後端の外場機能（app.field.enabled）が閉じていて controller 自体が無い状態（→ disabled）。
 */
export function shiftErrorKind(error: unknown, closing = false): ShiftErrorKind {
  const status = error instanceof FieldShiftHttpError ? error.status : 0;
  if (status === 401 || status === 403) return 'forbidden';
  if (status === 404) return closing ? 'notFound' : 'disabled';
  if (status === 503) return 'unavailable';
  return 'generic';
}

/**
 * 外場シフトの開閉（PC）。状態の正本は後端で、ここは「いま開いているシフト」と
 * 「直前に見せたコード」だけを持つ。
 *
 * <p>⚠️ コードは一覧に載らない。開く POST が冪等なので、見直す＝もう一度開く。
 * ⚠️ 古い応答（遅れて届いた一覧・別シフトの結果）は世代番号で捨てる。</p>
 */
export function useFieldShiftControl(api: FieldShiftApi = fieldShiftApi, onChanged?: () => void) {
  const [shifts, setShifts] = useState<FieldShift[] | null>(null);
  const [code, setCode] = useState<{ shiftId: string; mode: FieldMode; code: string | null } | null>(null);
  const [busy, setBusy] = useState<ShiftBusy>('list');
  const [error, setError] = useState<ShiftErrorKind | null>(null);
  const [confirmingClose, setConfirmingClose] = useState<string | null>(null);
  const generation = useRef(0);
  const alive = useRef(true);
  const busyRef = useRef<ShiftBusy>('list');
  const onChangedRef = useRef(onChanged);
  onChangedRef.current = onChanged;

  const setBusyBoth = (next: ShiftBusy) => {
    busyRef.current = next;
    setBusy(next);
  };

  /**
   * @param afterAction 開く・閉じるが成功した直後の読み直し。ここが失敗しても「コードを発行できません」とは言わない
   *   （発行は成功している）。種類を refreshFailed にして、画面は「発行はできた・一覧だけ読めない」と言う（A 審 P2）。
   *   ただし機能が閉じた（404）・権限（401/403）は従来の種類のまま
   */
  const refresh = useCallback(async (keepError = false, afterAction = false) => {
    const gen = ++generation.current;
    const controller = new AbortController();
    setBusyBoth('list');
    try {
      const items = await api.list(controller.signal);
      if (gen !== generation.current) return;
      setShifts(items);
      if (!keepError) setError(null);
    } catch (e) {
      if (gen !== generation.current) return;
      const kind = shiftErrorKind(e);
      setError(afterAction && (kind === 'unavailable' || kind === 'generic') ? 'refreshFailed' : kind);
    } finally {
      if (gen === generation.current) setBusyBoth(null);
    }
  }, [api]);

  useEffect(() => {
    alive.current = true;
    void refresh();
    return () => {
      alive.current = false;
      generation.current += 1; // 画面を離れたら以後の応答は捨てる
    };
  }, [refresh]);

  const open = useCallback(async (mode: FieldMode) => {
    if (busyRef.current) return; // 二重押し・処理中の別操作を弾く
    setBusyBoth({ open: mode });
    setError(null);
    setConfirmingClose(null);
    const gen = generation.current;
    try {
      const opened = await api.open(mode);
      if (gen !== generation.current) return;
      setCode(opened);
      setBusyBoth(null);
      await refresh(false, true);
      if (!alive.current) return; // 読み直しの間に離れたら、外へ通知しない
      onChangedRef.current?.();
    } catch (e) {
      if (gen !== generation.current) return;
      setError(shiftErrorKind(e));
      setBusyBoth(null);
    }
  }, [api, refresh]);

  const askClose = useCallback((shiftId: string | null) => setConfirmingClose(shiftId), []);

  const close = useCallback(async (shiftId: string) => {
    if (busyRef.current) return;
    setBusyBoth({ close: shiftId });
    setError(null);
    const gen = generation.current;
    try {
      await api.close(shiftId);
      if (gen !== generation.current) return;
      setConfirmingClose(null);
      setCode((c) => (c?.shiftId === shiftId ? null : c));
      setBusyBoth(null);
      await refresh(false, true);
      if (!alive.current) return; // 読み直しの間に離れたら、外へ通知しない
      onChangedRef.current?.();
    } catch (e) {
      if (gen !== generation.current) return;
      setConfirmingClose(null);
      setError(shiftErrorKind(e, true));
      setBusyBoth(null);
      // 404（既に閉じている・他人のテスト）でも状態を実測し直す（案内は残す）
      void refresh(true);
    }
  }, [api, refresh]);

  const hideCode = useCallback(() => setCode(null), []);

  return { shifts, code, busy, error, confirmingClose, refresh, open, askClose, close, hideCode };
}
