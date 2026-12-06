import { useEffect, useState } from 'react';
import { useLocaleTable } from '../../i18n/useLocaleTable';
import { loadLocale, translate } from '../../i18n/index';
import { HTML_LANG, type Locale, type TranslationKey } from '../../i18n/types';
import { useCompanySettingsStore } from '../../stores/useCompanySettingsStore';
import {
  IDLE_ANIM_SCENES,
  IDLE_ANIM_SCENE_MS,
  idleAnimLocales,
  nextIdleAnimStep,
  onCounterLocalePick,
} from '../../utils/counterIdleAnim';
import '../../styles/counter-idle-anim.css';

const CAPTIONS: TranslationKey[] = [
  'counter.idleAnim.cap1',
  'counter.idleAnim.cap2',
  'counter.idleAnim.cap3',
  'counter.idleAnim.cap4',
  'counter.idleAnim.cap5',
  'counter.idleAnim.cap6',
];

/** 見本の金額（虚構・「見本」の印つき）。真の単価・客の数字は使わない */
const SAMPLE_TOTAL = '¥18,640';

/**
 * 誰も居ない机の上で流す説明・第 3 版（程序動画・大王 11-21 裁定）。旧い counter-idle.mp4 の代わり。
 *
 * <h2>🔴 止める処理は書かない（旧い短片と同じ作法）</h2>
 * <p>派単で {@code face} が待機を外れると、この部品ごと外れる。幕の時計は effect の後始末で消えるので、
 * 「止め忘れ」は原理的に起きない。</p>
 *
 * <h2>言語</h2>
 * <p>画面の言語（頁の locale）には<b>従わない</b> —— 前の客が中文を選んだまま戻らないので、
 * 次の日本の客に中文が出る。既定は日本語＋中英の小字の交代。待機の間に客が言語釦を押したときだけ、
 * その言語へ丸ごと切り替える（{@link idleAnimLocales}・知らせは頁の setLocale から {@link onCounterLocalePick}）。文言は全部三語の表から引く。</p>
 *
 * <h2>動き</h2>
 * <p>幕の切り替えは幕ごとの setTimeout。幕の中の動きは CSS だけ（位置と透明度）。
 * 「動きを減らす」設定では動きを全部外し、各幕の出来上がりの姿だけを出す（基本の姿＝出来上がり・動きは from 側だけ）。</p>
 */
