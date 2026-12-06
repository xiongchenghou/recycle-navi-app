import {createRequire} from 'node:module';
import {existsSync,readdirSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';

// Explicit browser suites are separate from the portable src unit/SSR suite.
// Prefer the supplied/project runtime; a local npm cache is only a development fallback.
const require=createRequire(import.meta.url);
function runtime(){
  if(process.env.PLAYWRIGHT_MODULE)return require(process.env.PLAYWRIGHT_MODULE);
  try{return require('playwright');}catch{
    const cache=join(homedir(),'.npm','_npx');
    const module=existsSync(cache)&&readdirSync(cache).map(dir=>join(cache,dir,'node_modules','playwright')).find(dir=>existsSync(join(dir,'package.json')));
    if(module)return require(module);
    throw new Error('Browser suite requires Playwright. Set PLAYWRIGHT_MODULE or install the project browser runtime.');
  }
}
export const {chromium}=runtime();
export const chromiumOptions={headless:true,...(process.env.CHROMIUM?{executablePath:process.env.CHROMIUM}:{})};
