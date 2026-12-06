/**
 * 開単軌跡（PC）の型。後端 {@code PcTraceService.EventIn} の JSON 名と 1 字も違えない。
 * 種別の一覧は後端 {@code PcTraceService.TYPES}・値の出どころは {@code VALUE_SOURCES} と同じ。
 */
export type PcTraceEventType =
  | 'TRACE_START' | 'TRACE_END' | 'TAB_SWITCH' | 'DIALOG_OPEN' | 'DIALOG_CLOSE'
  | 'PAGE_HIDE' | 'PAGE_SHOW' | 'FIELD' | 'CLICK' | 'KEY' | 'LAYOUT' | 'SCROLL'
  | 'VALIDATION_BLOCK' | 'API' | 'ERROR' | 'MILESTONE' | 'IDLE';

export type PcTraceValueSource = 'TYPED' | 'OCR' | 'PICKED' | 'PASTED' | 'AUTO';

export interface PcTraceEventOut {
  eventUid: string;
  traceId: string;
  pcTabKey?: string;
  slipId?: number;
  counterSessionId?: string;
  isTest?: boolean;
  type: PcTraceEventType;
  target?: string;
  field?: string;
  valueSource?: PcTraceValueSource;
  valueBefore?: string;
  valueAfter?: string;
  meta?: Record<string, unknown>;
  dwellMs?: number;
  clientTs: number;
}

export interface PcTraceBatch {
  appVersion: string;
  browserId: string;
  events: PcTraceEventOut[];
}
