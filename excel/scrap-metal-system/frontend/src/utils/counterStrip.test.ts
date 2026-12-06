import { describe, it, expect } from 'vitest';
import type { CounterSession } from '../api/counter';
import { counterStepKey, resolveCounterEntry, resolveCounterStripFace, counterSessionHoldsDevice, counterSessionCustomerOnDevice, counterSignatureStranded, sameDetailsReceipt } from './counterStrip';
import slipFormSource from '../components/SlipForm.tsx?raw';

const session = (over: Partial<CounterSession> = {}): CounterSession =>
  ({ id: 's1', ...over }) as CounterSession;

describe('🔴 一時中断と取消は別の言葉で出す（裁定 62-5a）', () => {
  it('中断は「内容は残っています」と言い、続きから戻せる', () => {
    const face = resolveCounterStripFace(session({ status: 'SUSPENDED' }))!;
    expect(face.titleKey).toBe('counterStrip.suspended');
    expect(face.canResume).toBe(true);
    expect(face.tone).toBe('paused');
  });

  it('取消は「取り消しました」と言い、戻せない', () => {
    const face = resolveCounterStripFace(session({ status: 'CANCELLED' }))!;
    expect(face.titleKey).toBe('counterStrip.cancelled');
    expect(face.canResume).toBe(false);
  });

  it('🔴 2 つが同じ文言にならない —— 同じだと、中断のつもりで取消を押した日に気づけない', () => {
    const suspended = resolveCounterStripFace(session({ status: 'SUSPENDED' }))!;
    const cancelled = resolveCounterStripFace(session({ status: 'CANCELLED' }))!;
    expect(suspended.titleKey).not.toBe(cancelled.titleKey);
    // 戻せるかどうかも必ず違う
    expect(suspended.canResume).not.toBe(cancelled.canResume);
  });
});

describe('客が「違う」と答えたのと、操作員が取り消したのを言い分ける', () => {
  it('客の「私ではありません」は候補を選び直す合図（裁定 28-2）', () => {
    const face = resolveCounterStripFace(session({ status: 'CANCELLED', cancelReason: 'NOT_ME' }))!;
    expect(face.titleKey).toBe('counterStrip.rejected');
  });

  it('操作員の取消はただの取りやめ', () => {
    const face = resolveCounterStripFace(session({ status: 'CANCELLED', cancelReason: '客が帰った' }))!;
    expect(face.titleKey).toBe('counterStrip.cancelled');
  });
});

describe('受け取るまで終わらない', () => {
  it('客が送っただけでは「受け取る」が要る（ここを通って初めて主档へ書ける）', () => {
    const face = resolveCounterStripFace(session({ status: 'COMPLETED' }))!;
    expect(face.canCollect).toBe(true);
    expect(face.canDismiss).toBe(false);
    expect(face.titleKey).toBe('counterStrip.submitted');
  });

  it('受け取ったら畳める', () => {
    const face = resolveCounterStripFace(
      session({ status: 'COMPLETED', collectedAt: '2026-09-15T21:00:00' })
    )!;
    expect(face.canCollect).toBe(false);
    expect(face.canDismiss).toBe(true);
    expect(face.titleKey).toBe('counterStrip.collected');
  });
});

describe('走っている間', () => {
  it('中断と取消は押せるが、受け取りはまだ押せない', () => {
    for (const status of ['PENDING', 'IN_PROGRESS'] as const) {
      const face = resolveCounterStripFace(session({ status }))!;
      expect(face.canSuspend, status).toBe(true);
      expect(face.canCancel, status).toBe(true);
      expect(face.canCollect, status).toBe(false);
      expect(face.canDismiss, status).toBe(false);
    }
  });

  it('🔴 知らない状態でも帯を消さない —— 消すと走っている受付が画面から到達不能になる', () => {
    const face = resolveCounterStripFace(session({ status: 'WAT' as never }));
    expect(face).not.toBeNull();
    expect(face!.canCancel).toBe(true);
  });

  it('受付が無ければ帯も無い', () => {
    expect(resolveCounterStripFace(null)).toBeNull();
  });
});

describe('段の名前（中身は出さない・裁定 3-3）', () => {
  it('知っている段は名前を返す', () => {
    expect(counterStepKey('IDENTITY')).toBe('counterStrip.step.IDENTITY');
    expect(counterStepKey('SIGNATURE')).toBe('counterStrip.step.SIGNATURE');
  });

  it('段が無い・知らない段は黙る（推測で名前を出さない）', () => {
    expect(counterStepKey(null)).toBeNull();
    expect(counterStepKey(undefined)).toBeNull();
    expect(counterStepKey('FINGERPRINT' as never)).toBeNull();
  });
});

