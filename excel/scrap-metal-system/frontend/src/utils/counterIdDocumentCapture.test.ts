import { describe, it, expect } from 'vitest';
import { decideOnDeviceChange, needsPermissionProbe, pickScannerCamera, pxPerMm, MIN_PX_PER_MM } from './counterIdDocumentCapture';

const cam = (label: string, id = label): MediaDeviceInfo =>
  ({ kind: 'videoinput', label, deviceId: id, groupId: 'g', toJSON: () => ({}) }) as MediaDeviceInfo;
const mic = (label: string): MediaDeviceInfo =>
  ({ kind: 'audioinput', label, deviceId: label, groupId: 'g', toJSON: () => ({}) }) as MediaDeviceInfo;

describe('台の上を映しているカメラを選ぶ（便6）', () => {
  it('🔴 名前に CZUR が在ればそれを選ぶ（大王の実機で「CZUR Fancy」と出た）', () => {
    const picked = pickScannerCamera([
      cam('Front Camera'), cam('Back Camera'), cam('CZUR Fancy'),
    ]);
    expect(picked?.label).toBe('CZUR Fancy');
  });

  it('マイクは候補にしない', () => {
    expect(pickScannerCamera([mic('CZUR Fancy microphone')])).toBeNull();
  });

  it('名前が無名の外付けでも、内蔵と名乗っていなければ選ぶ', () => {
    const picked = pickScannerCamera([cam('前面カメラ'), cam('USB2.0 Camera')]);
    expect(picked?.label).toBe('USB2.0 Camera');
  });

  it('🔴 内蔵しか無ければ null —— 黙って開くと客の顔が映る', () => {
    expect(pickScannerCamera([cam('Front Camera'), cam('背面カメラ')])).toBeNull();
  });

  it('ラベルが空（権限を取る前）でも落ちず、勝手に選ばない', () => {
    expect(pickScannerCamera([cam(''), cam('')])).toBeNull();
  });

  it('カメラが 1 台も無ければ null', () => {
    expect(pickScannerCamera([])).toBeNull();
  });
});

/** iPadOS 17+ の Safari は getCapabilities() を持つ。内蔵は facingMode を名乗り、外付け（UVC）は名乗らない */
const camWith = (label: string, facingMode: string[] | null, id = label): MediaDeviceInfo =>
  ({ kind: 'videoinput', label, deviceId: id, groupId: 'g', toJSON: () => ({}),
    getCapabilities: () => (facingMode === null ? {} : { width: { max: 1920 }, facingMode }),
  }) as unknown as MediaDeviceInfo;

/* 🔴 Q-20260925-01: 系統言語が中文の iPad では内蔵が「前置相机／后置相机」と名乗る
   （2026-09-24 実機 camera-devices.json）。語表が日英だけで、CZUR が抜けると前面カメラを開き、客の顔が映った。 */
