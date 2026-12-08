import type { Book } from './book';

/**
 * 台帳に書いたらすぐ工作簿を保存する（大王 11-18 裁定「开单后自动存」）。
 * 11-18 真断网测试: 断網の伝票を台帳に書いたあと保存せずに閉じられ、補発するものが無くなった。
 * 保存できない・取消・例外でも投げない（開単・印刷を挡めない）。台帳は書いたまま、画面に「未保存」を出す。
 */
export type SaveState = 'saved' | 'unsaved';

export function withAutoSave(inner: Book, onState: (s: SaveState) => void): Book {
  let chain: Promise<unknown> = Promise.resolve();
  const saveNow = () => {
    const p = chain.then(async () => {
      let ok = false;
      try { ok = (await inner.saveFile?.()) ?? false; } catch { ok = false; }
      try { onState(ok ? 'saved' : 'unsaved'); } catch { /* 画面の更新失敗で開単を止めない */ }
    });
    chain = p;
    return p;
  };
  return {
    readLedger: () => inner.readLedger(),
    appendRows: async (rows) => { await inner.appendRows(rows); if (rows.length) await saveNow(); },
    applyChanges: async (ch) => { await inner.applyChanges(ch); if (ch.length) await saveNow(); },
    replaceSlipRows: async (idx, rows) => { await inner.replaceSlipRows(idx, rows); if (idx.length) await saveNow(); },
    removeRows: async (idx, log) => { await inner.removeRows(idx, log); if (idx.length) await saveNow(); },
    readPull: () => inner.readPull(),
    writePull: (p) => inner.writePull(p),
    readDevice: () => inner.readDevice(),
    writeDevice: (id, at) => inner.writeDevice(id, at),
    readCustomers: () => inner.readCustomers(),
    writeCustomers: (list, at) => inner.writeCustomers(list, at),
    readProducts: () => inner.readProducts(),
    writeProducts: (list, at) => inner.writeProducts(list, at),
    showPrint: (no) => inner.showPrint(no),
    saveFile: () => inner.saveFile?.() ?? Promise.resolve(false),
    activeLedgerRow: () => inner.activeLedgerRow?.() ?? Promise.resolve(undefined),
    // 色を消すだけ（行は変わらない）→ 保存しない。前は包みに無く、日が替わっても紫の底が消えなかった
    clearWebFill: () => inner.clearWebFill?.() ?? Promise.resolve(),
    onLedgerChanged: (cb) => inner.onLedgerChanged?.(cb),
  };
}
