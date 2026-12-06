/**
 * /field —— 外場モードの見本（偽データ・保存されない）。開発サーバー／VITE_FIELD_DEMO=1 の版だけ（fieldRouteGate.ts）。本番の版の /field は FieldLiveRoute。
 * ?s= で場面:
 *   開単画面   input / new / plate / sent / back / lock / off / hist / live / menu / leave
 *   接続コード pair / pair-busy / pair-bad / pair-lock / pair-wait（秒数なし）/ pair-ended / pair-off / pair-unk
 * ?sheet=product で品目の層、?lang= で言語、?size=1 で実寸を隅に出す（DT3 で量るため）。
 * 接続コードの見本は 123456 でつながる（偽物の約束は fakeFieldPairing.ts）。
 * ?port=real だけは偽物を使わず、この版の API（VITE_API_URL || '/api'）の /field-agent へ本当につなぐ（実機の通し用）。
 *   場面（?s=）は効かない。入口が開くのは開発サーバーか VITE_FIELD_DEMO=1 の版だけなのは同じ（fieldRouteGate.ts）。
 */
import { useMemo } from 'react';
import { createFakeFieldPairing } from './fakeFieldPairing';
import { createFakeFieldPort, type FakeScenario } from './fakeFieldPort';
import { FIELD_COPY, FIELD_LANGS, type FieldLang } from './fieldCopy';
import type { PairingNotice, PairingView } from './fieldPairing';
import FieldDevice from './FieldDevice';
import { realFieldRuntime } from './realFieldRuntime';

const PAGE_SCENARIOS: readonly FakeScenario[] = ['new', 'input', 'plate', 'sent', 'back', 'lock', 'off', 'hist', 'live'];
const PAIR_SCENARIOS = ['pair', 'pair-busy', 'pair-bad', 'pair-lock', 'pair-wait', 'pair-ended', 'pair-off', 'pair-unk'] as const;
type PairScenario = (typeof PAIR_SCENARIOS)[number];

function pairStart(s: PairScenario, now: number): { view?: PairingView; code?: string; notice?: PairingNotice } {
  switch (s) {
    case 'pair': return { code: '482' };
    case 'pair-busy': return { view: { kind: 'busy' }, code: '482617' };
    case 'pair-bad': return { view: { kind: 'input', notice: 'bad' } };
    case 'pair-lock': return { view: { kind: 'locked', retryAtMs: now + 292_000 } };
    case 'pair-wait': return { view: { kind: 'locked', retryAtMs: null } };
    case 'pair-ended': return { notice: 'ended' };
    case 'pair-off': return { code: '482617' };
    case 'pair-unk': return { view: { kind: 'unknown' }, code: '482617' };
  }
}

export default function FieldDemoRoute() {
  const q = new URLSearchParams(window.location.search);
  const raw = q.get('s') ?? 'input';
  const pairS = (PAIR_SCENARIOS as readonly string[]).includes(raw) ? (raw as PairScenario) : null;
  const menu = raw === 'menu' || raw === 'leave' ? raw : undefined;
  const s: FakeScenario = PAGE_SCENARIOS.includes(raw as FakeScenario) ? (raw as FakeScenario) : 'input';
  const rawLang = q.get('lang') as FieldLang | null;
  const lang = rawLang && FIELD_LANGS.includes(rawLang) ? rawLang : undefined;
  const printedDemo = q.get('printed') === '1';
  const port = useMemo(() => {
    const p = createFakeFieldPort(s);
    // 見本だけ: ?printed=1 で 3 秒後に内場が「56」を伝票 No.101500 に印刷した知らせを送る（「№N 印刷済み」の小札を見るため）
    if (printedDemo) {
      const sub = p.subscribe.bind(p);
      p.subscribe = (l, o) => {
        const id = window.setTimeout(() => l({ kind: 'printed', workId: 'w56', vehicleNo: '56', slipNo: 101500 }), 3000);
        const off = sub(l, o);
        return () => { window.clearTimeout(id); off(); };
      };
    }
    return p;
  }, [s, printedDemo]);
  const pairing = useMemo(() => createFakeFieldPairing({ online: pairS !== 'pair-off' }), [pairS]);
  const start = useMemo(() => (pairS ? pairStart(pairS, Date.now()) : {}), [pairS]);
  if (q.get('port') === 'real') {
    const rt = realFieldRuntime();
    return <FieldDevice pairing={rt.pairing} port={rt.port} initialLang={lang} />;
  }
  const sheet = s === 'new' ? 'numpad' : s === 'plate' ? 'plate' : s === 'hist' ? 'history' : q.get('sheet') === 'product' ? 'product' : undefined;
  return (
    <FieldDevice
      pairing={pairing} port={port} initiallyJoined={!pairS} initialLang={lang}
      initialView={start.view} initialCode={start.code} initialNotice={start.notice}
      demoLabel={FIELD_COPY[lang ?? 'ja'].demo}
      page={{
        demo: true, initialLang: lang, initialSheet: sheet, showSize: q.get('size') === '1',
        initialToast: s === 'lock' ? '1234' : undefined, initialMenu: menu,
      }}
    />
  );
}
