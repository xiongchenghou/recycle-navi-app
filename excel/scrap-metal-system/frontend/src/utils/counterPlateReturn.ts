/**
 * 客が iPad で直したナンバーを PC 側で受け取る判断（裁定 71-1・便 ④・2026-09-18）。
 *
 * <p>🔴 <b>JSX にも `SlipForm` の本体にも書かない。</b> `SlipForm.tsx` は 5,400 行あり、
 * ここに埋めると誰も守れない。受け取りの口は 1 か所（`onCollected`）で、
 * そこが呼ぶのはこのファイルの純関数だけ。</p>
 *
 * <h2>受け取りの原則</h2>
 * <ul>
 *   <li><b>客が触った枠だけ</b>が返って来る（iPad 側が触っていない枠は鍵ごと落とす）。
 *       返って来た枠＝客が自分の目で確かめた枠、として主档へ書いてよい。</li>
 *   <li><b>同じ値なら書きに行かない。</b>楽観ロックの往復と監査行が無駄に増えるだけ。</li>
 *   <li>🔴 <b>撞っても（409）印刷は止めない</b>（裁定 61-4 / §0.0）——
 *       入るものは入れ、撞ったものは操作員の待办へ。</li>
 * </ul>
 */

/** 客が直して返して来た三項。触っていない枠は `undefined`。 */
export interface CounterDeclaredPlate {
  region?: string;
  plateClass?: string;
  kana?: string;
}

/** いま伝票タブが持っている三項（＝主档から来た値、または操作員が打った値）。 */
export interface CurrentPlate {
  region?: string | null;
  plateClass?: string | null;
  kana?: string | null;
}

const clean = (v: unknown): string | undefined => {
  if (typeof v !== 'string') return undefined;
  const t = v.trim();
  return t === '' ? undefined : t;
};

/**
 * `submittedJson` から `declared` のナンバー三項を取り出す。
 *
 * <p>🔴 <b>壊れた JSON で落ちない。</b> ここで throw すると、客が署名まで終えたのに
 * 操作員の画面が白くなる —— 受け取り損ねたことにも誰も気付けない。読めなければ null。</p>
 *
 * <p>⚠️ 知らない鍵は<b>拾わない</b>。iPad 側が将来何を積んでも、
 * 主档へ書きに行くのはこの 3 つだけ。</p>
 */
export function parseCounterDeclaredPlate(submittedJson?: string | null): CounterDeclaredPlate | null {
  if (!submittedJson || !submittedJson.trim()) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(submittedJson);
  } catch {
    return null;
  }
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const declared = (raw as Record<string, unknown>)['declared'];
  if (declared == null || typeof declared !== 'object' || Array.isArray(declared)) return null;
  const d = declared as Record<string, unknown>;
  const out: CounterDeclaredPlate = {};
  const region = clean(d['plateRegion']);
  const plateClass = clean(d['plateClass']);
  const kana = clean(d['plateKana']);
  if (region !== undefined) out.region = region;
  if (plateClass !== undefined) out.plateClass = plateClass;
  if (kana !== undefined) out.kana = kana;
  return Object.keys(out).length === 0 ? null : out;
}

/** 主档へ何を書くか。`null` = 書きに行かない。 */
export interface PlateMasterWritePlan {
  /** 実際に変わる枠だけ（変わらない枠は入らない） */
  changed: CounterDeclaredPlate;
  /** 変わる枠が 1 つでもあるか */
  hasChange: boolean;
  /** 楽観ロックに載せる「こちらが見ていた値」。空文字は「無かった」を表す */
  expected: { expectedPlateRegion: string; expectedPlateClass: string; expectedPlateKana: string };
  /** 送る新値。触っていない枠は `undefined`（＝後端は触らない） */
  next: { plateRegion?: string; plateClass?: string; plateKana?: string };
}

/**
 * 返って来た値と手元の値を突き合わせ、主档へ書く分だけを組む。
 *
 * <p>⚠️ 後端 `PATCH /customers/{id}/plate-details` の口径は
 * <b>null = 触らない / 空文字 = 明示クリア</b>。客は空にする道を持たない（消す釦は
 * 面板に無く、選び直すことしか出来ない）ので、ここから空文字は出さない ——
 * <b>客の往復で主档の値が消えることは起きない</b>。</p>
 */
export function planPlateMasterWrite(
  declared: CounterDeclaredPlate | null,
  current: CurrentPlate
): PlateMasterWritePlan | null {
  if (!declared) return null;
  const cur = {
    region: (current.region ?? '').trim(),
    plateClass: (current.plateClass ?? '').trim(),
    kana: (current.kana ?? '').trim(),
  };
  const changed: CounterDeclaredPlate = {};
  if (declared.region !== undefined && declared.region !== cur.region) changed.region = declared.region;
  if (declared.plateClass !== undefined && declared.plateClass !== cur.plateClass) changed.plateClass = declared.plateClass;
  if (declared.kana !== undefined && declared.kana !== cur.kana) changed.kana = declared.kana;
  const hasChange = Object.keys(changed).length > 0;
  if (!hasChange) return null;
  return {
    changed,
    hasChange,
    expected: {
      expectedPlateRegion: cur.region,
      expectedPlateClass: cur.plateClass,
      expectedPlateKana: cur.kana,
    },
    next: {
      plateRegion: changed.region,
      plateClass: changed.plateClass,
      plateKana: changed.kana,
    },
  };
}

/**
 * 主档への書き込みが失敗したときに、操作員へ何と言うか。
 *
 * <p>🔴 <b>どの失敗でも印刷は止めない</b>（§0.0 / 裁定 61-4）。画面に出るのは
 * 「あとで直してください」という報せだけで、伝票の流れは 1 か所も塞がない。</p>
 *
 * <p>409 は<b>他人と同じ四項になった</b>（唯一索引 `uk_customer_plate_full`）か、
 * 別の操作で先に更新されたか。どちらも機械では決められないので操作員の待办へ回す。</p>
 */
export function plateWriteFailureKind(status?: number): 'conflict' | 'other' {
  return status === 409 ? 'conflict' : 'other';
}
