import { useCounterDeviceStore } from '../../stores/useCounterDeviceStore';
import { useFieldTerminalBannerStore } from '../../stores/useFieldTerminalBannerStore';
import { useFieldFeatureStore } from '../../stores/useFieldFeatureStore';
import { useFieldOrderLinkStore } from '../../stores/useFieldOrderLinkStore';
import { fieldBannerState, ocrSlotState, orderStatusAlert, type OrderStatusAlert } from '../../utils/counterTerminals';

/**
 * ☰ の角の点（大王 2026-11-07 問答卡）。OCR・外場の格（{@code CounterOpenBanner}・{@code FieldTerminalBanner}）と
 * 同じ店の状態を読み、同じ判定（{@code ocrSlotState}・{@code fieldBannerState}）から点の色を決める。判断は utils が持つ。
 */
export function useOrderStatusAlert(): OrderStatusAlert {
  const liveOpen = useCounterDeviceStore((s) => s.liveOpen);
  const testOpen = useCounterDeviceStore((s) => s.testOpen);
  const terminalStatus = useCounterDeviceStore((s) => s.terminalStatus);
  const justConnected = useCounterDeviceStore((s) => s.justConnected);
  const fieldStatus = useFieldTerminalBannerStore((s) => s.fieldStatus);
  const featureStatus = useFieldFeatureStore((s) => s.status);
  const fieldLinkError = useFieldOrderLinkStore((s) => s.status === 'error');
  return orderStatusAlert({
    ocr: ocrSlotState({ liveOpen, testOpen, terminalStatus, justConnected }),
    field: fieldBannerState({ liveOpen, testOpen, fieldStatus }),
    fieldShown: featureStatus === 'on' && fieldStatus?.enabled !== false,
    fieldLinkError,
  });
}
