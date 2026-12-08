// Mac の Excel へ manifest を置く（本地装載）。Excel を再起動 → 挿入 → アドイン → 個人用アドイン に「開単パネル（外出・断網用）」
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const dir = path.join(os.homedir(), 'Library/Containers/com.microsoft.Excel/Data/Documents/wef');
fs.mkdirSync(dir, { recursive: true });
const dst = path.join(dir, 'recycle-navi-excel-v4.manifest.xml');
fs.copyFileSync(new URL('../manifest.xml', import.meta.url), dst);
console.log('placed', dst);
