import { describe, it, expect } from 'vitest';
import { buildCounterDeclared, counterShownName, parseCounterDeclaredName, planCounterNameFill } from './counterDeclared';
import tabletSource from '../pages/CounterTabletPage.tsx?raw';
import slipFormSource from '../components/SlipForm.tsx?raw';

describe('buildCounterDeclared —— 空の欄は鍵ごと落とす', () => {
  it('氏名・ご住所・電話を載せる（電話は区切り入り）', () => {
    const d = buildCounterDeclared({ name: '試験 太郎', address: '東京都千代田区', phone: '09012345678' });
    expect(d.name).toBe('試験 太郎');
    expect(d.address).toBe('東京都千代田区');
    expect(d.phone).toContain('-');
  });

  it('🔴 空白だけの欄は鍵ごと落ちる（往復しただけの値で主档を上書きしない）', () => {
    const d = buildCounterDeclared({ name: '  ', address: '', phone: '' });
    expect(d.name).toBeUndefined();
    expect(d.address).toBeUndefined();
    expect(d.phone).toBeUndefined();
  });

  it('🔴 ナンバーは客が触った枠だけ（触っていなければ鍵ごと付かない・裁定 71-1）', () => {
    expect(buildCounterDeclared({ plate: null }).plateRegion).toBeUndefined();
    const d = buildCounterDeclared({ plate: { region: '相模', plateClass: '222', kana: 'て' } });
    expect([d.plateRegion, d.plateClass, d.plateKana]).toEqual(['相模', '222', 'て']);
  });

  it('個人の便では法人の鍵が丸ごと付かない', () => {
    const d = buildCounterDeclared({ name: '試験 太郎' });
    expect(d.party).toBeUndefined();
    expect(d).not.toHaveProperty('company');
    expect(d.contact).toBeUndefined();
  });

  it('法人の便では party/contact だけ返し、会社資料や職業を申告しない', () => {
    const d = buildCounterDeclared({
      phone: '0464011806',
      corporate: {
        contact: { id: 7, name: '四本松', furigana: 'しほんまつ', birthDate: '1975-01-01' },
      },
    });
    expect(d.party).toBe('CORPORATE');
    expect(d).not.toHaveProperty('company');
    expect(d.contact?.id).toBe(7);
    expect(d).not.toHaveProperty('occupation');
  });
});

describe('v3.2 T2a: 客が「とばした」印（A 事前審査 10-10: 欄が本当に空のときだけ）', () => {
  const at = '2026-10-10T15:00:00+09:00';
  it('空の電話・年齢には印を付ける', () => {
    const d = buildCounterDeclared({ name: '試験 太郎', address: '東京都', phone: '', age: '', skipped: { phone: at, age: at } });
    expect(d.skipped).toEqual({ phone: at, age: at });
  });
  it('🔴 入っている欄の印は送らない（あとから打った電話を「とばした」と記録しない）', () => {
    const d = buildCounterDeclared({ name: '試験 太郎', phone: '09012345678', age: '48', skipped: { phone: at, age: at } });
    expect(d).not.toHaveProperty('skipped');
  });
  it('v3.2 T2b: 空の住所には印、入っている住所には付けない', () => {
    expect(buildCounterDeclared({ name: '試験 太郎', address: '', skipped: { address: at } }).skipped).toEqual({ address: at });
    expect(buildCounterDeclared({ name: '試験 太郎', address: '東京都', skipped: { address: at } })).not.toHaveProperty('skipped');
  });
  it('印が無ければ鍵ごと付けない', () => {
    expect(buildCounterDeclared({ name: '試験 太郎', phone: '' })).not.toHaveProperty('skipped');
  });
});