describe('「このお客様を iPad へ」を押せるか', () => {
  it('端末が選ばれていなければ、設定しに行く道を示す', () => {
    const e = resolveCounterEntry({ deviceChosen: false });
    expect(e.ready).toBe(false);
    expect(e.hintKey).toBe('idDoc.action.counterSessionNoDevice');
  });

  it('🔴 まだ選んでいなくても、並ぶ平板が居れば押せる —— 押すと「どの端末へ送りますか？」（大王 2026-10-19 草稿 v1）', () => {
    const e = resolveCounterEntry({ deviceChosen: false, pickAvailable: true });
    expect(e.ready).toBe(true);
    expect(e.hintKey).toBe('counterHandoff.pickHint');
    expect(e.exitTo).toBeUndefined();
    // 並ぶのがテストの平板なら名乗る
    const t = resolveCounterEntry({ deviceChosen: false, pickAvailable: true, testMode: true });
    expect(t.testMode).toBe(true);
    expect(t.hintKey).toBe('counterHandoff.testHint');
    // 走っている・済んだ伝票は従来どおり押せない
    expect(resolveCounterEntry({ deviceChosen: false, pickAvailable: true, active: true }).ready).toBe(false);
    expect(resolveCounterEntry({ deviceChosen: false, pickAvailable: true, slipFinished: true }).ready).toBe(false);
  });

  it('🔴 営業中なのにつながっている OCR 端末が 0 台なら押せる —— 送らずに、つなぎ方と今日のコードの枠（大王 2026-10-20 ④）', () => {
    const none = resolveCounterEntry({ deviceChosen: false, noTerminal: true });
    expect(none.ready).toBe(true);
    expect(none.hintKey).toBe('counterHandoff.noTerminalHint');
    expect(none.exitTo, '「今日の受付」へ飛ばさない（その場で案内）').toBeUndefined();
    // 覚えた平板が電源切れでも、灰色の「離線」ではなく同じ案内
    const off = resolveCounterEntry({ deviceChosen: true, noTerminal: true, deviceReadiness: 'OFFLINE' });
    expect(off.ready).toBe(true);
    expect(off.hintKey).toBe('counterHandoff.noTerminalHint');
    // 走っている・済んだ伝票は従来どおり押せない
    expect(resolveCounterEntry({ deviceChosen: false, noTerminal: true, active: true }).ready).toBe(false);
    expect(resolveCounterEntry({ deviceChosen: false, noTerminal: true, slipFinished: true }).ready).toBe(false);
  });

  it('🔴 送り先がテストの iPad なら、釦も説明も「テスト」を名乗る（開けたまま忘れると本物の客がテスト扱いになる・A の査読 #361）', () => {
    const e = resolveCounterEntry({ deviceChosen: true, testMode: true });
    expect(e.ready).toBe(true);
    expect(e.testMode).toBe(true);
    expect(e.hintKey).toBe('counterHandoff.testHint');
    expect(resolveCounterEntry({ deviceChosen: true }).testMode, '営業の iPad では名乗らない').toBe(false);
    expect(resolveCounterEntry({ deviceChosen: true, testMode: true, active: true }).testMode,
      '走っている間も印は残す').toBe(true);
  });

  it('🔴 今日の受付が始まっていなければ、押すと「今日の受付」へ行ける（灰色で詰ませない・草稿 G）', () => {
    expect(resolveCounterEntry({ deviceChosen: false }).exitTo).toBe('/settings/counter-today');
    expect(resolveCounterEntry({ deviceChosen: true }).exitTo, '渡せるときは寄り道させない').toBeUndefined();
  });

  /**
   * 🔴 大王 2026-09-26（Q-20260926-09 問答卡 ①）: 車号も名前もまだ無い新しい伝票でも iPad へ渡せる。
   * 客が 4 項を自分で入れ、老客は証件（生年月日＋あいまい一致）で認人される。
   * 「開単は車号だけで良い」（同日）と同じ向き。
   */
  it('車号も名前も入っていなくても押せる（客が iPad で入れる）', () => {
    const e = resolveCounterEntry({ deviceChosen: true });
    expect(e.ready).toBe(true);
    expect(e.hintKey).toBe('idDoc.action.counterSessionHint');
  });

  it('両方そろえば押せる', () => {
    const e = resolveCounterEntry({ deviceChosen: true });
    expect(e.ready).toBe(true);
    expect(e.hintKey).toBe('idDoc.action.counterSessionHint');
  });

  it('🔴 押せない理由が「押せない」で終わらない（出口を示す・guard-must-offer-an-exit）', () => {
    for (const input of [
      { deviceChosen: false },
    ]) {
      const e = resolveCounterEntry(input);
      // 既定の hint（押せるときの文言）へ倒れていない＝理由が個別に出ている
      expect(e.hintKey).not.toBe('idDoc.action.counterSessionHint');
    }
  });
});

