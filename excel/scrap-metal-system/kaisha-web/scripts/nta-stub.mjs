#!/usr/bin/env node
/**
 * 国税庁 Web-API の<b>ローカル桩</b>（開発・実測用。本番では使わない）。
 *
 * 後端の `app.nta.allowed-hosts` に 127.0.0.1/localhost が最初から入っているのは、
 * まさにこのための口。次の 2 つを環境変数で桩へ向けると、国税庁へ 1 バイトも出さずに
 * 画面・排隊・限流・Cookie の流れを最後まで通せる:
 *
 *   NTA_APP_ID=LOCALSTUB0001
 *   NTA_HOUJIN_BASE_URL=http://127.0.0.1:9911/4
 *   NTA_INVOICE_BASE_URL=http://127.0.0.1:9911/1
 *
 * 応答の形は仕様書の実物（法人番号 v4 = XML、公表 v1 = JSON、registratedNumber の綴りまで）。
 * 起動: node scripts/nta-stub.mjs [port]
 */
import { createServer } from 'node:http';

const PORT = Number(process.argv[2] ?? 9911);

/** 架空だが本物の形をした法人。名前の部分一致で返す。address（2桁/5桁）で絞る */
const CORPORATIONS = [
  { no: '3021001024127', name: '株式会社鈴木工業', kana: 'スズキコウギョウ', kind: '301', pref: '神奈川県', prefCode: '14', city: '平塚市', cityCode: '203', street: '田村５丁目１２番８号', post: '2540013', registered: true },
  { no: '1021003005719', name: '合同会社鈴木工業', kana: 'スズキコウギョウ', kind: '305', pref: '神奈川県', prefCode: '14', city: '相模原市中央区', cityCode: '152', street: '星が丘３丁目１３番２３号', post: '2520239', registered: false },
  { no: '1021003009645', name: '合同会社塩谷鈴木工業', kana: 'シオヤスズキコウギョウ', kind: '305', pref: '神奈川県', prefCode: '14', city: '厚木市', cityCode: '212', street: '三田堰端２５５４－１', post: '2430213', registered: true, expired: '2025-03-31' },
  { no: '6430002020402', name: 'ヤマイチ鈴木工業有限会社', kana: 'ヤマイチスズキコウギョウ', kind: '302', pref: '北海道', prefCode: '01', city: '札幌市白石区', cityCode: '104', street: '本通１６丁目北１０番８－１１０号', post: '0030026', registered: true },
  { no: '9010001000001', name: '仁和商事株式会社', kana: 'ニンワショウジ', kind: '301', pref: '東京都', prefCode: '13', city: '大田区', cityCode: '111', street: '蒲田５丁目１番１号', post: '1440052', registered: false },
  { no: '9021001000002', name: '株式会社山田商店', kana: 'ヤマダショウテン', kind: '301', pref: '神奈川県', prefCode: '14', city: '平塚市', cityCode: '203', street: '明石町１２－３', post: '2540801', registered: true },
  { no: '9021003000003', name: '有限会社山田商店', kana: 'ヤマダショウテン', kind: '302', pref: '神奈川県', prefCode: '14', city: '小田原市', cityCode: '206', street: '栄町４－５', post: '2500011', registered: true },
];

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function corporationsXml(list, total) {
  const items = list.map((c, i) => `  <corporation>
    <sequenceNumber>${i + 1}</sequenceNumber>
    <corporateNumber>${c.no}</corporateNumber>
    <process>01</process>
    <correct>0</correct>
    <updateDate>2026-08-01</updateDate>
    <changeDate>2020-04-01</changeDate>
    <name>${esc(c.name)}</name>
    <kind>${c.kind}</kind>
    <prefectureName>${esc(c.pref)}</prefectureName>
    <cityName>${esc(c.city)}</cityName>
    <streetNumber>${esc(c.street)}</streetNumber>
    <prefectureCode>${c.prefCode}</prefectureCode>
    <cityCode>${c.cityCode}</cityCode>
    <postCode>${c.post}</postCode>
    <closeDate></closeDate>
    <closeCause></closeCause>
    <latest>1</latest>
    <furigana>${esc(c.kana)}</furigana>
    <hihyoji>0</hihyoji>
  </corporation>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<corporations>
  <lastUpdateDate>2026-09-01</lastUpdateDate>
  <count>${total}</count>
  <divideNumber>1</divideNumber>
  <divideSize>1</divideSize>
${items}
</corporations>
`;
}

function registrationsJson(numbers) {
  const announcement = [];
  for (const n of numbers) {
    const c = CORPORATIONS.find((x) => 'T' + x.no === n);
    if (!c || !c.registered) continue;            // 未登録は「載っていない」= 後端が registered:false にする
    announcement.push({
      sequenceNumber: String(announcement.length + 1),
      registratedNumber: 'T' + c.no,             // ← 国税庁の綴り
      process: c.expired ? '03' : '01',
      correct: '0',
      kind: '2',
      country: '1',
      latest: '1',
      registrationDate: '2023-10-01',
      updateDate: c.expired ? '2025-04-01' : '2023-10-01',
      disposalDate: '',
      expireDate: c.expired ?? '',
      address: `${c.pref}${c.city}${c.street}`,
      addressPrefectureCode: c.prefCode,
      addressCityCode: c.cityCode,
      kana: '',
      name: c.name,
      tradeName: '',
      popularName_previousName: '',
    });
  }
  return JSON.stringify({ lastUpdateDate: '2026-09-01', count: String(announcement.length), divideNumber: '1', divideSize: '1', announcement });
}

let hits = 0;
const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://127.0.0.1:${PORT}`);
  hits += 1;
  if (url.pathname === '/4/name') {
    const name = url.searchParams.get('name') ?? '';
    const mode = url.searchParams.get('mode') ?? '2';
    const address = url.searchParams.get('address') ?? '';
    let list = CORPORATIONS.filter((c) => (mode === '1' ? c.name.startsWith(name) : c.name.includes(name)));
    if (address.length === 2) list = list.filter((c) => c.prefCode === address);
    if (address.length === 5) list = list.filter((c) => c.prefCode + c.cityCode === address);
    if (!url.searchParams.get('id')) { res.writeHead(404); res.end('no id'); return; }
    if (name === '') { res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('103,検索対象の指定に誤りがあります'); return; }
    console.log(`[stub] #${hits} /4/name name="${name}" mode=${mode} address=${address || '-'} -> ${list.length}`);
    res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8' });
    res.end(corporationsXml(list, list.length));
    return;
  }
  if (url.pathname === '/1/num') {
    const numbers = (url.searchParams.get('number') ?? '').split(',').filter(Boolean);
    console.log(`[stub] #${hits} /1/num ${numbers.join(',')}`);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(registrationsJson(numbers));
    return;
  }
  res.writeHead(404);
  res.end('not found');
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`国税庁 Web-API 桩: http://127.0.0.1:${PORT}  (/4/name, /1/num)  法人 ${CORPORATIONS.length} 件`);
});
