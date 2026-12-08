// 商品選択（picker.html）の CSS = frontend の index.css を frontend の Tailwind 設定でそのまま組む（見た目を Web と同じにする）。
// 大窓・面板の CSS には @tailwind が無いので何も変わらない。Tailwind 本体も frontend/node_modules の 1 本
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const fe = fileURLToPath(new URL('../frontend/', import.meta.url));
const req = createRequire(fe + 'package.json');
const base = (await import(fe + 'tailwind.config.js')).default;
// 加載項の picker 源も走査する（断網・期限切れの帯は加載項側で足した class。走査しないと z-[2000] 等が無く遮罩の下に隠れる）
const own = fileURLToPath(new URL('./src/picker/', import.meta.url));
const config = { ...base, content: [fe + 'index.html', fe + 'src/**/*.{js,ts,jsx,tsx}', '!' + fe + 'src/**/*.test.{ts,tsx}', own + '**/*.{ts,tsx}', '!' + own + '**/*.test.{ts,tsx}'] };
export default { plugins: [req('tailwindcss')(config), req('autoprefixer')] };
