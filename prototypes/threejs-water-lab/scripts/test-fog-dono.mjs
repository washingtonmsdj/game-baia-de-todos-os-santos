import assert from 'node:assert';
import {fogForBlend,UNDERWATER_FOG,stepUnderwater,underwaterBlend} from '../src/camera-submersa-core.mjs';
import {coresLuzesComAbsorcao} from '../src/submerso-core.mjs';
import {readFileSync} from 'node:fs';
const base={color:0xc7e3ee,near:220,far:900}; // fog vivo do céu (dia)
assert.deepEqual(fogForBlend(0,base),base); // blend 0 = base intacta
assert.equal(fogForBlend(0.5,null),null); // sem base = fail-closed
// Base absurda reprova fail-closed (mesma régua do validarEstadoCeu):
// finito sozinho deixava near negativo/far astronômico/cor fora do
// hex virarem fog escrito na cena pelo runtime.
for(const ruim of [
  {color:1e308,near:220,far:900},{color:-1,near:220,far:900},
  {color:0x1000000,near:220,far:900},{color:1122867.5,near:220,far:900},
  {color:0xc7e3ee,near:-5,far:900},{color:0xc7e3ee,near:1001,far:2000},
  {color:0xc7e3ee,near:220,far:1e308},{color:0xc7e3ee,near:900,far:220},
  {color:0xc7e3ee,near:220,far:220},{color:'0xc7e3ee',near:220,far:900},
]) assert.equal(fogForBlend(0.5,ruim),null,JSON.stringify(ruim));
// Tetos exatos da régua seguem válidos:
assert.ok(fogForBlend(0.5,{color:0xffffff,near:0,far:5000}));
// Getter hostil na base não lança no update (null fail-closed) e
// getter mutante é lido 1×: validava near são e entregava 1e308 no
// lerp, escrevendo fog near astronômico na cena.
for(const campo of ['color','near','far']) {
  const hostil={...base,get [campo](){throw new Error('boom');}};
  assert.equal(fogForBlend(0.5,hostil),null,campo);
}
let leiturasNear=0;
const mutante={...base,get near(){leiturasNear+=1;return leiturasNear===1?220:1e308;}};
assert.equal(fogForBlend(0,mutante).near,220);
assert.equal(leiturasNear,1);
const f=fogForBlend(1,base);
assert.equal(f.color,UNDERWATER_FOG.color); assert.equal(f.far,UNDERWATER_FOG.far);
// Constante congelada: mutar near/cor mudava o fog submerso de
// todo consumidor em silêncio (near 1e308 direto p/ a cena).
assert.ok(Object.isFrozen(UNDERWATER_FOG));
assert.throws(()=>{UNDERWATER_FOG.near=1e308;},TypeError);
assert.deepEqual(fogForBlend(1,base),{color:0x0b3d4a,near:0.5,far:38});
const meio=fogForBlend(0.5,base); assert.ok(meio.far<900&&meio.far>38);
// Blend inválido = superfície (base intacta), nunca near/far NaN:
// clamp de NaN envenenava o fog escrito no runtime.
for(const ruim of [Number.NaN,'0.5',true,null,undefined])
  assert.deepEqual(fogForBlend(ruim,base),base,String(ruim));
// Blend infinito satura no limite submerso (mesma régua do
// submerso-core): 1e308 já saturava e o infinito devolvia o fog
// de superfície com o olho fundo; −infinito segue superfície.
assert.deepEqual(fogForBlend(Number.POSITIVE_INFINITY,base),
  {color:0x0b3d4a,near:0.5,far:38});
assert.deepEqual(fogForBlend(Number.NEGATIVE_INFINITY,base),base);
// Altura absurda/estado coagido não provam mergulho (régua SSOT
// alturaOk do núcleo nado/barco): superfície 1e308 ou olho -1e308
// ligavam submerso+blend 1; 'false' truthy mantinha a histerese.
assert.equal(stepUnderwater(false,0,1e308),false);
assert.equal(stepUnderwater(false,-1e308,0.35),false);
assert.equal(underwaterBlend(0,1e308),0);
assert.equal(underwaterBlend(-1e308,0.35),0);
for(const coagido of ['false',1,[]])
  assert.equal(stepUnderwater(coagido,0.38,0.35),false,String(coagido));
// Caminho válido inalterado, teto exato incluso:
assert.equal(stepUnderwater(false,0,0.35),true);
assert.equal(stepUnderwater(true,0.38,0.35),true); // histerese real
assert.ok(Math.abs(underwaterBlend(0,0.35)-0.35/1.2)<1e-12);
assert.equal(stepUnderwater(false,-50000,50000),true);
assert.deepEqual(coresLuzesComAbsorcao([0xfff0d5,0xd6ebff],3,0),[0xfff0d5,0xd6ebff]);
const sub=coresLuzesComAbsorcao([0xffffff],6,1)[0];
assert.ok(((sub>>16)&255)<((sub>>0)&255),'vermelho morre primeiro');
const rt=readFileSync(new URL('../src/agua-nado-barco-runtime.js',import.meta.url),'utf8');
assert.ok(rt.includes('fogBlend>0||fogEscrito'),'runtime só escreve com blend>0/transição');
assert.ok(!rt.includes('SURFACE_FOG'));
// C14: sol/gradiente cacheados por chave de estado; update() nao chama
// updateAudio (mix so pelo HUD do main, 1x/frame).
assert.ok(rt.includes('chave!==chaveSolCeu'),'aplicarSolCeu cacheado por chave');
assert.ok(!rt.includes('audio:updateAudio'),'update sem updateAudio duplicado');
console.log('test-fog-dono OK');