describe('planCounterNameFill —— 操作員が打った名前を上書きしない', () => {
  it('🔴 空の欄には客が確かめた名前を入れる（本番で詰まった形）', () => {
    expect(planCounterNameFill('試験 太郎', '')).toBe('試験 太郎');
    expect(planCounterNameFill('試験 太郎', null)).toBe('試験 太郎');
    expect(planCounterNameFill('試験 太郎', '   ')).toBe('試験 太郎');
  });

  it('🔴 操作員が既に決めている相手は上書きしない', () => {
    expect(planCounterNameFill('試験 太郎', '小林')).toBeNull();
  });

  it('客が名乗っていなければ何もしない', () => {
    expect(planCounterNameFill(null, '')).toBeNull();
    expect(planCounterNameFill('  ', '')).toBeNull();
  });
});

describe('parseCounterDeclaredName —— 壊れた入力で落ちない', () => {
  it('陽性対照: 正常な申告から氏名が取れる', () => {
    expect(parseCounterDeclaredName(JSON.stringify({ declared: { name: '試験 太郎' } }))).toBe('試験 太郎');
  });

  it('🔴 法人の便では返さない（伝票の顧客名に会社名を勝手に入れない）', () => {
    const json = JSON.stringify({ declared: { party: 'CORPORATE', name: '四本松' } });
    expect(parseCounterDeclaredName(json)).toBeNull();
  });

  it('空・壊れた JSON・declared 無し・name 無しは null', () => {
    for (const v of [null, undefined, '', '   ', '{', '[]', '{"declared":null}',
                     '{"declared":{}}', '{"declared":{"name":"  "}}', '{"declared":{"name":3}}']) {
      expect(parseCounterDeclaredName(v as string | null | undefined), String(v)).toBeNull();
    }
  });
});

describe('🔴 接線を固定する（この画面には描画テストが無い）', () => {
  it('iPad は「この内容で進む」でも申告を送る', () => {
    // 🔴 2026-09-20 の並べ替えで行き先が DETAILS → SIGNATURE へ移った（§7.2d-2）。
    //    運ぶ物（申告）は同じ —— これを落とすと PC は顧客名を得られず死鎖に戻る
    expect(tabletSource).toContain("advance('SIGNATURE', JSON.stringify(declarationEnvelope(declaredNow())))");
  });

  it('🔴 申告を載せずに段だけ進める形が復活したら赤にする（死鎖に戻る）', () => {
    // 例外は司機直接署名（Q-21 (d)）の自動直行 1 か所だけ。そこは申告をサーバーが印（driverDirectSign）から作る
    //（後端は印が無い受付の申告無しの SIGNATURE を拒む）。それ以外で申告無しの前進が現れたら赤。
    const bare = tabletSource.match(/void advance\('SIGNATURE'\)\s*;/g) ?? [];
    expect(bare).toHaveLength(1);
    const at = tabletSource.indexOf('directAdvanced.current = key;');
    expect(at).toBeGreaterThan(0);
    expect(tabletSource.slice(at, at + 120)).toMatch(/void advance\('SIGNATURE'\)\s*;/);
  });

  it('署名便と途中便は同じ物を送る（組み立てが 2 か所に分かれていない）', () => {
    expect(tabletSource).toContain('({ declared, manualSourceSessionId: display.manualSourceSessionId, operatorTranscriptionVersion: display.operatorTranscriptionVersion })');
    expect(tabletSource.match(/declarationEnvelope\(declaredNow\(\)\)/g)).toHaveLength(3);
    // 途中便（自動保存）だけは、厳格な便で止まっている欄（contactPending・PC の放行の口）を足す。中身の組み立ては同じ declaredNow()
    expect(tabletSource).toContain('declarationEnvelope(contactPending.length > 0 ? { ...declaredNow(), contactPending } : declaredNow())');
    // 旧い直書き（氏名を素で組む形）が残っていない
    expect(tabletSource).not.toContain('name: editedName ?? idDoc?.name ?? undefined,');
  });

  it('PC は純関数を通して氏名を入れる', () => {
    expect(slipFormSource).toContain('planCounterNameFill(parseCounterDeclaredName(s.submittedJson)');
  });

  it('陽性対照: 受付の読み直しを親が受けている経路そのものは在る', () => {
    expect(slipFormSource).toContain('onSessionRead={handleCounterSessionRead}');
  });
});