describe('iPad へ渡す釦が何を名乗るか（大王の裁定 2026-09-17「每一单必传」）', () => {
  it('顧客が決まっていなければ宛先を名乗らない（iPad が新規/常連を客に選ばせる）', () => {
    const e = resolveCounterEntry({ deviceChosen: true, customerChosen: false });
    expect(e.ready).toBe(true);
    expect(e.labelKey).toBe('counterHandoff.send');
  });

  it('🔴 顧客が決まっても<b>釦の字は変えない</b>（幅が客ごとに動くと列割りが組み直される）', () => {
    const named = resolveCounterEntry({ deviceChosen: true, customerChosen: true });
    const anon = resolveCounterEntry({ deviceChosen: true, customerChosen: false });
    expect(named.labelKey).toBe('counterHandoff.send');
    expect(named.labelKey).toBe(anon.labelKey);
  });

  it('宛先は説明（title）のほうが名乗る —— 消えたのではなく幅の動かない場所へ移した', () => {
    const named = resolveCounterEntry({ deviceChosen: true, customerChosen: true });
    const anon = resolveCounterEntry({ deviceChosen: true, customerChosen: false });
    expect(named.hintKey).toBe('counterHandoff.sendNamedHint');
    expect(anon.hintKey).toBe('idDoc.action.counterSessionHint');
    expect(named.hintKey).not.toBe(anon.hintKey);
  });

  it('🔴 車号だけでも押せる —— 一番要る場面（人はまだ判らない）を塞がない', () => {
    const e = resolveCounterEntry({ deviceChosen: true, customerChosen: false });
    expect(e.ready).toBe(true);
  });

  it('走っている間は押せない。名乗りも「iPad に表示中」へ変わる（二重に開かない）', () => {
    const e = resolveCounterEntry({
      deviceChosen: true, customerChosen: true, active: true,
    });
    expect(e.ready).toBe(false);
    expect(e.labelKey).toBe('counterHandoff.active');
    expect(e.hintKey).toBe('counterHandoff.activeHint');
  });

  it('押せない理由が出るときも、釦は名乗りを保つ（灰色の無名の釦を出さない）', () => {
    for (const input of [
      { deviceChosen: false, customerChosen: true },
    ]) {
      const e = resolveCounterEntry(input);
      expect(e.ready).toBe(false);
      expect(e.labelKey.startsWith('counterHandoff.')).toBe(true);
    }
  });
});

describe('🔴 断られた理由を status で言い換えない（2026-09-18）', () => {
  /**
   * 「渡す」が断られる 409 は<b>2 つの意味を持つ</b>——
   * ①その iPad は別の客の接客中 ②その iPad が応答していない。
   * status だけを見て「接客中です。先に一時中断を押してください」と言い換えると、
   * <b>電源を入れるべき人に、押すものの無い釦を指す</b>ことになる。
   *
   * <p>後端は理由を出口つきの一文で返しているので、それを優先して出すのが正しい。
   * これは描画テストでは捕まらない（toast の文面までは見ていない）ので構造を固定する。</p>
   */
  it('409 を toast の文面へ直接写像していない', () => {
    // `status === 409 ? t('counterStrip.busy')` の形が復活したら赤にする
    expect(slipFormSource).not.toMatch(/status\s*===\s*409\s*\?/);
  });

  it('陽性対照: 断り文を出す経路そのものは在る（守衛が「無い」を数えているだけではない）', () => {
    expect(slipFormSource).toContain("getApiErrorMessage(e, t('counterStrip.busy'))");
  });
});

/**
 * 🔴 大王 2026-09-20、柜台で実機を試して「什么声音都没有」。
 *
 * <p>iOS は人が一度画面に触れるまで音を鳴らせない。触れていない iPad は客が来ても
 * <b>一声も鳴らない</b>のに、客にも係員にも何も見えない。状態は iPad が輪詢で
 * 名乗っていたが、<b>設定→受付平板の頁でしか読まれていなかった</b>
 * ＝ 商売中に誰も見ない場所（`last-hop-never-connected`）。</p>
 */
describe('🔴 その iPad がまだ音を出せないことを、係員の目の前で言う（大王 2026-09-20）', () => {
  it('走っている受付で、その端末がまだ触られていなければ名乗る', () => {
    for (const status of ['PENDING', 'IN_PROGRESS'] as const) {
      const face = resolveCounterStripFace(session({ status, deviceSoundArmed: false }))!;
      expect(face.deviceSoundOff, status).toBe(true);
    }
  });

  it('鳴らせる端末では言わない（陽性対照 —— 常に警告する実装では上が緑にならない）', () => {
    const face = resolveCounterStripFace(session({ status: 'IN_PROGRESS', deviceSoundArmed: true }))!;
    expect(face.deviceSoundOff).toBe(false);
  });

  it('🔴 欄そのものが来ていないときは言わない（古い後端・知らない値で毎日吠えない）', () => {
    const face = resolveCounterStripFace(session({ status: 'IN_PROGRESS' }))!;
    expect(face.deviceSoundOff).toBe(false);
  });

  it('🔴 落ちている端末には言わない —— 先に直すのはそちらで、2 つ並べると順序が判らない', () => {
    const face = resolveCounterStripFace(
      session({ status: 'IN_PROGRESS', deviceOnline: false, deviceSoundArmed: false }))!;
    expect(face.deviceOffline).toBe(true);
    expect(face.deviceSoundOff).toBe(false);
  });

  it('中断中・終わった受付では言わない', () => {
    for (const status of ['SUSPENDED', 'COMPLETED', 'CANCELLED', 'EXPIRED'] as const) {
      const face = resolveCounterStripFace(session({ status, deviceSoundArmed: false }))!;
      expect(face.deviceSoundOff, status).toBe(false);
    }
  });
});

