import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {resolveFieldConnection} from '../src/connectionConfig.mjs';
import {createFieldPairingPorts} from '../src/fieldPairingPorts.mjs';

// Installation metadata only. The existing factory validates controlled API
// configuration without making a request or creating a credential/session.
export function fieldInstallManifest(){
  let enabled=false;
  return {
    name:'field-install-manifest',
    apply:'build',
    configResolved(config){
      enabled=config.command==='build'&&config.base==='/field/'&&
        resolve(config.root,config.build.outDir)===resolve(config.root,'dist/field')&&
        resolveFieldConnection({apiBaseUrl:config.env.VITE_FIELD_API_BASE_URL,createPorts:createFieldPairingPorts}).mode==='real';
    },
    transformIndexHtml(){
      if(enabled)return [{tag:'link',attrs:{rel:'manifest',href:'/field/manifest.webmanifest'},injectTo:'head'}];
    },
    generateBundle(){
      if(!enabled)return;
      this.emitFile({type:'asset',fileName:'manifest.webmanifest',source:readFileSync(new URL('../resources/field-install/manifest.webmanifest',import.meta.url),'utf8')});
      for(const size of [192,512])this.emitFile({type:'asset',fileName:`icons/field-${size}.png`,source:readFileSync(new URL(`../resources/field-install/field-${size}.png`,import.meta.url))});
    },
  };
}
