/** 時間切れ（サーバーの失敗と言い分けるため別の型にする） */
export class TimeoutError extends Error {
  constructor() { super('timeout'); this.name = 'TimeoutError'; }
}

/** 決めた時間で諦める（応答が来ない通信で画面を止めない）。遅れて来た結果は捨てられる */
export function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new TimeoutError()), ms);
    p.then(v => { clearTimeout(timer); resolve(v); }, e => { clearTimeout(timer); reject(e); });
  });
}
