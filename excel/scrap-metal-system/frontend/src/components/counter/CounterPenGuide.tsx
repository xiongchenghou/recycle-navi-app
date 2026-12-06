import { useI18n } from '../../i18n/useI18n';
import { PEN_FILL, PEN_LINE } from './SignaturePadGuide';
import '../../styles/counter-pen-guide.css';

function Pen() {
  return <svg viewBox="0 0 256 256" focusable="false" aria-hidden="true">
    <path fill="#ffffff" d={PEN_FILL} />
    <path fill="#1d1d1f" d={PEN_LINE} />
  </svg>;
}

/**
 * 「お取引の内容」の頁の上から滑り降りる札「ペンを iPad の上に戻してください」（D 草稿 二-1）。
 * ペンで書いた客にだけ・約 8 秒。浮き層（fixed）なので頁の物は 1px も動かない（裁定 111）。
 */
export function CounterPenReturnHint() {
  const { t } = useI18n();
  return <div className="counter-pen-return" role="status" data-no-jump="float" data-testid="counter-pen-return">
    <span className="counter-pen-return__icon" aria-hidden="true">
      <span className="counter-pen-return__pen"><Pen /></span>
      <svg className="counter-pen-return__arrow" viewBox="0 0 24 24" focusable="false">
        <path d="M12 20V5M5.5 11.5 12 5l6.5 6.5" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
    {t('counterTablet.details.penReturn')}
  </div>;
}