describe('🔴 送った後に iPad が落ちたら帯が言う（大王 2026-09-18・③）', () => {
  it('走っている受付で iPad が離線なら、帯がそれを名乗る', () => {
    for (const status of ['PENDING', 'IN_PROGRESS'] as const) {
      const face = resolveCounterStripFace(session({ status, deviceOnline: false }))!;
      expect(face.deviceOffline, status).toBe(true);
    }
  });

  it('繋がっていれば言わない（陽性対照 —— 常に警告する実装では上が緑にならない）', () => {
    const face = resolveCounterStripFace(session({ status: 'IN_PROGRESS', deviceOnline: true }))!;
    expect(face.deviceOffline).toBe(false);
  });

  it('🔴 欄そのものが来ていないときは警告しない（古い後端・知らない値で毎回吠えない）', () => {
    const face = resolveCounterStripFace(session({ status: 'IN_PROGRESS' }))!;
    expect(face.deviceOffline).toBe(false);
  });

  it('中断中は言わない —— iPad は元から空いていて、離れていて当たり前', () => {
    const face = resolveCounterStripFace(session({ status: 'SUSPENDED', deviceOnline: false }))!;
    expect(face.deviceOffline).toBe(false);
  });

  it('終わった受付では言わない（受け取り待ち・取消・期限切れ）', () => {
    for (const status of ['COMPLETED', 'CANCELLED', 'EXPIRED'] as const) {
      const face = resolveCounterStripFace(session({ status, deviceOnline: false }))!;
      expect(face.deviceOffline, status).toBe(false);
    }
  });

  it('離線でも操作は塞がない —— 取消も中断も押せる（出口を残す）', () => {
    const face = resolveCounterStripFace(session({ status: 'PENDING', deviceOnline: false }))!;
    expect(face.canCancel).toBe(true);
    expect(face.canSuspend).toBe(true);
  });
});

describe('🔴 繋がっていない iPad へは渡せない（大王 2026-09-18）', () => {
  const base = { deviceChosen: true, customerChosen: true } as const;

  it('オフラインなら押せない。理由が iPad の話をする', () => {
    const e = resolveCounterEntry({ ...base, deviceReadiness: 'OFFLINE' });
    expect(e.ready).toBe(false);
    expect(e.hintKey).toBe('counterHandoff.offlineHint');
  });

  it('無効化・期限切れもそれぞれ別の理由を出す（どれも「設定 → 受付端末」へ行ける）', () => {
    expect(resolveCounterEntry({ ...base, deviceReadiness: 'REVOKED' }).hintKey)
      .toBe('counterHandoff.revokedHint');
    expect(resolveCounterEntry({ ...base, deviceReadiness: 'EXPIRED' }).hintKey)
      .toBe('counterHandoff.expiredHint');
    expect(resolveCounterEntry({ ...base, deviceReadiness: 'UNKNOWN' }).hintKey)
      .toBe('idDoc.action.counterSessionNoDevice');
  });

  it('🔴 釦の字は変わらない —— 幅が動くと識別行の列割りが組み直される（案 A・2026-09-18）', () => {
    for (const r of ['OFFLINE', 'REVOKED', 'EXPIRED', 'UNKNOWN'] as const) {
      expect(resolveCounterEntry({ ...base, deviceReadiness: r }).labelKey)
        .toBe('counterHandoff.send');
    }
  });

  it('🔴 まだ判らない（問い合わせ前・失敗）ときは押せる —— 判らないことで塞がない', () => {
    // 後端が最終判断を持つ（409）。前端の問い合わせが落ちただけで受付が止まると、
    // 「iPad は目の前で動いているのに釦が灰色」という直しようのない状態になる
    expect(resolveCounterEntry({ ...base }).ready).toBe(true);
    expect(resolveCounterEntry({ ...base, deviceReadiness: null }).ready).toBe(true);
    expect(resolveCounterEntry({ ...base, deviceReadiness: undefined }).ready).toBe(true);
  });

  it('READY なら通常どおり押せて、宛先の名乗りも保たれる', () => {
    const e = resolveCounterEntry({ ...base, deviceReadiness: 'READY' });
    expect(e.ready).toBe(true);
    expect(e.hintKey).toBe('counterHandoff.sendNamedHint');
  });

  it('車号も名前も無くても、iPad が離線ならその理由を言う（材料待ちで隠さない）', () => {
    const e = resolveCounterEntry({ deviceChosen: true, deviceReadiness: 'OFFLINE' });
    expect(e.ready).toBe(false);
    expect(e.hintKey).toBe('counterHandoff.offlineHint');
  });

  it('走っている受付があるときは、オフラインでも「表示中」が勝つ（帯が事実を言う）', () => {
    const e = resolveCounterEntry({ ...base, active: true, deviceReadiness: 'OFFLINE' });
    expect(e.labelKey).toBe('counterHandoff.active');
  });
});

describe('明細を送れるのはどの状態か（便 3）', () => {
  it('走っている間だけ送れる', () => {
    for (const status of ['PENDING', 'IN_PROGRESS'] as const) {
      expect(resolveCounterStripFace(session({ status }))!.canPushDetails, status).toBe(true);
    }
  });

  it('🔴 中断中は送れない —— iPad は待機画面なので「送ったのに何も起きない」になる', () => {
    expect(resolveCounterStripFace(session({ status: 'SUSPENDED' }))!.canPushDetails).toBe(false);
  });

  it('取消・期限切れの受付には送れない（客はもう見ていない）', () => {
    for (const status of ['CANCELLED', 'EXPIRED'] as const) {
      expect(resolveCounterStripFace(session({ status }))!.canPushDetails, status).toBe(false);
    }
  });

  it('🔴 客が確認した後（COMPLETED）も送り直せる —— 受け取った後も（大王 2026-09-27「客人确认的金额必须和最终金额一致」）', () => {
    expect(resolveCounterStripFace(session({ status: 'COMPLETED' }))!.canPushDetails).toBe(true);
    expect(resolveCounterStripFace(session({ status: 'COMPLETED', collectedAt: '2026-09-27T10:00:00' }))!.canPushDetails)
      .toBe(true);
  });

  it('知らない状態でも送れる側に倒す（走っている扱いと揃える）', () => {
    expect(resolveCounterStripFace(session({ status: 'WAT' as never }))!.canPushDetails).toBe(true);
  });
});

