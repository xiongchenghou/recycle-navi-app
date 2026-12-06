import { useT } from './Locale.jsx';
import { ListIcon, ScaleIcon } from './ui/icons.jsx';
import './FieldWorkflowFifth.css';

export function FieldStartChoice({ choose, readOnly=false }) {
  const t=useT();
  return <section className="b-start-choice" aria-label={t('品目・重量の選択')}>
    <h2><span>1</span>{t('品目・重量の選択')}</h2>
    <p>{t('どちらから入力しますか？')}</p>
    <div className="b-start-options">
      <div><button type="button" disabled={readOnly} onClick={()=>choose('item')}><ListIcon size={56}/><strong>{t('品目から入力')}</strong><span>{t('先に品目を選んで重量を入力します')}</span></button><small>{t('先品名')} ① → ② → ④</small></div>
      <div><button type="button" disabled={readOnly} onClick={()=>choose('weight')}><ScaleIcon size={56}/><strong>{t('重量から入力')}</strong><span>{t('先に重量を入力して品目を選びます')}</span></button><small>{t('先重量')} ① → ③ → ④</small></div>
    </div>
  </section>;
}