export function IdleAnimFace() {
  const [step, setStep] = useState({ scene: 0, loop: 0 });
  const [chosen, setChosen] = useState<Locale | null>(null);
  const companyName = useCompanySettingsStore((s) => s.settings?.companyName);
  const logo = useCompanySettingsStore((s) => s.settings?.logoImage);

  // 小字の中文・English の表を先に読む（読み終わるまで translate は日本語へ倒れる）
  const tableVersion = useLocaleTable('zh-CN');
  useEffect(() => { void loadLocale('en-US'); }, []);
  void tableVersion;

  // 待機に入った後で客が言語釦を押したら、その言語へ丸ごと切り替える（日本語へ戻す・同じ言語の押し直しも含む）。
  // 頁の locale の変化からは推し量らない —— 挂載時と同じ値へ戻す押下を取りこぼす（Codex #1802 P2）
  useEffect(() => onCounterLocalePick(setChosen), []);

  // 幕の時計（幕ごとに 1 本。部品が外れたら消える）
  useEffect(() => {
    const ms = IDLE_ANIM_SCENE_MS[IDLE_ANIM_SCENES[step.scene]!];
    const id = window.setTimeout(() => setStep(nextIdleAnimStep), ms);
    return () => window.clearTimeout(id);
  }, [step]);

  const { main, sub } = idleAnimLocales(chosen, step.loop);
  const tx = (key: TranslationKey, params?: Record<string, string>) => translate(main, key, params);
  const name = tx('counter.idleAnim.sampleName');
  const address = tx('counter.idleAnim.sampleAddress');
  const phone = '090-0000-0000';
  const current = IDLE_ANIM_SCENES[step.scene]!;
  const on = (scene: (typeof IDLE_ANIM_SCENES)[number]) => (scene === current ? ' cia-on' : '');

  return (
    <div className="cia" lang={HTML_LANG[main]} data-testid="counter-idle-anim" data-scene={current} data-main={main} data-sub={sub ?? ''}>
      <div className="cia-brand">{companyName ?? ''}</div>

      <div className="cia-stage">
        {/* ① 手書きの判取帳 → 縮んで消える */}
        <section className={`cia-scene cia-s1${on('handwrite')}`} data-scene="handwrite" aria-hidden={current !== 'handwrite'}>
          <div className="cia-paper">
            <div className="cia-paper-hd"><span>{tx('counter.idleAnim.ledger')}</span><span>No. 0471</span></div>
            <div className="cia-ln"><span className="cia-k">{tx('counterContact.name')}</span><span className="cia-v cia-v1">{name}</span></div>
            <div className="cia-ln"><span className="cia-k">{tx('counterContact.address')}</span><span className="cia-v cia-v2">{address}</span></div>
            <div className="cia-ln"><span className="cia-k">{tx('counterContact.phone')}</span><span className="cia-v cia-v3">{phone}</span></div>
            <div className="cia-ln"><span className="cia-k">{tx('counter.idleAnim.paperItem')}</span><span className="cia-v cia-v4">{tx('counter.idleAnim.sampleItem1')} 12 kg</span></div>
            <div className="cia-thumb" aria-hidden="true" />
          </div>
        </section>

        {/* ② 証件を置く → 名前と住所は自動・電話は客が打つ */}
        <section className={`cia-scene cia-s2${on('idScan')}`} data-scene="idScan" aria-hidden={current !== 'idScan'}>
          <div className="cia-idcard">
            <div className="cia-idcard-t">{tx('counter.idleAnim.idCard')}</div>
            <div className="cia-idcard-ph" />
            <div className="cia-idcard-l" /><div className="cia-idcard-l" /><div className="cia-idcard-l" />
            <span className="cia-mihon cia-mihon-card">{tx('counter.idleAnim.sample')}</span>
            <div className="cia-scanbeam" />
          </div>
          <div className="cia-card cia-panel">
            <h3>{tx('counterTablet.profile.greetFirst')}</h3>
            <div className="cia-row"><b>{tx('counterTablet.name.label')}</b><span className="cia-type cia-type1">{name}</span></div>
            <div className="cia-row"><b>{tx('counterTablet.address.label')}</b><span className="cia-type cia-type2">{address}</span></div>
            <div className="cia-row"><b>{tx('counterTablet.phone.label')}</b><span className="cia-type cia-type3">{phone}</span>
              <i className="cia-who">{tx('counter.idleAnim.selfInput')}</i></div>
          </div>
        </section>

        {/* ③ 署名は一度だけ */}
        <section className={`cia-scene cia-s3${on('sign')}`} data-scene="sign" aria-hidden={current !== 'sign'}>
          <div className="cia-card cia-sign">
            <div className="cia-sign-tt">{tx('counterTablet.sign.title')}</div>
            <div className="cia-once">{tx('counter.idleAnim.once')}</div>
            <svg viewBox="0 0 500 180" aria-hidden="true"><path d="M20 120 C40 40, 70 40, 70 110 S 90 150, 110 90 C120 60, 140 60, 140 100 C140 130, 160 130, 175 95 L 190 60 L 195 130 M 230 70 C 210 90, 215 130, 250 120 C 280 110, 270 60, 245 75 M 300 60 L 300 135 M 300 95 C 330 70, 360 80, 350 130 M 380 120 C 410 30, 450 40, 470 100" /></svg>
            <div className="cia-sign-base" />
          </div>
        </section>

        {/* ④ 重さも金額も画面で */}
        <section className={`cia-scene cia-s4${on('details')}`} data-scene="details" aria-hidden={current !== 'details'}>
          <div className="cia-card cia-slip">
            <span className="cia-mihon cia-mihon-slip">{tx('counter.idleAnim.sample')}</span>
            <h3>{tx('counterTablet.details.title')}</h3>
            <div className="cia-it cia-it1"><span>{tx('counter.idleAnim.sampleItem1')}</span><span><small>{tx('counterTablet.details.weight')}</small>12.4 kg</span></div>
            <div className="cia-it cia-it2"><span>{tx('counter.idleAnim.sampleItem2')}</span><span><small>{tx('counterTablet.details.weight')}</small>3.1 kg</span></div>
            <div className="cia-tot"><b>{tx('counterTablet.details.total')}</b><strong>{SAMPLE_TOTAL}</strong></div>
          </div>
        </section>

        {/* ⑤ 2 回目から: 名前・挨拶・3 行が埋まっている（電話も档案から入る・counterReturningPrefill） */}
        <section className={`cia-scene cia-s5${on('returning')}`} data-scene="returning" aria-hidden={current !== 'returning'}>
          <div className="cia-hello">
            <div className="cia-nm">{tx('counterTablet.profile.nameTitle', { name })}</div>
            <div className="cia-gr">{tx('counterTablet.profile.greetReturning')}</div>
            <div className="cia-card cia-mini">
              <div className="cia-row"><b>{tx('counterTablet.name.label')}</b><span>{name}</span></div>
              <div className="cia-row"><b>{tx('counterTablet.address.label')}</b><span>{address}</span></div>
              <div className="cia-row"><b>{tx('counterTablet.phone.label')}</b><span>{phone}</span></div>
            </div>
          </div>
        </section>

        {/* ⑥ 社名 → 「免許証などをご用意ください」 */}
        <section className={`cia-scene cia-s6${on('ready')}`} data-scene="ready" aria-hidden={current !== 'ready'}>
          <div className="cia-end">
            {logo ? <img src={logo} alt="" className="cia-logo-img" /> : <div className="cia-logo">{companyName ?? ''}</div>}
            <div className="cia-tag">{tx('counter.idleAnim.tag')}</div>
            <div className="cia-ready"><em aria-hidden="true" /><span>{tx('counter.idleAnim.ready')}</span></div>
          </div>
        </section>
      </div>

      {/* 字幕の席は高さ固定（長短で上の物を押さない・裁定 111）。幕ごとに key で入り直して淡入する */}
      <div className="cia-capbox" key={`${step.loop}-${step.scene}-${main}`}>
        <div className="cia-cap" data-testid="counter-idle-anim-cap">{tx(CAPTIONS[step.scene]!)}</div>
        <div className="cia-sub" lang={sub ? HTML_LANG[sub] : undefined} data-testid="counter-idle-anim-sub">
          {sub ? translate(sub, CAPTIONS[step.scene]!) : ''}
        </div>
      </div>
    </div>
  );
}