describe('counterSessionHoldsDevice —— 作廃した受付は iPad を占めていない', () => {
  it('🔴 作廃した受付では次の 1 単を渡せる（本番で詰まった形・大王 2026-09-19）', () => {
    expect(counterSessionHoldsDevice({ status: 'CANCELLED' })).toBe(false);
  });

  it('期限切れも同じ', () => {
    expect(counterSessionHoldsDevice({ status: 'EXPIRED' })).toBe(false);
  });

  it('🔴 客が送り返したのに受け取っていない受付は、まだ占めている（渡すと申告が捨てられる）', () => {
    expect(counterSessionHoldsDevice({ status: 'COMPLETED' })).toBe(true);
    expect(counterSessionHoldsDevice({ status: 'COMPLETED', collectedAt: undefined })).toBe(true);
  });

  it('受け取り済みなら終わっている', () => {
    expect(counterSessionHoldsDevice({ status: 'COMPLETED', collectedAt: '2026-09-19T01:00:00' })).toBe(false);
  });

  it('陽性対照: 走っている受付・中断中の受付は占めている', () => {
    expect(counterSessionHoldsDevice({ status: 'IN_PROGRESS' })).toBe(true);
    expect(counterSessionHoldsDevice({ status: 'SUSPENDED' })).toBe(true);
    expect(counterSessionHoldsDevice({ status: 'PENDING' })).toBe(true);
  });

  it('受付がそもそも無ければ占めていない', () => {
    expect(counterSessionHoldsDevice(null)).toBe(false);
    expect(counterSessionHoldsDevice(undefined)).toBe(false);
  });

  it('知らない状態は「占めている」側へ倒す（勝手に前の申告を捨てない）', () => {
    expect(counterSessionHoldsDevice({ status: 'WHAT' as never })).toBe(true);
  });
});

describe('🔴 「渡す」釦の active は純関数を通す（接線を固定する）', () => {
  it('SlipForm は counterSessionHoldsDevice を通して「占めているか」を決める', () => {
    expect(slipFormSource).toContain('counterSessionHoldsDevice(s)');
    expect(slipFormSource).toContain('holdsDevice');
  });

  it('🔴 `active: counterSession != null` で終わる形が復活したら赤にする', () => {
    // 本番で詰まった形そのもの（作廃した受付でも釦が永久に灰色）。
    // ⚠️ `!= null &&` と続く現行の形は撞たない —— 式が<b>そこで終わっている</b>物だけを捕る
    expect(slipFormSource).not.toMatch(/active:\s*counterSession\s*!=\s*null\s*,/);
  });

  it('陽性対照: active を渡している呼び出し自体は在る（守衛が「無い」を数えているだけではない）', () => {
    expect(slipFormSource).toMatch(/active:\s*\w/);
  });
});

describe('🔴 署名が届いたら受け取れる（大王裁定 2026-09-20「签名一到就允许收下」）', () => {
  it('署名前は「お客様が入力しています」で、受け取る釦は出ない', () => {
    const face = resolveCounterStripFace(session({ status: 'IN_PROGRESS' }))!;
    expect(face.canCollect).toBe(false);
    expect(face.titleKey).toBe('counterStrip.waiting');
  });

  /**
   * 🔴 並べ替え（署名 → 明細）で COMPLETED は「客が明細まで確かめたとき」しか来なくなった。
   * 明細を送るのは係員なので、送られないまま客が帰るとこの単は永久に受け取れない ——
   * 証件の写しも署名も伝票へ移らない。
   */
  it('署名が届いたら、明細の確認を待たずに受け取れる', () => {
    const face = resolveCounterStripFace(
      session({ status: 'IN_PROGRESS', signedAt: '2026-09-20T09:00:00' }))!;
    expect(face.canCollect).toBe(true);
    expect(face.titleKey).toBe('counterStrip.signedWaitingDetails');
    // 受付はまだ生きているので、中断も取消も引き続きできる
    expect(face.canSuspend).toBe(true);
    expect(face.canPushDetails).toBe(true);
  });

  it('署名で自動収下した後（IN_PROGRESS・collectedAt）は「已收下」と言い、もう受け取れない（明細確認はまだ続く）', () => {
    const face = resolveCounterStripFace(
      session({ status: 'IN_PROGRESS', signedAt: '2026-10-07T09:00:00', collectedAt: '2026-10-07T09:00:02' }))!;
    expect(face.titleKey).toBe('counterStrip.collectedWaitingDetails');
    expect(face.canCollect).toBe(false);
    expect(face.canCancel).toBe(true);
  });

  it('受け取り済みなら二度は出さない', () => {
    const face = resolveCounterStripFace(session({
      status: 'IN_PROGRESS', signedAt: '2026-09-20T09:00:00', collectedAt: '2026-09-20T09:01:00' }))!;
    expect(face.canCollect).toBe(false);
  });
});

