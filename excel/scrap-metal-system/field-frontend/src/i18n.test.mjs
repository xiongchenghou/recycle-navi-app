import test from 'node:test';
import {readdirSync, readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {translate, allowedLocales, effectiveLocale} from './i18n.mjs';
import {appendVisitReading} from './visitRecords.mjs';
import {catalog} from './catalog.mjs';
import {messages} from './messages.mjs';

test('office rejects field-only language without losing the field preference',()=>{
  assert.deepEqual(allowedLocales('office'),['ja','zh']);
  assert.deepEqual(allowedLocales('field'),['ja','zh','en','vi']);
  assert.equal(effectiveLocale('office','vi'),'ja');
  assert.equal(effectiveLocale('field','vi'),'vi');
  assert.equal(effectiveLocale('field','bad'),'ja');
});
test('translated labels never become stored item names or change weights',()=>{
  const visit={items:[],plate:{region:'相模',kind:'300',kana:'あ',number:'8359'}};
  const next=appendVisitReading(visit,'アルミサッシ','12.5','外場・田中');
  const original=JSON.stringify(next);
  assert.equal(translate('アルミサッシ','en'),'Aluminium window frames');
  assert.equal(translate('内場へ送る','vi'),'Gửi văn phòng');
  assert.equal(translate('品目・重量','zh'),'品目与重量');
  for(const locale of ['ja','zh','en','vi'])translate(next.items[0].name,locale);
  assert.equal(JSON.stringify(next),original);
  assert.equal(next.items[0].name,'アルミサッシ');
  assert.deepEqual(next.items[0].weights,[12.5]);
  assert.equal(translate('相模','vi'),'相模');
  assert.equal(translate('CUSTOMER-RAW-NOTE','zh'),'CUSTOMER-RAW-NOTE');
});
test('dynamic visit messages translate action while preserving call number and date',()=>{
  assert.equal(translate('来場 3 番 · 2026-09-25','en'),'Visit 3 · 2026-09-25');
  assert.equal(translate('来場 2 番：提出を取り下げました。','zh'),'来场 2 号：已撤回提交。');
  assert.equal(translate(12.5,'vi'),12.5);
  assert.equal(translate('選んだ車牌を この来場（来場 3 番）に反映します。','zh'),'所选车牌将应用到此来场（来场 3 号）。');
  assert.equal(translate('選んだ車牌を この来場（来場 3 番）に反映します。','en'),'The chosen plate will be applied to this visit (Visit 3).');
});
test('all catalog choices have four-language display coverage without changing master keys',()=>{
  const before=JSON.stringify(catalog);
  for(const product of catalog) for(const locale of ['zh','en','vi']) {
    assert.ok(messages[product.name]?.[locale],`${product.name}: ${locale}`);
    assert.ok(messages[product.category]?.[locale],`${product.category}: ${locale}`);
    assert.equal(typeof translate(product.name,locale),'string');
  }
  assert.equal(JSON.stringify(catalog),before);
  assert.match(translate('丹入','vi'),/cần xác nhận/);
});
test('confirmation and multi-reading messages retain the specific item and count',()=>{
  assert.equal(translate('モーターA を削除しますか？','en'),'Delete Motor A?');
  assert.equal(translate('今回の来場 · 2 件の計量','vi'),'Lượt xe này · 2 lần cân');
  assert.equal(translate('白・トラック','en'),'White · Truck');
  assert.equal(translate('内場対応中です。外場は閲覧のみです。','zh'),'内场正在办理，外场仅可查看。');
});
test('the F2 close-block reason keeps its count in every language',()=>{
  const reason='あと 2 品目が正式単に入っていません。「同名義の追加単」で分けてください。';
  assert.equal(translate(reason,'zh'),'还有 2 个品目没有放进正式单据。请用「同名义追加单」拆分。');
  assert.equal(translate(reason,'en'),'2 more items are not on a formal slip. Split them with “Same-name supplement slip”.');
  assert.equal(translate(reason,'vi'),'Còn 2 mặt hàng chưa có trong phiếu chính thức. Hãy tách bằng “Phiếu bổ sung cùng tên”.');
});
// Every Japanese literal shown through t('…') needs display rows. Office-only screens
// (office locales are ja/zh) need zh; anything a field user can reach needs zh/en/vi.
// Dynamic template strings (`${…}`) are skipped; their patterns live in i18n.mjs.
test('every Japanese t() literal in the screens has messages rows',()=>{
  const dir=new URL('./',import.meta.url);
  const files=[...readdirSync(dir).filter(f=>f.endsWith('.jsx')),...readdirSync(new URL('ui/',dir)).filter(f=>f.endsWith('.jsx')).map(f=>`ui/${f}`)];
  const sources=[];
  for(const file of files){
    const source=readFileSync(new URL(file,dir),'utf8');
    if(file==='OfficeRecordEntry.jsx'){ sources.push({source,office:true}); continue; }
    // DemoOffice.jsx is the office screen, except CompletedVisits (and what follows), which the field opens too.
    const split=file==='DemoOffice.jsx'?source.indexOf('export function CompletedVisits'):-1;
    if(split>0) sources.push({source:source.slice(0,split),office:true},{source:source.slice(split),office:false});
    else sources.push({source,office:false});
  }
  const required=new Map();
  for(const {source,office} of sources) for(const match of source.matchAll(/\bt\((['"`])([^'"`]+)\1\)/g)){
    const key=match[2].trim();
    if(match[1]==='`'&&key.includes('${')) continue;
    if(!/[぀-ヿ㐀-鿿]/.test(key)) continue;
    const locales=office?['zh']:['zh','en','vi'];
    required.set(key,[...new Set([...(required.get(key)||[]),...locales])]);
  }
  assert.ok(required.size>100,`scan found only ${required.size} literals`);
  assert.ok(required.has('内場へ送る'),'scan must see a known field literal');
  // Empty values are allowed only for the documented suffix 番 (see messages.mjs).
  const shown=(key,locale)=>typeof messages[key]?.[locale]==='string'&&(messages[key][locale]!==''||key==='番');
  const missing=[...required].flatMap(([key,locales])=>locales.filter(locale=>!shown(key,locale)).map(locale=>`${key} [${locale}]`));
  assert.deepEqual(missing,[]);
});
test('H2-Quick return pill, detail and note translate with the visit number, reading and weight kept',()=>{
  assert.equal(translate('来場 3 の計量に戻る','zh'),'返回来场 3 的计量');
  assert.equal(translate('来場 3 の計量に戻る','en'),'Back to weighing, visit 3');
  assert.equal(translate('来場 12 に戻る','vi'),'Quay lại lượt xe 12');
  assert.equal(translate('来場 3 の品目選びに戻る','en'),'Back to choosing items, visit 3');
  assert.equal(translate('来場 3 の修正に戻る','zh'),'返回来场 3 的修改');
  assert.equal(translate('来場 3 の車両情報に戻る','vi'),'Quay lại thông tin xe, lượt xe 3');
  assert.equal(translate('アルミサッシ 3 回目 · 14.5 kg','en'),'Aluminium window frames, reading 3 · 14.5 kg');
  assert.equal(translate('タイヤ小（12-13インチ） 1 回目 · 4 本','zh'),`${translate('タイヤ小（12-13インチ）','zh')} 第 1 次 · 4 个`);
  assert.equal(translate('来場 3 の 3 回目 14.5 kg は、入れかけのまま残っています','en'),'Visit 3, reading 3: 14.5 kg is kept as typed, not yet recorded');
  assert.equal(translate('来場 3 の入力は、途中のまま残っています','zh'),'来场 3 的输入已原样保留');
  assert.equal(translate('作業途中 · 1 品目','vi'),'Đang tạm dừng · 1 Mặt hàng');
  assert.equal(translate('候補未確認 · 2 品目','en'),'Plate candidates not checked · 2 Items');
  // Every string describeReturnPoint can produce leaves no Japanese behind in zh/en/vi.
  for(const text of ['来場 3 の計量に戻る','来場 3 に戻る','品目・重量','品目を選ぶ','計量・修正履歴','重量を入れる','車両の補足','かなを選ぶ','作業途中','候補未確認'])
    for(const locale of ['en','vi']) assert.doesNotMatch(translate(text,locale),/[぀-ヿ]/,`${text} [${locale}]`);
});
test('大秤 (task-22): pill, titles and notes keep the numbers and leave no Japanese behind in en/vi',()=>{
  assert.equal(translate('来場 3 の大秤に戻る','zh'),'返回来场 3 的大秤');
  assert.equal(translate('大秤 3 回目 · 8,150 kg','en'),'Truck scale, reading 3 · 8,150 kg');
  assert.equal(translate('荷下ろし 1 · 控除を確認','zh'),'卸货 1 · 确认扣除');
  assert.equal(translate('計量中 · 3 回目まで','vi'),'Đang cân · Đến lần cân 3');
  assert.equal(translate('品目未定 · 2 件','en'),'Item not set · 2 records');
  const note='「空車で終わる」を押すと、最後の計量を入れる画面が開きます。入力した重量が空車重量になり、荷下ろし 3 が確定して計量を終了します。';
  for(const text of ['来場 3 の大秤に戻る','大秤 3 回目 · 8,150 kg','荷下ろし 2 · 品目を割り当てる','荷下ろし 2 · 控除を確認','大秤の計量','計量中 · 3 回目まで','空車で終了','大秤 計量中','大秤 品目未定',note,'前の計量より重くなっています。計量を確認してください。','本数で数える品目は大秤に割り当てられません。'])
    for(const locale of ['en','vi']) assert.doesNotMatch(translate(text,locale),/[぀-ヿ]/,`${text} [${locale}]`);
  assert.match(translate(note,'en'),/drop-off 3/);
});

test('fix round 1 (M-3): 「N 回目」 is an ordinal in every language — alone, after a name, in the return pill and the history',()=>{
  assert.deepEqual(['zh','en','vi'].map(l=>translate('4 回目',l)),['第 4 次','Reading 4','Lần thứ 4']);
  assert.deepEqual(['zh','en','vi'].map(l=>translate('大秤 4 回目',l)),['大秤 第 4 次','Truck scale, reading 4','Bàn cân lớn lần thứ 4']);
  assert.equal(translate('大秤 4 回目 · 79 kg','vi'),'Bàn cân lớn lần thứ 4 · 79 kg');
  assert.equal(translate('アルミサッシ 2 回目','zh'),`${translate('アルミサッシ','zh')} 第 2 次`);
  assert.equal(translate('計量中 · 3 回目まで','zh'),'称重中 · 到第 3 次');
  for(const l of ['zh','en','vi'])assert.doesNotMatch(translate('4 回目',l),/^4 /,'never a bare count');
});
