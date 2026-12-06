import { describe, it, expect, vi, beforeEach } from 'vitest';

const upload = vi.fn();
const testScan = vi.fn();
const fetchCurrent = vi.fn();
vi.mock('../api/counterAgent', () => ({
  uploadCounterIdDocument: (...a: unknown[]) => upload(...a),
  postCounterTestScan: (...a: unknown[]) => testScan(...a),
  fetchCurrentCounterSession: (...a: unknown[]) => fetchCurrent(...a),
}));

const { readIdDocument, isTerminalReading, readingIsEmpty, READING_TIMEOUT_MS } =
  await import('./counterIdDocument');

const reading = (status: string, name: string | null = null, address: string | null = null) =>
  ({ status, name, address, intakeId: 1 });
const session = (status: string, name: string | null = null, address: string | null = null) =>
  ({ session: { id: 's1' }, ended: null, idDocument: reading(status, name, address) });

/** 時計を進める偽の sleep。実時間を待たない */
function fakeClock() {
  let t = 0;
  return { now: () => t, sleep: async (ms: number) => { t += ms; } };
}

beforeEach(() => { upload.mockReset(); testScan.mockReset(); fetchCurrent.mockReset(); upload.mockResolvedValue({ intakeId: 1, status: 'PENDING' }); testScan.mockResolvedValue({ intakeId: 1, status: 'DONE' }); });

describe('読み取りの終わりの見分け', () => {
  it('DONE / FAILED / SKIPPED は終わり', () => {
    expect(isTerminalReading('DONE')).toBe(true);
    expect(isTerminalReading('FAILED')).toBe(true);
    expect(isTerminalReading('SKIPPED')).toBe(true);
  });

  it('🔴 NONE と PENDING は終わりではない（NONE を終わりにすると、上げた直後に諦める）', () => {
    expect(isTerminalReading('NONE')).toBe(false);
    expect(isTerminalReading('PENDING')).toBe(false);
    expect(isTerminalReading(null)).toBe(false);
  });

  it('🔴 DONE でも空のことは在る（片面だけ読めた等）', () => {
    expect(readingIsEmpty(reading('DONE'))).toBe(true);
    expect(readingIsEmpty(reading('DONE', '架空 太郎'))).toBe(false);
  });
});

