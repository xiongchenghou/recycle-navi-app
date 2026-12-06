/**
 * 外場「⋯ → 音の設定」（手袋版 PR5・D 草稿 KhBhxsTwDTxJV5ApcJZmxm）。
 * 押した音・保存の音は オン／オフ、警告の音は「消せません」で常にオン（11-10 Q4）。
 * 設定はこの端末だけ（fieldSound.ts の localStorage）。オンにした瞬間にその音を 1 回鳴らして聞かせる。
 *
 * 外形は他の層と同じ fm-mask＋fm-sheet・見出しに言語の釦（どの画面でも切り替えられる・11-08 卡答）。
 * 新しい CSS は足さない（field.css は 2.3 が持つ・2.0 11-11 分工）。行は常に 3 行・釦の数も変わらない（裁定 111）。
 */
import { useState, type CSSProperties } from 'react';
import type { FieldLang } from './fieldCopy';
import { FieldSheetLang } from './FieldSheetLang';
import { playFieldSound, readFieldSoundPrefs, saveFieldSoundPrefs, type FieldSoundPrefs } from './fieldSound';
import { FIELD_SOUND_COPY } from './fieldSoundCopy';

const ROW: CSSProperties = { display: 'grid', gridTemplateColumns: '1fr auto', alignItems: 'center', gap: 14, minHeight: 72 };
const LABEL: CSSProperties = { fontSize: 24, fontWeight: 800 };
const SEG: CSSProperties = { display: 'flex', gap: 8 };
const BTN: CSSProperties = { minWidth: 120, minHeight: 64, fontSize: 22 };

export function FieldSoundSettings({ lang, onClose }: { lang: FieldLang; onClose: () => void }) {
  const copy = FIELD_SOUND_COPY[lang];
  const [prefs, setPrefs] = useState<FieldSoundPrefs>(() => readFieldSoundPrefs());

  const set = (kind: keyof FieldSoundPrefs, on: boolean) => {
    if (prefs[kind] === on) return;
    const next = { ...prefs, [kind]: on };
    setPrefs(next);
    saveFieldSoundPrefs(next);
    if (on) playFieldSound(kind);
  };

  const toggle = (kind: keyof FieldSoundPrefs, label: string) => (
    <div style={ROW} data-testid={`field-sound-${kind}`}>
      <span style={LABEL}>{label}</span>
      <span style={SEG} role="group" aria-label={label}>
        <button type="button" style={BTN} className={'fm-btn' + (prefs[kind] ? ' on' : '')} aria-pressed={prefs[kind]} onClick={() => set(kind, true)}>{copy.on}</button>
        <button type="button" style={BTN} className={'fm-btn' + (!prefs[kind] ? ' on' : '')} aria-pressed={!prefs[kind]} onClick={() => set(kind, false)}>{copy.off}</button>
      </span>
    </div>
  );

  return (
    <div className="fm-mask fm-sound" data-testid="field-sound-settings">
      <div className="fm-sheet" role="dialog" aria-label={copy.title}>
        <div className="hd"><b>{copy.title}</b><FieldSheetLang /></div>
        {toggle('key', copy.key)}
        {toggle('save', copy.save)}
        <div style={ROW} data-testid="field-sound-warn">
          <span style={LABEL}>{copy.warn}</span>
          <span style={SEG}>
            <button type="button" style={BTN} className="fm-btn on" aria-pressed disabled>{copy.on}</button>
            <span style={{ ...BTN, display: 'flex', alignItems: 'center', fontSize: 20 }}>{copy.warnNote}</span>
          </span>
        </div>
        <div className="ft">
          <button type="button" className="fm-btn p" style={BTN} onClick={onClose} data-testid="field-sound-close">{copy.close}</button>
        </div>
      </div>
    </div>
  );
}
