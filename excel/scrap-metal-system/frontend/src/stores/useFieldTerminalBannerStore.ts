import { create } from 'zustand';
import { keepIfSame } from '../utils/sameContent';
import { getFieldTerminalStatus, type FieldTerminalStatus } from '../api/counterTerminals';
import { fieldAwaitingTerminal } from '../utils/counterTerminals';
import { useFieldFeatureStore } from './useFieldFeatureStore';

/**
 * 開単頁の外場の帯の状況（D 窓 草稿 v1 ①〜④・大王 2026-10-20）。
 * 訊くのは受付の輪詢（{@code useCounterDeviceStore} の tick）の最後で、営業中・外場の開関が開いているときだけ。
 * 判断は {@code fieldBannerState}（utils）が持つ。
 */
interface FieldTerminalBannerState {
  fieldStatus: FieldTerminalStatus | null;
  /** 外場端末を待っていた後につながった端末の名前（緑の帯を 5 秒） */
  justConnected: string | null;
  /**
   * 外場端末が 1 台でもつながっているか（「外場へ回す」の可否・大王 10-30）。null＝分からない。
   * 帯の {@code fieldStatus} と違い OCR の班（営業中・テスト中）に左右されない —— 外場の班は OCR と別に開く
   */
  fieldTerminalConnected: boolean | null;
}

export const useFieldTerminalBannerStore = create<FieldTerminalBannerState>(() => ({
  fieldStatus: null,
  justConnected: null,
  fieldTerminalConnected: null,
}));

/** 緑の帯「外場 DT3 がつながりました」を出しておく時間（草稿 ④「この帯は 5 秒で消えます」） */
export const FIELD_JUST_CONNECTED_MS = 5_000;
let justConnectedTimer: number | null = null;

/**
 * 外場の状況を訊き直す。営業中でない・テスト中・外場の開関が閉じている（または未実測）・読めないときは null（帯を出さない）。
 * 待っていた（つながっている外場端末 0 台）後につながったら緑の帯を 5 秒。
 */
export async function refreshFieldTerminalStatus(liveOpen: boolean | null, testOpen: boolean): Promise<void> {
  const before = useFieldTerminalBannerStore.getState().fieldStatus;
  const wasAwaiting = fieldAwaitingTerminal({ liveOpen, testOpen, fieldStatus: before });
  let fetched: FieldTerminalStatus | null = null;
  // 外場の開関が開いていれば OCR の班に関わらず訊く（「外場へ回す」の可否に使う）。帯は従来どおり営業中・テスト外だけ
  if (useFieldFeatureStore.getState().status === 'on') {
    try {
      fetched = await getFieldTerminalStatus();
    } catch {
      fetched = null;
    }
  }
  useFieldTerminalBannerStore.setState({ fieldTerminalConnected: fetched ? fetched.connected.length > 0 : null });
  const fieldStatus = liveOpen === true && !testOpen ? fetched : null;
  setFieldTerminalStatus(fieldStatus, wasAwaiting, liveOpen, testOpen);
}

/** 「今日は外場を使わない」の答えなど、手元で得た状況を入れる */
export function applyFieldTerminalStatus(fieldStatus: FieldTerminalStatus, liveOpen: boolean | null, testOpen: boolean): void {
  const wasAwaiting = fieldAwaitingTerminal({ liveOpen, testOpen, fieldStatus: useFieldTerminalBannerStore.getState().fieldStatus });
  useFieldTerminalBannerStore.setState({ fieldTerminalConnected: fieldStatus.connected.length > 0 });
  setFieldTerminalStatus(fieldStatus, wasAwaiting, liveOpen, testOpen);
}

function setFieldTerminalStatus(fieldStatus: FieldTerminalStatus | null, wasAwaiting: boolean,
                                liveOpen: boolean | null, testOpen: boolean): void {
  // 巡回で中身が同じなら前のオブジェクトのまま（購読している画面を静置で描き直さない）
  const prev = useFieldTerminalBannerStore.getState().fieldStatus;
  fieldStatus = keepIfSame(prev, fieldStatus);
  if (fieldStatus !== prev) useFieldTerminalBannerStore.setState({ fieldStatus });
  if (fieldAwaitingTerminal({ liveOpen, testOpen, fieldStatus })) {
    clearJustConnected();
    return;
  }
  const first = fieldStatus?.connected[0];
  if (wasAwaiting && first) {
    clearJustConnected();
    useFieldTerminalBannerStore.setState({ justConnected: first.name });
    justConnectedTimer = window.setTimeout(() => {
      justConnectedTimer = null;
      useFieldTerminalBannerStore.setState({ justConnected: null });
    }, FIELD_JUST_CONNECTED_MS);
  }
}

function clearJustConnected(): void {
  if (justConnectedTimer != null) window.clearTimeout(justConnectedTimer);
  justConnectedTimer = null;
  if (useFieldTerminalBannerStore.getState().justConnected != null) useFieldTerminalBannerStore.setState({ justConnected: null });
}

/** テスト用 */
export function __resetFieldTerminalBannerForTest(): void {
  if (justConnectedTimer != null) window.clearTimeout(justConnectedTimer);
  justConnectedTimer = null;
  useFieldTerminalBannerStore.setState({ fieldStatus: null, justConnected: null, fieldTerminalConnected: null });
}
