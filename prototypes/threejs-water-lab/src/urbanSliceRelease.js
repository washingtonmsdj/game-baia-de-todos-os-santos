// Urban slice como dado da release: o main consome assets.urban_slice do
// /world/runtime.json (url versionada por release + sha256 + bytes do
// package_world), nao o /data/urban_slice.json solto. Assim slice, setores
// e superficies vem da mesma release empacotada, e um slice regenerado sem
// package novo nao entra no jogo por acidente.
// Fallback declarado: manifesto/asset ausente, sha/bytes divergentes ou
// JSON invalido caem para /data/urban_slice.json com motivo no resumo —
// nunca aprova status (terrain_review segue como esta no dado).
import {fotografarEntradaAsset} from './runtime/assetsCore.mjs';
import {lerCampo,CAMPO_ILEGIVEL} from './geometriaQuadCore.mjs';
import {parseJsonEstrito} from './runtime/jsonEstrito.mjs';
import {mensagemDeErro} from './erroCore.mjs';
export async function sha256Hex(texto){
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(texto));
  return [...new Uint8Array(digest)].map(b=>b.toString(16).padStart(2,'0')).join('');
}
async function fetchTexto(fetchFn,url){
  const resposta=await fetchFn(url);
  if(!resposta||resposta.ok!==true)throw new Error(`fetch ${url} status ${resposta?.status??'sem-resposta'}`);
  return resposta.text();
}
export function validarAssetUrbanSlice(manifest){
  const asset=lerCampo(lerCampo(manifest,'assets'),'urban_slice');
  if(!asset||asset===CAMPO_ILEGIVEL)throw new Error('runtime.json sem assets.urban_slice');
  // Mesma régua dos demais assets da release (assetsCore, SSOT): o
  // prefixo textual sozinho aceitava traversal literal/codificado
  // (/world/releases/../data/..., %2e%2e) — o fetch normaliza e o
  // slice vinha de fora da release empacotada, contra o contrato
  // acima — e bytes absurdos sem teto. Devolve a fotografia única
  // (spread cru lançava em getter hostil, inclusive chave
  // desconhecida, e bytes/sha256 eram relidos na conferência).
  return fotografarEntradaAsset(asset);
}
export async function carregarUrbanSliceRelease(fetchFn,{manifest=null,manifestUrl='/world/runtime.json',fallbackUrl='/data/urban_slice.json',sha256Fn=sha256Hex}={}){
  try{
    // manifest ja carregado pelo main (loadRuntimeManifest) e reusado:
    // sem segundo fetch dos 124 KB do runtime.json no boot.
    // Parser estrito SSOT (jsonEstrito), como ruas/costa: chave
    // duplicada no manifesto (sha256/url do asset) ou no config
    // (status terrain_review lavado p/ approved) nao passa com a
    // ultima vencendo — reprova nomeada e cai no fallback declarado.
    manifest=manifest??parseJsonEstrito(await fetchTexto(fetchFn,manifestUrl));
    const asset=validarAssetUrbanSlice(manifest);
    const configTexto=await fetchTexto(fetchFn,asset.url);
    const bytes=new TextEncoder().encode(configTexto).length;
    if(bytes!==asset.bytes)throw new Error(`urban_slice da release: bytes ${bytes} != manifesto ${asset.bytes}`);
    const configSha256=await sha256Fn(configTexto);
    if(configSha256!==asset.sha256)throw new Error(`urban_slice da release: sha256 ${configSha256.slice(0,12)} != manifesto ${asset.sha256.slice(0,12)}`);
    const config=parseJsonEstrito(configTexto);
    return {config,configTexto,configSha256,resumo:{fonte:'release',release:manifest.release??null,url:asset.url,sha256:asset.sha256,bytes,status:config.status??null,erro:null}};
  }catch(erro){
    const configTexto=await fetchTexto(fetchFn,fallbackUrl);
    const config=parseJsonEstrito(configTexto);
    const configSha256=await sha256Fn(configTexto);
    return {config,configTexto,configSha256,resumo:{fonte:'fallback-data',release:null,url:fallbackUrl,sha256:configSha256,bytes:new TextEncoder().encode(configTexto).length,status:config.status??null,erro:mensagemDeErro(erro)}};
  }
}