describe('🔴 受け取った受付は iPad を押さえない（2026-09-20 の並べ替え）', () => {
  it('署名だけで受け取った便（IN_PROGRESS のまま収下）は、次の客へ渡せる', () => {
    // 陽性対照: 受け取る前は押さえている
    expect(counterSessionHoldsDevice({ status: 'IN_PROGRESS', collectedAt: undefined })).toBe(true);
    expect(counterSessionHoldsDevice({ status: 'IN_PROGRESS', collectedAt: '2026-09-20T09:00:00' }))
      .toBe(false);
  });

  it('中断中でも受け取ってあれば手を離す', () => {
    expect(counterSessionHoldsDevice({ status: 'SUSPENDED', collectedAt: '2026-09-20T09:00:00' }))
      .toBe(false);
  });
});

describe('counterSignatureStranded —— 署名が伝票に載らないまま刷られようとしている', () => {
  const signed = { status: 'COMPLETED' as const, signedAt: '2026-09-19T10:19:00' };

  it('🔴 署名済み・未収下・伝票保存済み ＝ 言わなければならない（生産で 10 件中 4 件）', () => {
    expect(counterSignatureStranded(signed, 60901)).toBe(true);
  });

  it('収下していれば結ばれているので言わない', () => {
    expect(counterSignatureStranded({ ...signed, collectedAt: '2026-09-19T10:20:00' }, 60901)).toBe(false);
  });

  it('伝票がまだ無ければ言わない（失われるのは保存した後）', () => {
    expect(counterSignatureStranded(signed, null)).toBe(false);
    expect(counterSignatureStranded(signed, 0)).toBe(false);
    expect(counterSignatureStranded(signed, Number.NaN)).toBe(false);
  });

  it('署名が無ければ失う物が無い', () => {
    expect(counterSignatureStranded({ status: 'COMPLETED' }, 60901)).toBe(false);
  });

  /**
   * 🔴 2026-09-20 の並べ替えで<b>逆になった</b>。署名は明細より先に済むので、
   * 「客が明細を見ている最中（IN_PROGRESS）に操作員が伝票を保存して刷る」が普通に起きる。
   * そこで黙ると、いちばん起きやすい形で署名を落とす。
   */
  it('署名が届いていれば、客がまだ明細を見ている最中でも言う', () => {
    for (const status of ['IN_PROGRESS', 'SUSPENDED', 'PENDING'] as const) {
      expect(counterSignatureStranded({ status, signedAt: signed.signedAt }, 60901), status).toBe(true);
    }
  });

  it('署名がまだ無いうちは言わない（失う物が無い）', () => {
    for (const status of ['IN_PROGRESS', 'SUSPENDED', 'PENDING'] as const) {
      expect(counterSignatureStranded({ status, signedAt: undefined }, 60901), status).toBe(false);
    }
  });

  it('受付が無ければ言わない', () => {
    expect(counterSignatureStranded(null, 60901)).toBe(false);
  });
});

describe('🔴 接線: 帯は伝票の存在を親から受ける', () => {
  it('SlipForm が savedSlipId を渡している', () => {
    expect(slipFormSource).toContain('savedSlipId={tab.savedSlipId}');
  });
});

describe('伝票が済んだ（BOARD #40）', async () => {
  const { counterSlipFinished, counterStripActions, resolveCounterEntry } = await import('./counterStrip');
  it('印刷済・記入済・売鉄済・作廃は済み／保存しただけは済んでいない（保存が先で iPad が後もある）', () => {
    for (const s of ['printed', 'confirmed', 'saleConfirmed', 'saleUnconfirmed', 'void'] as const) expect(counterSlipFinished(s)).toBe(true);
    for (const s of ['empty', 'partial', 'saved', 'modified', 'ready'] as const) expect(counterSlipFinished(s)).toBe(false);
  });
  it('済んだら「閉じる」「身分証が出せない」を引っ込める', () => {
    expect(counterStripActions({ canDismiss: true, idExitAvailable: true, slipFinished: true }))
      .toEqual({ showDismiss: false, showIdExit: false });
    expect(counterStripActions({ canDismiss: true, idExitAvailable: true, slipFinished: false }))
      .toEqual({ showDismiss: true, showIdExit: true });
  });
  it('終わった受付（取消・期限切れ・受け取り済み）は「身分証が出せない」を出さない。NOT_ME の取消だけ出口を残す（Q-20261006-08）', () => {
    const open = { canDismiss: true, idExitAvailable: true, slipFinished: false };
    expect(counterStripActions({ ...open, status: 'IN_PROGRESS' }).showIdExit).toBe(true);
    expect(counterStripActions({ ...open, status: 'CANCELLED', cancelReason: 'OPERATOR' }).showIdExit).toBe(false);
    expect(counterStripActions({ ...open, status: 'CANCELLED', cancelReason: null }).showIdExit).toBe(false);
    expect(counterStripActions({ ...open, status: 'CANCELLED', cancelReason: 'NOT_ME' }).showIdExit).toBe(true);
    expect(counterStripActions({ ...open, status: 'EXPIRED' }).showIdExit).toBe(false);
    expect(counterStripActions({ ...open, status: 'COMPLETED', collected: true }).showIdExit).toBe(false);
    expect(counterStripActions({ ...open, status: 'COMPLETED', collected: false }).showIdExit).toBe(true);
    // 「閉じる」は終わった受付でも従来どおり
    expect(counterStripActions({ ...open, status: 'CANCELLED', cancelReason: 'OPERATOR' }).showDismiss).toBe(true);
  });
  it('済んだ伝票は「iPad へ渡す」を灰色にして理由を言う（消さない）', () => {
    const r = resolveCounterEntry({ deviceChosen: true, slipFinished: true, deviceReadiness: 'READY' });
    expect(r).toEqual({ ready: false, hintKey: 'counterHandoff.slipFinishedHint', labelKey: 'counterHandoff.send', testMode: false });
    expect(resolveCounterEntry({ deviceChosen: true, slipFinished: false, deviceReadiness: 'READY' }).ready).toBe(true);
  });
});