describe('🔴 客が直した欄を名指しする —— 落とし先が変わる（ナンバーの裁定 71-1 と同じ考え方）', () => {
  it('直していなければ edited が丸ごと付かない（＝証明書のまま確かめた）', () => {
    const d = buildCounterDeclared({
      name: '試験 太郎', address: '東京都千代田区試験町1-2-3テストハイツ101',
      editedByCustomer: { name: false, address: false },
    });
    expect(d.edited).toBeUndefined();
  });

  it('🔴 客が氏名を直したら名指しする（証明書の列へ入れてはいけない値）', () => {
    const d = buildCounterDeclared({
      name: '試験 郎', address: '東京都千代田区試験町1-2-3テストハイツ101',
      editedByCustomer: { name: true, address: false },
    });
    expect(d.edited).toEqual({ name: true });
    expect(d.edited?.address).toBeUndefined();
  });

  it('住所だけ直した便も同じ', () => {
    const d = buildCounterDeclared({
      name: '試験 太郎', address: '東京都千代田区本試験町1-2-3テストハイツ101',
      editedByCustomer: { name: false, address: true },
    });
    expect(d.edited).toEqual({ address: true });
  });

  it('区別を渡さない呼び出しでは edited を作らない（「直していない」と誤読させない）', () => {
    expect(buildCounterDeclared({ name: '試験 太郎' }).edited).toBeUndefined();
  });

  it('陽性対照: 値そのものは直したほうが載る', () => {
    const d = buildCounterDeclared({ name: '試験 郎', editedByCustomer: { name: true } });
    expect(d.name).toBe('試験 郎');
  });
});

describe('🔴 iPad は「客が触ったか」を必ず渡す（接線）', () => {
  it('editedName / editedAddress が null かどうかで渡している', () => {
    expect(tabletSource).toContain('editedByCustomer: { name: editedName != null, address: editedAddress != null }');
  });
});

describe('🔴 本人確認の時刻を刻む —— 生産で一度も記録されていなかった', () => {
  it('証明書の頁を抜けたら advance(PROFILE) を撃つ（identity_confirmed_at の唯一の書き手）', () => {
    const start = tabletSource.indexOf('const enterAfterScan');
    expect(start).toBeGreaterThan(0);
    expect(tabletSource.slice(start, start + 600)).toContain("void advance('PROFILE');");
  });

  it('🔴 刻印が「〇〇様ですか」の「はい」だけに戻ったら赤にする', () => {
    // 個人の受付はその画面を見ない（step の既定が PROFILE）ので、
    // handleYes だけが書き手だと法定の本人確認時刻が永久に空になる
    // 登録形式の選択導線は enterAfterScan に集約。スキャン出口の刻印は引き続き必須。
    const at = tabletSource.indexOf('const enterAfterScan');
    expect(at).toBeGreaterThan(0);
    const inGoNext = tabletSource.slice(at, at + 1200);
    expect(inGoNext).toContain("advance('PROFILE')");
  });

  it('陽性対照: 段の既定は PROFILE のまま（個人は証明書の頁から始まる・裁定 2026-09-15）', () => {
    expect(tabletSource).toContain("useState<string>('PROFILE')");
  });
});

// 2026-10-02: only the explicitly edited company phone may accompany the driver's declaration.
it('company contact phone is independent from the driver, and untouched values do not write the company',()=>{
 const contact={name:'合成 運転者',phone:'09012345678'};
 const untouched=buildCounterDeclared({phone:contact.phone,corporate:{contact,companyPhone:'0451234567'}});
 expect(untouched).not.toHaveProperty('company');expect(untouched).not.toHaveProperty('companyPhoneEdited');
 const edited=buildCounterDeclared({phone:contact.phone,corporate:{contact,companyPhone:'0451234567',companyPhoneEdited:true}});
 expect(edited).toMatchObject({phone:'090-1234-5678',contact:{phone:'090-1234-5678'},companyPhoneEdited:true,company:{phone:'045-123-4567'}});
 expect(edited.company).not.toHaveProperty('name');expect(edited.company).not.toHaveProperty('address');
 const cleared=buildCounterDeclared({corporate:{contact,companyPhone:'',companyPhoneEdited:true}});
 expect(cleared.company).toEqual({phone:''});
});


