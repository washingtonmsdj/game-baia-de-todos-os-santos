// carAsset no snapshot() do main: smoke distingue asset real de
// fallback declarado sem precisar abrir __ALL_SAINTS__.view.
// Le a expressao real do main.js e avalia com views falsas.
import {readFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';

const raiz=join(dirname(fileURLToPath(import.meta.url)),'..');
const main=readFileSync(join(raiz,'src','main.js'),'utf8');
const view=readFileSync(join(raiz,'src','render','urbanView.js'),'utf8');

let ok=0,falhas=0;
function check(nome,cond){
  if(cond){ok++;console.log('ok -',nome);}
  else{falhas++;console.error('FALHOU -',nome);}
}

// A expressao do snapshot, extraida do arquivo real (nao uma copia).
const m=main.match(/carAsset:(view\.carAsset\?\?\{[^}]*\}),pedestrianGraph:/);
check('main expoe carAsset no snapshot',Boolean(m));
const avalia=m?new Function('view','trafficEnabled',`return (${m[1]});`):null;

if(avalia){
  const real={url:'/assets/vehicles/car-v14.glb',loaded:true,fallback:false,reason:null,bytes:123};
  check('asset real passa intacto (loaded:true)',avalia({carAsset:real},true)===real);

  const fb={url:'/assets/vehicles/car-v14.glb',loaded:false,fallback:true,reason:'ponteiro Git LFS nao materializado (132 B)'};
  const rFb=avalia({carAsset:fb},true);
  check('fallback declarado passa com motivo',rFb===fb&&rFb.fallback===true&&/LFS/.test(rFb.reason));

  const rOff=avalia({update(){}},false);
  check('trafego desligado declara motivo, sem fingir fallback',
    rOff.loaded===false&&rOff.fallback===false&&/trafego desligado/.test(rOff.reason));

  const rSem=avalia({update(){}},true);
  check('view sem carAsset com trafego ligado declara defeito',
    rSem.loaded===false&&rSem.fallback===false&&/view sem carAsset/.test(rSem.reason));
}

// Contrato da view que o snapshot consome.
check('urbanView retorna carAsset loaded:true no sucesso',
  /carAsset:\{url:CAR_ASSET_URL,loaded:true,fallback:false/.test(view));
check('urbanView retorna carAsset fallback:true com reason na falha',
  /carAsset:\{url:CAR_ASSET_URL,loaded:false,fallback:true,reason/.test(view));
check('snapshot continua sendo stats exposto em __ALL_SAINTS__',
  /snapshot:stats/.test(main));

console.log(`\n${ok}/${ok+falhas} verdes`);
if(falhas)process.exit(1);
