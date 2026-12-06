/**
 * 外場の端末 1 台：接続コード画面 ⇄ 開単画面。
 * つながったら開単画面へ、「この端末を外す」か班次が閉じたら接続コード画面へ戻す（⑤ は青い帯つき）。
 */
import { useState } from 'react';
import type { FieldLang } from './fieldCopy';
import type { PairingNotice, PairingView } from './fieldPairing';
import type { FieldPairingPort } from './fieldPairingPort';
import type { FieldPort } from './fieldPort';
import FieldPage, { type FieldPageProps } from './FieldPage';
import FieldPairingPage from './FieldPairingPage';

export type FieldDeviceProps = {
  pairing: FieldPairingPort;
  /** つながった後の開単ポート（鍵は pairing 側が持つ） */
  port: FieldPort;
  initiallyJoined?: boolean;
  initialLang?: FieldLang;
  /** 見本・截图用 */
  initialView?: PairingView;
  initialCode?: string;
  initialNotice?: PairingNotice;
  demoLabel?: string;
  page?: Omit<FieldPageProps, 'port' | 'onLeave' | 'onEnded'>;
};

export default function FieldDevice({ pairing, port, initiallyJoined, initialLang, initialView, initialCode, initialNotice, demoLabel, page }: FieldDeviceProps) {
  const [joined, setJoined] = useState(!!initiallyJoined);
  const [notice, setNotice] = useState<PairingNotice>(initialNotice ?? null);
  // 戻るたびに作り直す（前の数字・帯を残さない）
  const [round, setRound] = useState(0);
  // 自分で「外す」を押したときは、鍵のある固定端末でも自動では入り直さない（班が終わった・外されたときは入り直す）
  const [left, setLeft] = useState(false);
  const back = (n: PairingNotice, byLeave = false) => { setNotice(n); setLeft(byLeave); setRound((r) => r + 1); setJoined(false); };

  if (joined) {
    return (
      <FieldPage
        {...page}
        port={port}
        onLeave={async () => { await pairing.leave(); back(null, true); }}
        onEnded={() => back('ended')}
      />
    );
  }
  return (
    <FieldPairingPage
      key={round}
      port={pairing}
      onJoined={() => setJoined(true)}
      initialLang={initialLang}
      initialNotice={notice}
      autoEnter={!left}
      initialView={round === 0 ? initialView : undefined}
      initialCode={round === 0 ? initialCode : undefined}
      demoLabel={demoLabel}
    />
  );
}
