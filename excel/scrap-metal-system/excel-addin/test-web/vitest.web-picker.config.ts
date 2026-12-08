// frontend の vite.config.ts をそのまま使い、加載項の「ブックごとの本機」（scopeStorage）を入れて Web の選品窓テストを走らせる。
// Web のテストは偽の localStorage の背後の Map を直に触って種を蒔く・読み戻す（storage.set(KEY, …)）。
// 差し替え後は本機の鍵に前置きが付くので、テストの中の「Map を直に触る行」だけ、同じ前置きを付けて読むよう書き換える
// （偽物の getItem/setItem 定義の行は触らない。Web の源码は一切書き換えない）。
import path from 'node:path';
import { mergeConfig, type Plugin } from 'vitest/config';
import fe from '../../frontend/vite.config';

const root = path.resolve(__dirname, '../../frontend');
const direct = /\bstorage\.(get|set|has|delete)\(/g;
const mapAccess: Plugin = {
  name: 'xl-scope-test-map-access',
  enforce: 'pre',
  transform(code, id) {
    if (!/\/frontend\/src\/.*\.test\.tsx?$/.test(id) || !/vi\.stubGlobal\('localStorage'/.test(code)) return null;
    const out = code.split('\n').map((l) => {
      if (/(getItem|setItem|removeItem)\s*:/.test(l)) return l; // 偽物の定義そのもの
      // Map の鍵を数え上げて選ぶ行: 鍵はもう前置き付きなので、選ぶ条件の方に前置きを付ける
      if (/\.keys\(\)\]\.filter\(/.test(l)) return l.replace(/startsWith\('/g, "startsWith(globalThis.__xlPre + '");
      // 数え上げた鍵（前置き付き）でそのまま読む行は触らない
      if (/for \(const \w+ of \w+Keys\)/.test(l)) return l;
      return l.replace(direct, 'storage.$1(globalThis.__xlPre + ');
    }).join('\n');
    return out === code ? null : { code: out, map: null };
  },
};
export default mergeConfig(fe, { root, plugins: [mapAccess], test: { setupFiles: [path.resolve(__dirname, 'scopedStorage.setup.ts')] } });