describe('内蔵カメラを表示言語に頼らず見分ける（Q-20260925-01）', () => {
  it.each([
    ['中文（簡体・実機の名前そのまま）', ['前置相机', '后置相机']],
    ['中文（繁体）', ['前置相機', '後置相機']],
    ['韓国語', ['전면 카메라', '후면 카메라']],
    ['日本語（陽性対照）', ['前面カメラ', '背面カメラ']],
    ['英語（陽性対照）', ['Front Camera', 'Back Camera']],
    ['Mac（中文）', ['MacBook Pro的相机']],
    ['Mac（英語）', ['FaceTime HD Camera']],
  ])('%s で内蔵しか無ければ null', (_, labels) => {
    expect(pickScannerCamera(labels.map((l) => cam(l)))).toBeNull();
  });

  it('🔴 語表に無い言語でも、facingMode を名乗る内蔵は選ばない（表示言語に頼らない判断）', () => {
    expect(pickScannerCamera([camWith('กล้องหน้า', ['user']), camWith('กล้องหลัง', ['environment'])])).toBeNull();
  });

  it('反対対照: 外付けは facingMode を名乗らないので、名前に手掛かりが無くても選ぶ', () => {
    const picked = pickScannerCamera([
      camWith('กล้องหน้า', ['user']), camWith('กล้องหลัง', ['environment']), camWith('Document Camera X1', []),
    ]);
    expect(picked?.label).toBe('Document Camera X1');
  });

  it('反対対照: 中文の iPad に CZUR が挿さっていれば CZUR を選ぶ（実機の 3 台そのまま）', () => {
    expect(pickScannerCamera([cam('前置相机'), cam('后置相机'), cam('CZUR Fancy')])?.label).toBe('CZUR Fancy');
    expect(pickScannerCamera([
      camWith('前置相机', ['user']), camWith('后置相机', ['environment']), camWith('CZUR Fancy', []),
    ])?.label).toBe('CZUR Fancy');
  });

  /* 🔴 2026-09-25 大王の MacBook に CZUR Fancy を挿して Safari 27.2 で実測: どのカメラも能力は読めるのに
     facingMode を 1 つも名乗らなかった（内蔵も含む）。「向きが無い＝外付け」と読むと、CZUR を抜いた瞬間に
     内蔵カメラを開く。向きを名乗ったときだけ内蔵と決め、名乗らなければ名前で判断する。 */
  const macSafari = (label: string) => camWith(label, []);
  it('Mac Safari 実測: どれも向きを名乗らなくても CZUR を選ぶ', () => {
    expect(pickScannerCamera(['MacBook Pro的相机', 'CZUR Fancy', '“熊哥”的相机'].map(macSafari))?.label).toBe('CZUR Fancy');
  });

  it('🔴 Mac Safari 実測: CZUR を抜いたら内蔵を開かない（向きが無いことを外付けの証拠にしない）', () => {
    expect(pickScannerCamera([macSafari('MacBook Pro的相机')])).toBeNull();
  });

  it('能力が読めない（空の {}・権限前）ときは名前で判断する —— 空を「外付け」と読まない', () => {
    expect(pickScannerCamera([camWith('前置相机', null), camWith('后置相机', null)])).toBeNull();
    expect(pickScannerCamera([camWith('前置相机', null), camWith('USB2.0 Camera', null)])?.label).toBe('USB2.0 Camera');
  });
});

describe('証明書が読める大きさか', () => {
  it('ID-1 の幅 85.6mm から px/mm を出す', () => {
    // 画面 1920px の 7 割を証件が占める ＝ 1344px / 85.6mm
    expect(pxPerMm(1920, 0.7)).toBeCloseTo(15.7, 1);
  });

  it('4K なら余裕で下限を超える', () => {
    expect(pxPerMm(3840, 0.7)).toBeGreaterThan(MIN_PX_PER_MM);
  });

  it('🔴 1280 で証明書が小さく写ると下限を割る（支臂を下げる判断の根拠）', () => {
    expect(pxPerMm(1280, 0.5)).toBeLessThan(MIN_PX_PER_MM);
  });

  it('壊れた入力で NaN や Infinity を返さない', () => {
    expect(pxPerMm(0, 0.7)).toBe(0);
    expect(pxPerMm(1920, 0)).toBe(0);
  });
});

describe('needsPermissionProbe —— probe（＝既定の内蔵を開く）を撃ってよいのは名無しのときだけ', () => {
  it('一覧が全部名無し（まだ許可が無い）なら撃つ', () => {
    expect(needsPermissionProbe([cam('', 'a'), cam('', 'b')])).toBe(true);
  });
  it('🔴 名前が読めていてスキャナが居ない（抜かれた）なら撃たない', () => {
    expect(needsPermissionProbe([cam('前置相机', 'front')])).toBe(false);
  });
  it('カメラが 1 台も無ければ撃たない', () => {
    expect(needsPermissionProbe([])).toBe(false);
  });
});

describe('decideOnDeviceChange —— 抜き差しの判断', () => {
  const czur = cam('CZUR Fancy', 'czur-1');
  const front = cam('前置相机', 'front');

  it('開いているスキャナが居れば KEEP', () => {
    expect(decideOnDeviceChange({ devices: [front, czur], openDeviceId: 'czur-1', streamLive: true }))
      .toBe('KEEP');
  });
  it('抜かれて内蔵しか居なければ RELEASE（内蔵へ倒さない）', () => {
    expect(decideOnDeviceChange({ devices: [front], openDeviceId: 'czur-1', streamLive: true }))
      .toBe('RELEASE');
  });
  it('挿し直された（新しい id）なら REOPEN', () => {
    expect(decideOnDeviceChange({ devices: [front, cam('CZUR Fancy', 'czur-2')], openDeviceId: null, streamLive: false }))
      .toBe('REOPEN');
  });
  it('id は居ても流が死んでいれば開き直す', () => {
    expect(decideOnDeviceChange({ devices: [front, czur], openDeviceId: 'czur-1', streamLive: false }))
      .toBe('REOPEN');
  });
});