describe('上げて、読めるまで待つ', () => {
  it('画像を 1 回だけ上げる（巡回のたびに上げ直さない）', async () => {
    fetchCurrent.mockResolvedValue(session('DONE', '架空 太郎', '架空県架空市 1-2-3'));
    const c = fakeClock();
    await readIdDocument({ sessionId: 's1', imageBase64: 'AAA', ...c });
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it('DONE になったら、その氏名と住所を返す', async () => {
    fetchCurrent
      .mockResolvedValueOnce(session('PENDING'))
      .mockResolvedValueOnce(session('DONE', '架空 太郎', '架空県架空市 1-2-3'));
    const c = fakeClock();
    const r = await readIdDocument({ sessionId: 's1', imageBase64: 'AAA', ...c });
    expect(r.status).toBe('DONE');
    expect(r.name).toBe('架空 太郎');
    expect(fetchCurrent).toHaveBeenCalledTimes(2);
  });

  it('再走査で前の DONE を拾わず、新しい intakeId の DONE だけ返す', async () => {
    upload.mockResolvedValue({ intakeId: 2, status: 'PENDING' });
    fetchCurrent
      .mockResolvedValueOnce(session('DONE', '前の客', '前の住所'))
      .mockResolvedValueOnce({ ...session('DONE', '新しい客', '新しい住所'),
        idDocument: { status: 'DONE', name: '新しい客', address: '新しい住所', intakeId: 2 } });
    const ids: number[] = [];
    const r = await readIdDocument({ sessionId: 's1', imageBase64: 'AAA',
      onUploaded: (id) => ids.push(id), ...fakeClock() });
    expect(ids).toEqual([2]);
    expect(r.name).toBe('新しい客');
    expect(fetchCurrent).toHaveBeenCalledTimes(2);
  });

  it('🔴 途中の通信失敗で諦めない（Wi-Fi が一瞬切れただけで置き直させない）', async () => {
    fetchCurrent
      .mockRejectedValueOnce(new Error('network'))
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce(session('DONE', '架空 太郎'));
    const c = fakeClock();
    const r = await readIdDocument({ sessionId: 's1', imageBase64: 'AAA', ...c });
    expect(r.status).toBe('DONE');
  });

  it('🔴 時間切れでも「失敗」とは言わない —— まだ走っているかもしれない', async () => {
    fetchCurrent.mockResolvedValue(session('PENDING'));
    const c = fakeClock();
    const r = await readIdDocument({ sessionId: 's1', imageBase64: 'AAA', ...c });
    expect(r.status).toBe('PENDING');
    expect(c.now()).toBeGreaterThanOrEqual(READING_TIMEOUT_MS);
  });

  it('FAILED も終わりとして返す（段 5 へ倒すのは画面側の仕事）', async () => {
    fetchCurrent.mockResolvedValue(session('FAILED'));
    const c = fakeClock();
    const r = await readIdDocument({ sessionId: 's1', imageBase64: 'AAA', ...c });
    expect(r.status).toBe('FAILED');
    expect(fetchCurrent).toHaveBeenCalledTimes(1);
  });

  it('取消されたら巡回をやめる（客が居なくなった後も叩き続けない）', async () => {
    fetchCurrent.mockResolvedValue(session('PENDING'));
    const ctrl = new AbortController();
    const c = fakeClock();
    const sleep = async (ms: number) => { await c.sleep(ms); ctrl.abort(); };
    const r = await readIdDocument({ sessionId: 's1', imageBase64: 'AAA', now: c.now, sleep, signal: ctrl.signal });
    expect(r.status).toBe('PENDING');
    expect(fetchCurrent).not.toHaveBeenCalled();
  });

  it('巡回のたびに画面へ状態を知らせる', async () => {
    fetchCurrent
      .mockResolvedValueOnce(session('PENDING'))
      .mockResolvedValueOnce(session('DONE', '架空 太郎'));
    const seen: string[] = [];
    const c = fakeClock();
    await readIdDocument({ sessionId: 's1', imageBase64: 'AAA', onStatus: (s) => seen.push(s), ...c });
    expect(seen).toEqual(['PENDING', 'PENDING', 'DONE']);
  });
});

it('capture-time source context is sent unchanged; a late upload cannot adopt a newer source',async()=>{
 fetchCurrent.mockResolvedValue(session('DONE','合成 新人','合成住所'));
 const sourceContext={intakeId:99,sourceVersion:'b'.repeat(64),accountSelectionVersion:'account-1',vehicleVersion:'vehicle-1',testMode:false};
 await readIdDocument({sessionId:'s1',imageBase64:'AAA',...{sourceContext},...fakeClock()});
 expect(upload.mock.calls[0][0].sourceContext).toEqual(sourceContext);
});

describe('capture server source before clearing the scan face',()=>{
 it('initial scan has an explicit empty source and no made-up domain',async()=>{
  const {captureCounterDocumentSource}=await import('./counterIdDocument');
  expect(captureCounterDocumentSource('{}',null)).toEqual({intakeId:0,sourceVersion:null,accountSelectionVersion:null,vehicleVersion:null});
 });
 it('ordinary rescan uses displayed intake and image digest',async()=>{
  const {captureCounterDocumentSource}=await import('./counterIdDocument');
  expect(captureCounterDocumentSource('{}',{...reading('DONE'),intakeId:7,intakeSha256:'a'.repeat(64)})).toMatchObject({intakeId:7,sourceVersion:'a'.repeat(64)});
 });
 it('stored adoption uses copied version and exact account/vehicle/domain',async()=>{
  const {captureCounterDocumentSource}=await import('./counterIdDocument');
  const display=JSON.stringify({transactionProfileSeed:{accountSelectionVersion:'account',vehicleVersion:'vehicle'},
   storedFrontAdoption:{newIntakeId:99,newIntakeVersion:'copy-version',reusedStoredDocument:true,scannedToday:false,testMode:true}});
  expect(captureCounterDocumentSource(display,{...reading('DONE'),intakeId:1})).toEqual({intakeId:99,sourceVersion:'copy-version',accountSelectionVersion:'account',vehicleVersion:'vehicle',testMode:true});
 });
});


describe('server receipt domain after stored proof has been replaced',()=>{
 it.each([false,true])('server receipt domain %s survives no-proof capture and reaches the upload unchanged',async testMode=>{
  const {captureCounterDocumentSource}=await import('./counterIdDocument');
  const display=JSON.stringify({storedFrontSourceContextRequired:true,transactionProfileSeed:{accountSelectionVersion:'account-current',vehicleVersion:'vehicle-current'}});
  const current={...reading('DONE'),intakeId:102,intakeSha256:'c'.repeat(64)};
  const context=captureCounterDocumentSource(display,current,testMode);
  expect(context).toEqual({intakeId:102,sourceVersion:'c'.repeat(64),accountSelectionVersion:'account-current',vehicleVersion:'vehicle-current',testMode});
  fetchCurrent.mockResolvedValue(session('DONE','合成 太郎','合成住所'));
  await readIdDocument({sessionId:'s1',imageBase64:'AAA',sourceContext:context,...fakeClock()});
  expect(upload.mock.calls[0][0].sourceContext).toEqual(context);
 });
});

it('unknown server domain is not guessed from sticky flag or a truthy string',async()=>{
 const {captureCounterDocumentSource}=await import('./counterIdDocument');
 const display=JSON.stringify({storedFrontSourceContextRequired:true,testMode:true});
 for(const domain of [undefined,null,'TEST' as unknown as boolean])
  expect(captureCounterDocumentSource(display,reading('DONE'),domain)).not.toHaveProperty('testMode');
});
it.each([false,true])('current authoritative receipt domain %s takes precedence over a historical proof value',async testMode=>{
 const {captureCounterDocumentSource}=await import('./counterIdDocument');
 const display=JSON.stringify({storedFrontAdoption:{newIntakeId:99,newIntakeVersion:'copy-version',reusedStoredDocument:true,testMode:!testMode}});
 expect(captureCounterDocumentSource(display,null,testMode)).toMatchObject({intakeId:99,sourceVersion:'copy-version',testMode});
});

describe('模擬スキャン（テスト用受付コードの受付だけ・Q 暫缓項）', () => {
  it('testScan では画像を上げず、模擬スキャンの端点を呼び、あとは同じ巡回で読み取りを受け取る', async () => {
    fetchCurrent.mockResolvedValue(session('DONE', '田中 太郎', '架空県テスト市一番町1-2-3'));
    const c = fakeClock();
    const uploaded = vi.fn();
    const r = await readIdDocument({ sessionId: 's1', imageBase64: '', testScan: true, onUploaded: uploaded, ...c });
    expect(testScan).toHaveBeenCalledExactlyOnceWith('s1', 'NEW');
    expect(upload).not.toHaveBeenCalled();
    expect(uploaded).toHaveBeenCalledWith(1);
    expect(r).toMatchObject({ status: 'DONE', name: '田中 太郎' });
  });
  it('testScan でないときは従来どおり上げる（模擬の端点を呼ばない）', async () => {
    fetchCurrent.mockResolvedValue(session('DONE', '架空 太郎', '住所'));
    await readIdDocument({ sessionId: 's1', imageBase64: 'AAA', ...fakeClock() });
    expect(upload).toHaveBeenCalledTimes(1);
    expect(testScan).not.toHaveBeenCalled();
  });
});
