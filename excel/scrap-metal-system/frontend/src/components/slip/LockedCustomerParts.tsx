import type { CSSProperties } from 'react';
import { useI18n } from '../../i18n/useI18n';
import { formatSealDate, plateFace, sealLines } from '../../utils/lockedCustomerCard';

/**
 * 記入済み（閲覧モード）の客区の見た目の部品（大王 2026-10-10「布局太差了」・D 草稿 v2 →
 * 2026-10-11 A 版「名片式」: 三枚のカードをやめ、車牌と客を 1 枚の名刺に、右端に丸い印）。
 * 🔴 見た目だけ。値は伝票タブのものをそのまま映し、入力欄・釦の作用には触れない（編集中の描き方は変えない）。
 */

const IconPin = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
    <path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z" /><circle cx="12" cy="9.5" r="2.5" />
  </svg>
);

/** 区の名前（車両・客・状態）。A 版では画面に出さず読み上げにだけ残す（CSS で視覚的に隠す・DOM と鍵は残す） */
export function LockedSectionTitle({ kind }: { kind: 'vehicle' | 'customer' | 'status' }) {
  const { t } = useI18n();
  return (
    <div className="lc-sec" data-testid={`locked-sec-${kind}`}>
      {kind === 'vehicle' ? t('slip.workspace.vehicle') : kind === 'customer' ? t('slip.workspace.customer') : t('lockedCard.status')}
    </div>
  );
}

/**
 * 車号を日本の車牌の形に（地名・分類は上段、かな＋番号は下段。灰色の台に載せ、上の角に留め具）。
 * 番号は車牌そのものが示すので、横に「車号 4528」を重ねて書かない（A 版で外した）。地名・分類が無ければ淡い「記録なし」
 */
export function LockedPlate({ plateNo, plateRegion, plateClass, plateKana }: {
  plateNo?: string | null; plateRegion?: string | null; plateClass?: string | null; plateKana?: string | null;
}) {
  const { t } = useI18n();
  const face = plateFace({ plateNo, plateRegion, plateClass, plateKana });
  return (
    <div className="lc-vehicle" data-testid="locked-vehicle">
      <div className="lc-plate" data-testid="locked-plate">
        {face.top ? <div className="lc-plate__top">{face.top}</div> : <div className="lc-plate__top lc-plate__top--none">{t('lockedCard.plateUnregistered')}</div>}
        <div className="lc-plate__bottom">
          <span className={`lc-plate__kana${face.kana ? '' : ' lc-plate__kana--none'}`}>{face.kana ?? '・'}</span>
          <span className="lc-plate__no">{face.number}</span>
        </div>
      </div>
    </div>
  );
}

/** 名牌: 読み（小・青）の下に大きな氏名＋「様」（小・灰）。氏名が空なら出さない */
export function LockedNameplate({ name, kana }: { name: string; kana?: string | null }) {
  const { t } = useI18n();
  if (!name) return null;
  return (
    <div className="lc-nameplate" data-testid="locked-nameplate">
      <small>{kana || ' '}</small>
      <b title={name}>{name}{t('lockedCard.sama') ? <em>{t('lockedCard.sama')}</em> : null}</b>
    </div>
  );
}

/**
 * 住所の札（名前の下の小札と同じ丸い形）。在れば定位アイコン＋住所（長ければ省略・全文は title）。
 * 伝票に控えが無くて顧客マスタに在れば、マスタの住所に「（登録住所）」を添えて出す
 * （2026-10-13 大王: 新規客は証件で住所を確かめたのに「記録なし」と出ていた。伝票の控えは今の住所と違い得るので印を付ける）。
 * どちらにも無ければ灰色の点＋「この伝票に住所の記録なし」（「未登録」とは言わない）
 */
export function LockedAddress({ address, masterAddress }: { address?: string | null; masterAddress?: string | null }) {
  const { t } = useI18n();
  const own = (address ?? '').trim();
  const master = own ? '' : (masterAddress ?? '').trim();
  const value = own || master;
  const tag = master ? t('lockedCard.addressFromMaster') : '';
  const text = value || t('lockedCard.addressNone');
  return (
    <div className={`lc-address${value ? '' : ' lc-address--none'}`} data-testid="locked-address" title={text + tag}>
      {value ? <IconPin /> : <span className="lc-dot" aria-hidden="true" />}
      <span className="lc-address__text">{text}</span>
      {/* 住所が長くて省略されても印は切らない */}
      {tag && <span className="lc-address__tag">{tag}</span>}
    </div>
  );
}

/**
 * 右端の状態: 小さな灰色の 2 行（操作員・車牌詳細）と、少し傾けた二重丸の印（状態の字＋取引日）。
 * 印の色は大印章と同じ状態色（`STATE_COLORS`）を受け取る（記入済・計上済＝緑、印刷済＝藍、作廃＝赤）。
 * 取引日が無い伝票では日付の段を出さない（今日の日付で埋めない）。
 */
export function LockedSeal({ label, operator, date, color, plateRegion, plateClass, plateKana }: {
  label: string;
  operator?: string | null;
  /** 伝票の取引日（YYYY-MM-DD） */
  date?: string | null;
  /** 状態色（大印章と同じ値）。無ければ CSS の既定の緑 */
  color?: string;
  plateRegion?: string | null; plateClass?: string | null; plateKana?: string | null;
}) {
  const { t } = useI18n();
  const lines = sealLines(label);
  const day = formatSealDate(date);
  const plateRecorded = plateFace({ plateRegion, plateClass, plateKana }).registered;
  return (
    <div className="lc-seal" data-testid="locked-seal">
      <div className="lc-meta" data-testid="locked-meta">
        {operator ? <span>{t('lockedCard.operatorLabel')}<b>{operator}</b></span> : null}
        <span>{t('lockedCard.plateDetailLabel')}<b>{plateRecorded ? t('lockedCard.recorded') : t('lockedCard.notRecorded')}</b></span>
      </div>
      <div className="lc-seal__mark" data-testid="locked-seal-mark" data-lines={lines.length}
        style={color ? ({ '--lc-seal': color } as CSSProperties) : undefined}>
        <span className="lc-seal__label">{lines.map((l, i) => <span key={i}>{l}</span>)}</span>
        {day ? <span className="lc-seal__rule" aria-hidden="true" /> : null}
        {day ? <span className="lc-seal__date">{day}</span> : null}
      </div>
    </div>
  );
}