describe('「明細を送る」の見せ方（Q-20260926-21）', async () => {
  const { pushDetailsEmphasis, sentDetailsRevision, formatWaited, PUSH_DETAILS_WAIT_MS } = await import('./counterStrip');
  const base = { gateReady: true, sentRevision: null as string | null, currentRevision: 'r1', customerOnDetailsSince: null as number | null, now: 100_000 };
  it('送れないうちは blocked（従来の灰色）', () => {
    expect(pushDetailsEmphasis({ ...base, gateReady: false, customerOnDetailsSince: 0 }).state).toBe('blocked');
  });
  it('送れる・まだ送っていない → ready', () => {
    expect(pushDetailsEmphasis(base).state).toBe('ready');
  });
  it('客が明細の頁で 15 秒待ったら waiting（14.9 秒はまだ ready）', () => {
    expect(pushDetailsEmphasis({ ...base, customerOnDetailsSince: base.now - (PUSH_DETAILS_WAIT_MS - 100) }).state).toBe('ready');
    const w = pushDetailsEmphasis({ ...base, customerOnDetailsSince: base.now - 25_000 });
    expect(w).toEqual({ state: 'waiting', waitedMs: 25_000 });
    expect(formatWaited(w.waitedMs)).toBe('0:25');
    expect(formatWaited(125_000)).toBe('2:05');
  });
  it('いまの明細を送ってあれば sent（客が待っていても）・直したら changed（橙の「もう一度送る」・大王 2026-09-27）', () => {
    expect(pushDetailsEmphasis({ ...base, sentRevision: 'r1', customerOnDetailsSince: 0 }).state).toBe('sent');
    expect(pushDetailsEmphasis({ ...base, sentRevision: 'r0' }).state).toBe('changed');
    expect(pushDetailsEmphasis({ ...base, sentRevision: null }).state).toBe('ready');
  });

  it('🔴 送った印は後端の details.rev を先に読む・無ければこの画面で送った印', () => {
    expect(sentDetailsRevision({ details: { rev: 'srv' } }, 'here')).toBe('srv');
    expect(sentDetailsRevision({ details: {} }, 'here')).toBe('here');
    expect(sentDetailsRevision(null, null)).toBeNull();
  });
});

describe('counterSessionCustomerOnDevice —— 客が OCR に居る間は「OCR へ渡す」を灰色に（大王 2026-10-15）', () => {
  const SIGNED = '2026-10-15T10:00:00';
  // 受付の各段: 交出 → 証件 → 確認 → 署名 → 明細 → 送信 → PC 収下の前後（買取は署名で自動収下・販売は収下しない）
  it.each([
    ['交出直後（PENDING）', { status: 'PENDING' }],
    ['証明書・確認・署名中（IN_PROGRESS・未収下）', { status: 'IN_PROGRESS' }],
    ['🔴 署名後に自動収下・客は明細を確認中（IN_PROGRESS・収下済み）', { status: 'IN_PROGRESS', collectedAt: SIGNED }],
    ['🔴 収下済みで交出直後に戻った（PENDING・収下済み）', { status: 'PENDING', collectedAt: SIGNED }],
    ['客が送信したが PC がまだ受け取っていない（COMPLETED・未収下）', { status: 'COMPLETED' }],
    ['一時中断（SUSPENDED）', { status: 'SUSPENDED' }],
  ] as const)('%s → 灰色', (_label, session) => {
    expect(counterSessionCustomerOnDevice(session)).toBe(true);
  });

  it.each([
    ['客が送信し PC が受け取った（COMPLETED・収下済み）', { status: 'COMPLETED', collectedAt: SIGNED }],
    ['取消（CANCELLED）—— 取消後にもう一度渡せる（大王 2026-09-19）', { status: 'CANCELLED' }],
    ['期限切れ（EXPIRED）', { status: 'EXPIRED' }],
    ['受付が無い', null],
  ] as const)('%s → 渡せる', (_label, session) => {
    expect(counterSessionCustomerOnDevice(session)).toBe(false);
  });

  it('端末を譲れるかの判断（counterSessionHoldsDevice・後端と同じ口径）は変えない —— 次の客は別の伝票から渡せる', () => {
    expect(counterSessionHoldsDevice({ status: 'IN_PROGRESS', collectedAt: SIGNED })).toBe(false);
  });
});