describe('explicit clears remain distinct from untouched profile fields', () => {
  it('carries a deliberately cleared personal phone but omits an untouched blank', () => {
    expect(buildCounterDeclared({phone:'',phoneEditedByCustomer:true}).phone).toBe('');
    expect(buildCounterDeclared({phone:'',phoneEditedByCustomer:false}).phone).toBeUndefined();
  });
  it('carries a deliberately cleared visitor phone without adding company data', () => {
    const value=buildCounterDeclared({phone:'',phoneEditedByCustomer:true,corporate:{contact:{id:7,phone:'',phoneEditedByCustomer:true}}});
    expect(value.phone).toBe('');expect(value.contact).toMatchObject({id:7,phone:''});expect(value).not.toHaveProperty('company');
  });
  it('carries only plate fields the customer edited, including each empty string', () => {
    expect(buildCounterDeclared({plate:{region:''}})).toMatchObject({plateRegion:''});
    expect(buildCounterDeclared({plate:{plateClass:''}})).toMatchObject({plateClass:''});
    expect(buildCounterDeclared({plate:{kana:''}})).toMatchObject({plateKana:''});
    expect(buildCounterDeclared({plate:null}).plateRegion).toBeUndefined();
  });
});

describe('counterShownName（出す名と送る名は同じ・2026-10-17 本番）', () => {
  it('🔴 証明書を読まない便は PC で打った名を送る —— 空で送ると「必要な項目を入力してください」から抜けられない', () => {
    expect(counterShownName(null, undefined, '架空')).toBe('架空');
    expect(buildCounterDeclared({ name: counterShownName(null, undefined, '架空') }).name).toBe('架空');
  });
  it('客が直した名 → 証明書の名 → PC の名の順', () => {
    expect(counterShownName('直した名', '証明書の名', 'PCの名')).toBe('直した名');
    expect(counterShownName(null, '証明書の名', 'PCの名')).toBe('証明書の名');
    expect(counterShownName(null, null, null)).toBe('');
  });
  it('🔴 確認頁は出す名も申告の名も counterShownName から取る（片方だけ PC の名を落とす形に戻さない）', () => {
    const uses = tabletSource.match(/counterShownName\(editedName, idDoc\?\.name, pcPersonName\)/g) ?? [];
    expect(uses.length).toBe(3); // shownName・申告の name・法人の担当者名
    expect(tabletSource).not.toMatch(/name: editedName \?\? idDoc\?\.name,/);
  });
  it('🔴 法人の便は PC の名として会社名（display.name）を使わず担当者名を使う（A 審 #881 P1）', () => {
    // 平板で選び直した形式ではなく PC が送った形式で決める（法人→個人へ切り替えても display.name は会社名・Codex 審 #882 P1）
    expect(tabletSource).toContain("const pcPersonName = display.partyKind === 'CORPORATE' ? display.contact?.name : display.name;");
    expect(tabletSource).not.toMatch(/counterShownName\([^)]*display\.name\)/);
  });
});

describe('屋号 PR-B2: 登録番号の号码块の答え', () => {
  it('答えた便だけ invoiceAnswer を載せる（答えていなければ鍵ごと無い）', () => {
    expect(buildCounterDeclared({ name: '試験 太郎', invoiceAnswer: 'DENIED' }).invoiceAnswer).toBe('DENIED');
    expect(buildCounterDeclared({ name: '試験 太郎', invoiceAnswer: 'CONFIRMED' }).invoiceAnswer).toBe('CONFIRMED');
    expect('invoiceAnswer' in buildCounterDeclared({ name: '試験 太郎' })).toBe(false);
  });
});
