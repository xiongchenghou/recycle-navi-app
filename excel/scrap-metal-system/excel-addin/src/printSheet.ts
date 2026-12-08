/**
 * 印刷シートの「n/N」（統括窗 11-18）。7 行を超えて続き伝票に分かれた組で、今の伝票が何枚目か。
 * 組＝台帳で同じ clientId の伝票番号（小さい順）。Web の紙と同じく、2 枚目からは「続き No.先頭」、最後の 1 枚に組の合計。
 */
export const PRINT_GROUP_CELLS = { mark: 'G3', total: 'G29' } as const;

/**
 * B1（人が打つ・▼ で選ぶ番号）→ 台帳の伝票番号（統括窗 11-18: 紙の仮番で引けるように。Web は仮番で探せる）。
 * 1) 伝票番号そのもの（未同期の仮番・正式番号・大文字小文字は問わない）
 * 2) 台帳の「仮番」列＝組の仮番 → 組の 1 枚目
 * 3) 続きの「仮番-n」→ 組の n 枚目（伝票番号の小さい順。printGroupFormulas の並びと同じ）
 * どれでもなければ打った番号のまま（紙は空）。印刷範囲の外 I2 に置き、紙の式はすべてここを引く
 */
export const PRINT_KEY_CELL = 'I2';
const KEY_REF = '$I$2';

export function printKeyFormula(L: string): string {
  return `=LET(b,TRIM($B$1&""),v,${L}[伝票番号],q,${L}[仮番]&"",`
    + `IF(b="","",IFERROR(XLOOKUP(b,v&"",v),`
    + `LET(g,IFERROR(SORT(UNIQUE(FILTER(v,q=b))),""),IF(INDEX(g,1)<>"",INDEX(g,1),`
    + `LET(d,LEN(b)-LEN(SUBSTITUTE(b,"-","")),i,IFERROR(FIND("@",SUBSTITUTE(b,"-","@",d)),0),`
    + `base,IFERROR(LEFT(b,i-1),""),n,IFERROR(--MID(b,i+1,9),0),`
    + `h,IFERROR(SORT(UNIQUE(FILTER(v,q=base))),""),`
    + `IF(AND(i>0,n>=2,n<=ROWS(h)),INDEX(h,n),b)))))))`;
}

export function printGroupFormulas(L: string) {
  const K = KEY_REF;
  const group = `c,XLOOKUP(${K},${L}[伝票番号],${L}[clientId],""),`
    + `g,IF(c="",${K},SORT(UNIQUE(FILTER(${L}[伝票番号],${L}[clientId]=c)))),`
    + `n,ROWS(g),k,IFERROR(MATCH(${K},g,0),1),`;
  return {
    mark: `=LET(${group}IF(n<=1,"",k&"/"&n&IF(k>1,"　続き No."&INDEX(g,1),"")))`,
    total: `=LET(${group}IF(OR(n<=1,k<n),"",n&" 枚合計 "&TEXT(SUM(MAP(g,LAMBDA(x,XLOOKUP(x,${L}[伝票番号],${L}[伝票合計],0)))),"¥#,##0")))`,
    /** 同じ組の伝票番号を横に（B1 の ▼ の元・印刷範囲の外） */
    list: `=LET(${group}TRANSPOSE(g))`,
  };
}

/**
 * 仮番の伝票の紙（統括窗 11-17・11-18）: 台帳に在る仮番の伝票なら「仮番 仮-…（正式番号は後日／No.正式番号）」。
 * A7 は お客様・車号 と明細の見出しの間の空き行（印刷範囲 A3:G29 の内側）
 */
export const PROVISIONAL_PAPER_CELL = 'A7';
export function provisionalPaperFormula(L: string): string {
  // 仮番は B1 の打ち方（小文字など）でなく台帳の書き方で印す（統括窗 11-18）。I2 は台帳の伝票番号（printKeyFormula）。
  // ⚠️ LET の名前は大文字小文字を区別しない（K と k が同じ名前になり「No.3」と出た・11-18 実機）
  //  同期済（I2 が数字）: 台帳の「仮番」列＝組の仮番＋2 枚目からは「-n」（組の何枚目か・伝票番号の小さい順）
  //  未同期: 伝票番号そのものが仮番（台帳に在るときだけ。無い番号を打っても仮番の行は出さない）
  return `=LET(r,${KEY_REF},v,${L}[伝票番号],q,${L}[仮番]&"",IF(ISNUMBER(r),`
    + `LET(p,IFERROR(XLOOKUP(r,v,q),""),IF(p="","",LET(g,SORT(UNIQUE(FILTER(v,q=p))),m,IFERROR(MATCH(r,g,0),1),`
    + `"仮番 "&p&IF(m>1,"-"&m,"")&"（No."&r&"）"))),`
    + `IF(AND(ISNUMBER(SEARCH("仮-",r)),ISNUMBER(XMATCH(r&"",v&""))),"仮番 "&r&"（正式番号は後日）","")))`;
}

/**
 * 拉回（草稿 v3）で台帳の行が Web の内容・状態に替わったときの印刷シート（統括窗 11-18）。
 *  void: 作廃の伝票は紙の中（D3・印刷範囲）に大きく「作廃」（Excel の ⌘P は止められないので紙で分かるように）
 *  state: G28 の「※未同期」は未同期・要確認だけ。要選択は「Web の版と違う」（完了・作廃に未同期と出していた）
 *  web: 印刷範囲の外 I4 に台帳の「最後の変更」（「11:42 Web で直されました」）。紙はこの内容で出る（台帳を式で引く）
 */
export const PRINT_STATE_CELLS = { void: 'D3', state: 'G28', web: 'I4', webLabel: 'H4' } as const;
export function printStateFormulas(L: string) {
  const st = `s,IFERROR(XLOOKUP(${KEY_REF},${L}[伝票番号],${L}[状態]),"")`;
  return {
    void: `=LET(${st},IF(s="作廃","作 廃",""))`,
    state: `=LET(${st},IF(OR(s="未同期",s="要確認"),"※未同期（系統にはまだ入っていません）",IF(s="要選択","※Web の版と違います（選ぶまで系統は Web の版）","")))`,
    // 作廃は「紙はこの内容で出ます」が嘘（D3 に作廃が出る紙）→ 渡さないよう言う（11-18 実機）
    web: `=LET(${st},w,IFERROR(XLOOKUP(${KEY_REF},${L}[伝票番号],${L}[最後の変更])&"",""),IF(w="","",w&IF(s="作廃","。この伝票は作廃です。紙は渡さないでください","。紙はこの内容で出ます")))`,
  };
}