describe('確認した時刻 HH:MM（釦の 2 段目）', () => {
  it('時区なしの日本時刻はその字を読む・時区つきは東京へ・読めなければ作らない', async () => {
    const { confirmedClock } = await import('./counterStrip');
    expect(confirmedClock('2026-09-27T10:05:59')).toBe('10:05');
    expect(confirmedClock('2026-09-27T10:05:59.123')).toBe('10:05');
    expect(confirmedClock('2026-09-27T01:05:00Z')).toBe('10:05');
    expect(confirmedClock('x')).toBeNull();
    expect(confirmedClock(undefined)).toBeNull();
  });
});

describe('sameDetailsReceipt（客の確認の読み直しで描き直すか・性能体検 #2）', () => {
  const base = { id: 's', slipId: 77, status: 'IN_PROGRESS', detailsConfirmedAt: null,
    details: { rev: 'r1', confirmedRev: null, total: 1000, confirmedTotal: null } };
  it('中身が同じなら別のオブジェクトでも同じ', () => {
    expect(sameDetailsReceipt(base, structuredClone(base))).toBe(true);
    expect(sameDetailsReceipt(null, null)).toBe(true);
  });
  it('🔴 rev が同じでも、客が確認した（状態・確認時刻・確認した rev が変わった）なら違う', () => {
    expect(sameDetailsReceipt(base, { ...base, status: 'COMPLETED', detailsConfirmedAt: 't',
      details: { ...base.details, confirmedRev: 'r1', confirmedTotal: 1000 } })).toBe(false);
    expect(sameDetailsReceipt(base, { ...base, detailsConfirmedAt: 't' })).toBe(false);
  });
  it('伝票・受付・明細が変われば違う・片方だけ null も違う', () => {
    expect(sameDetailsReceipt(base, { ...base, slipId: 78 })).toBe(false);
    expect(sameDetailsReceipt(base, { ...base, id: 't' })).toBe(false);
    expect(sameDetailsReceipt(base, { ...base, details: { ...base.details, rev: 'r2' } })).toBe(false);
    expect(sameDetailsReceipt(base, null)).toBe(false);
    expect(sameDetailsReceipt(null, base)).toBe(false);
  });
});

describe('明細の撤回（大王 2026-11-25「D 确认前随时撤回（推荐）」）', async () => {
  const { canWithdrawCounterDetails, counterPrintedPaperStale, sentDetailsRevision } = await import('./counterStrip');
  const s = (details: CounterSession['details'], status: CounterSession['status'] = 'IN_PROGRESS') => ({ status, details });

  it('送ってあり、客がまだ確定していない間だけ撤回できる', () => {
    expect(canWithdrawCounterDetails(s({ rev: 'r1', total: 1000 }))).toBe(true);
    expect(canWithdrawCounterDetails(s({ rev: 'r1', total: 1000 }, 'PENDING'))).toBe(true);
    // 客が確定した版
    expect(canWithdrawCounterDetails(s({ rev: 'r1', total: 1000, confirmedRev: 'r1', confirmedTotal: 1000 }))).toBe(false);
    // 確定の後に直して送った版（新しい版はまだ確定していない）
    expect(canWithdrawCounterDetails(s({ rev: 'r2', total: 1200, confirmedRev: 'r1', confirmedTotal: 1000 }))).toBe(true);
    // 金額だけ変わった同じ版も未確定
    expect(canWithdrawCounterDetails(s({ rev: 'r1', total: 1200, confirmedRev: 'r1', confirmedTotal: 1000 }))).toBe(true);
    // まだ送っていない・撤回済み
    expect(canWithdrawCounterDetails(s({}))).toBe(false);
    expect(canWithdrawCounterDetails(s({ withdrawnRev: 'r1' }))).toBe(false);
    // 終わった受付
    expect(canWithdrawCounterDetails(s({ rev: 'r1' }, 'COMPLETED'))).toBe(false);
    expect(canWithdrawCounterDetails(s({ rev: 'r1' }, 'EXPIRED'))).toBe(false);
    expect(canWithdrawCounterDetails(null)).toBe(false);
  });

  it('刷った紙が古くなったら「破棄」を出す: 撤回中・別の版を送った後。刷り直したら消える', () => {
    expect(counterPrintedPaperStale({ printedRev: 'r1', withdrawnRev: 'r1' })).toBe(true);
    expect(counterPrintedPaperStale({ printedRev: 'r1', rev: 'r2' })).toBe(true);
    // 口頭の確認で撤回を終えた後も、刷り直すまでは前の紙を破棄と言う
    expect(counterPrintedPaperStale({ printedRev: 'r1', confirmedRev: '' })).toBe(true);
    expect(counterPrintedPaperStale({ printedRev: 'r2', rev: 'r2' })).toBe(false);
    expect(counterPrintedPaperStale({ printedRev: 'r1', rev: 'r1' })).toBe(false);
    // 刷っていなければ撤回しても紙の話はしない
    expect(counterPrintedPaperStale({ withdrawnRev: 'r1' })).toBe(false);
    expect(counterPrintedPaperStale(null)).toBe(false);
  });

  it('この画面で送った印が撤回された版なら「送信済み」と言わない（別の PC が撤回した時も）', () => {
    expect(sentDetailsRevision({ details: { withdrawnRev: 'r1' } }, 'r1')).toBeNull();
    expect(sentDetailsRevision({ details: { withdrawnRev: 'r1' } }, 'r2')).toBe('r2');
    expect(sentDetailsRevision({ details: { rev: 'r2', withdrawnRev: 'r1' } }, 'r1')).toBe('r2');
  });
});
