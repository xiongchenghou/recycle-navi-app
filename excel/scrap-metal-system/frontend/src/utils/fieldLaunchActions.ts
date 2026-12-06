import { fieldSharedWorkApi } from '../api/fieldSharedWork';
import { beforeFieldReturn } from '../hooks/useFieldWriteBack';
import { useAuthStore } from '../stores/useAuthStore';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { fieldDeviceKeyFor } from './fieldForceEnd';
import { fieldLaunchErrorCode, fieldWorkPatchOf, markFieldWorkPrinted, needsFieldPrintMark } from './fieldLaunch';

/**
 * 内場の外場タブの 3 操作（「↩ 外場へ戻す」「戻すを取り消す」・初回印刷を外場へ）。
 * 鍵はこの PC が外場の班次へ登録した deviceKey（useFieldOrderTabs が sessionStorage に持つ）。無ければ何もしない。
 */
type LaunchApi = Pick<typeof fieldSharedWorkApi, 'returnToField' | 'cancelReturn' | 'markPrinted'>;

function deviceFor(tabId: string): { device: string; workId: string } | null {
  const tab = useSlipTabStore.getState().tabs.find((t) => t.id === tabId);
  const f = tab?.fieldWork;
  if (!f) return null;
  const device = fieldDeviceKeyFor(useAuthStore.getState().operatorId, f.shiftId);
  return device ? { device, workId: f.workId } : null;
}

export type FieldReturnOutcome = 'ok' | 'notSubmitted' | 'final' | 'noDevice' | 'failed' | 'editing';

function outcomeOf(error: unknown): FieldReturnOutcome {
  const code = fieldLaunchErrorCode(error);
  if (code === 'NOT_SUBMITTED') return 'notSubmitted';
  if (code === 'WORK_NOT_EDITABLE' || code === 'ALREADY_FINAL') return 'final';
  if (code === 'FIELD_EDITING') return 'editing';
  return 'failed';
}

export async function returnTabToField(tabId: string, api: LaunchApi = fieldSharedWorkApi): Promise<FieldReturnOutcome> {
  const d = deviceFor(tabId);
  if (!d) return 'noDevice';
  // 戻す直前の入力を外場へ送り切ってから戻す。戻すの答えまでは書き戻しを止める（戻した後に PC の値で外場の量り直しを上書きしない・#917 査読）
  const resume = await beforeFieldReturn(tabId);
  try {
    const extra = await api.returnToField(d.device, d.workId);
    const pcOrigin = useSlipTabStore.getState().tabs.find((t) => t.id === tabId)?.fieldWork?.origin === 'PC';
    // PC から回した来場は外場が変えた欄を印刷まで黄色で残す（裁定 131③）—— もう一度回しても前の周の印を捨てない（裁定 147）
    useSlipTabStore.getState().patchFieldWork(tabId, pcOrigin
      ? { ...fieldWorkPatchOf(extra), cancelReturnFailed: null }
      : { ...fieldWorkPatchOf(extra), changesSinceReturn: 0, returnMarks: undefined, cancelReturnFailed: null });
    return 'ok';
  } catch (error) {
    return outcomeOf(error);
  } finally {
    resume();
  }
}

/**
 * 「戻すを取り消す」。届かなかったら（理由を問わず・鍵が無いのも）札に残す —— 帯が赤くなり「署名なしで強制印刷」が出る
 * （D 草稿 v2 b・大王 10-19）。外場がもう終わっていた（final）なら帯の字が「外場が終了しています」になる
 */
export async function cancelTabReturn(tabId: string, api: LaunchApi = fieldSharedWorkApi, now: () => number = Date.now): Promise<FieldReturnOutcome> {
  const failed = (o: FieldReturnOutcome) => {
    useSlipTabStore.getState().patchFieldWork(tabId, { cancelReturnFailed: { at: now(), ended: o === 'final' } });
    return o;
  };
  const d = deviceFor(tabId);
  if (!d) return failed('noDevice');
  try {
    const extra = await api.cancelReturn(d.device, d.workId);
    // 取り消したら黄色の「外場が変更」も消す（草稿 v1: 戻すを取り消す・印刷で消える）
    useSlipTabStore.getState().patchFieldWork(tabId, { ...fieldWorkPatchOf(extra), returnMarks: undefined, cancelReturnFailed: null });
    return 'ok';
  } catch (error) {
    const o = outcomeOf(error);
    // 外場が戻した単を直し始めていた（大王 10-22「补录后不能取消」）: 届かなかったのではない —— 赤にせず、帯に理由と強制印刷を出す
    if (o === 'editing') {
      useSlipTabStore.getState().patchFieldWork(tabId, { returnFieldTouched: true });
      return o;
    }
    return failed(o);
  }
}

/** 初回印刷の直後に 1 回（落ちたら useFieldOrderTabs が取り直す）。印刷の流れは待たせない */
export async function notifyFieldPrinted(tabId: string, api: LaunchApi = fieldSharedWorkApi): Promise<void> {
  const tab = useSlipTabStore.getState().tabs.find((t) => t.id === tabId);
  if (!tab || !needsFieldPrintMark(tab)) return;
  const d = deviceFor(tabId);
  if (!d) return;
  const outcome = await markFieldWorkPrinted(api, d.device, d.workId, tab.savedSlipId!);
  if (outcome.kind === 'marked') useSlipTabStore.getState().patchFieldWork(tabId, { printedAt: outcome.printedAt, returnedAt: null, returnMarks: undefined });
  else if (outcome.kind === 'final') useSlipTabStore.getState().patchFieldWork(tabId, { printMarkGiveUp: true });
}
