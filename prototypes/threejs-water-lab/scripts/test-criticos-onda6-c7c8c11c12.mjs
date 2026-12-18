// Críticos onda 6 C7+C8+C11+C12: hook de fog sem vida visual, hook de
// streaming que lança não vaza recurso, sombra atrás de ?sombra=1 com
// destino de tier, dispose do céu restaura cena/luzes/materiais.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { criarControladorSetores } from '../src/runtime/sectorStreamingCore.mjs';
import { criarCeuThree, criarHookFogSetorCeu } from '../src/ceu-three.mjs';
import { criarSombraSol, marcarSombras, resolverFlagSombra } from '../src/sombra-three.mjs';

let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log(`ok ${passed} - ${name}`); };
const setor = (id, x = 0) => ({ id, bounds_xz: [x, -10, x + 20, 10], bytes: 10 });
// Espera por condição com prazo, nunca sleep fixo: sob carga o sleep de
// 10 ms vencia antes do hook assíncrono e flakeava sem defeito.
const esperarAte = async (condicao, descricao) => {
  const limite = Date.now() + 5000;
  while (!condicao()) {
    if (Date.now() > limite) assert.fail(`timeout esperando: ${descricao}`);
    await new Promise((r) => setTimeout(r, 5));
  }
};

await test('C8: onCarregado primário que lança descarta o recurso', async () => {
  const descartados = [];
  const c = criarControladorSetores({
    setores: [setor('a')],
    carregar: async () => ({ id: 'r1' }),
    descarregar: (s, r) => descartados.push(r.id),
    onCarregado: () => { throw new Error('primario-quebrou'); },
  });
  c.update({ x: 5, z: 0 });
  await esperarAte(() => descartados.length === 1, 'descarte após hook primário');
  assert.deepEqual(descartados, ['r1'], 'recurso descartado, não vazado');
  assert.equal(c.stats().residentes.length, 0);
  assert.ok(c.stats().errosHooks.some((e) => e.fase === 'onCarregado'));
  c.dispose();
});

await test('C8: hook externo que lança na carga/descarga não vaza nem trava', async () => {
  const descartados = [];
  const c = criarControladorSetores({
    setores: [setor('a')],
    carregar: async () => ({ id: 'r1' }),
    descarregar: (s, r) => descartados.push(r.id),
  });
  c.registrarHooks({ onCarregado: () => { throw new Error('externo-carga'); } });
  c.update({ x: 5, z: 0 });
  await esperarAte(() => descartados.length === 1, 'descarga após hook externo');
  assert.deepEqual(descartados, ['r1'], 'descarga garantida após hook externo');
  assert.ok(c.stats().errosHooks.some((e) => e.fase === 'onCarregado-externo'));

  // Descarga: hook lança, demais hooks e descarte rodam mesmo assim.
  const c2 = criarControladorSetores({
    setores: [setor('b')], permanenciaMinimaMs: 0,
    carregar: async () => ({ id: 'r2' }),
    descarregar: (s, r) => descartados.push(r.id),
  });
  let segundoRodou = false;
  c2.registrarHooks({ onDescarregado: () => { throw new Error('externo-descarga'); } });
  c2.registrarHooks({ onDescarregado: () => { segundoRodou = true; } });
  await c2.ensureReadyAt({ x: 5, z: 0 });
  c2.update({ x: 1000, z: 0 });
  assert.equal(segundoRodou, true, 'hook seguinte roda');
  assert.ok(descartados.includes('r2'), 'recurso descartado no finally');
  assert.equal(c2.stats().residentes.length, 0);
  assert.ok(c2.stats().errosHooks.some((e) => e.fase === 'onDescarregado-externo'));
  c.dispose(); c2.dispose();
});

await test('C8: replay que lança não deixa hook registrado', async () => {
  const c = criarControladorSetores({
    setores: [setor('a')], carregar: async () => ({}), descarregar: () => {},
  });
  await c.ensureReadyAt({ x: 5, z: 0 });
  let replays = 0, rollbacks = 0;
  assert.throws(() => c.registrarHooks({
    onCarregado: () => { replays++; throw new Error('replay'); },
    onDescarregado: () => { rollbacks++; },
  }), /replay/);
  // Replay que lança desregistra o hook E faz rollback onDescarregado
  // do residente já montado (incl. o que lançou: montagem parcial não
  // vaza órfão) — mesmo contrato de test-sector-streaming-core.
  assert.equal(replays, 1, 'só o replay');
  assert.equal(rollbacks, 1, 'rollback do replay, uma vez');
  c.dispose(); // descarrega residente: hook desregistrado não é chamado
  assert.equal(replays, 1, 'unload não chama hook morto');
  assert.equal(rollbacks, 1, 'unload não repete o rollback');
});

await test('C7: hook de fog aplica sem vida visual e coleta erro', () => {
  const scene = new THREE.Scene();
  const ceu = criarCeuThree({ scene });
  const resumo = { errosFogSetor: 0, erroFogSetor: null };
  const hook = criarHookFogSetorCeu({ obterCeu: () => ceu, resumo });
  const setorScene = new THREE.Group();
  setorScene.add(new THREE.Mesh(
    new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial()));
  hook.onLoaded({ id: 's1' }, setorScene);
  assert.equal(resumo.materiaisFogSetor, 1, 'fog aplicado no setor novo');
  assert.equal(resumo.errosFogSetor, 0);
  // Céu ausente (boot/falha): não lança, não finge.
  criarHookFogSetorCeu({ obterCeu: () => null, resumo }).onLoaded({}, setorScene);
  assert.equal(resumo.errosFogSetor, 0);
  // Erro do céu é coletado no resumo, não derruba o hook.
  criarHookFogSetorCeu({
    obterCeu: () => ({ aplicarFogEmObjeto: () => { throw new Error('fog-quebrou'); } }),
    resumo,
  }).onLoaded({}, setorScene);
  assert.equal(resumo.errosFogSetor, 1);
  assert.match(resumo.erroFogSetor, /fog-quebrou/);
  // Extra do integrador que lança (spike/sombras no main) também é
  // coletado: lançar p/ fora derrubava a conclusão da carga do
  // setor no streaming, mesmo com o fog já aplicado.
  criarHookFogSetorCeu({
    obterCeu: () => ceu,
    resumo,
    aoCarregarSetor: () => { throw new Error('extra-quebrou'); },
  }).onLoaded({}, setorScene);
  assert.equal(resumo.errosFogSetor, 2);
  assert.match(resumo.erroFogSetor, /extra-quebrou/);
  ceu.dispose();
});

await test('C12: dispose restaura fog/fundo/exposição/luzes e despatcha material', () => {
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x112233, 10, 200);
  scene.background = new THREE.Color(0x445566);
  const luzSol = new THREE.DirectionalLight(0xffffff, 2);
  luzSol.position.set(1, 2, 3);
  const luzHemisferio = new THREE.HemisphereLight(0xaabbcc, 0x332211, 0.7);
  const renderer = { toneMappingExposure: 1.23 };
  const material = new THREE.MeshStandardMaterial();
  const onBeforeOriginal = material.onBeforeCompile;
  const ceu = criarCeuThree({ scene, renderer, luzSol, luzHemisferio });
  assert.notEqual(scene.fog.near, 10, 'céu aplicou o fog dele');
  assert.equal(ceu.aplicarFogMaterial(material), true);
  assert.notEqual(material.onBeforeCompile, onBeforeOriginal);
  ceu.dispose();
  assert.equal(scene.fog.color.getHex(), 0x112233);
  assert.equal(scene.fog.near, 10); assert.equal(scene.fog.far, 200);
  assert.equal(scene.background.getHex(), 0x445566);
  assert.equal(renderer.toneMappingExposure, 1.23);
  assert.deepEqual(luzSol.position.toArray(), [1, 2, 3]);
  assert.equal(luzSol.intensity, 2);
  assert.equal(luzHemisferio.color.getHex(), 0xaabbcc);
  assert.equal(luzHemisferio.intensity, 0.7);
  assert.equal(material.onBeforeCompile, onBeforeOriginal, 'material despatchado');
  assert.equal(ceu.fogDirecional().materiais, 0);
  ceu.dispose(); // idempotente
});

await test('C12: dispose sem fog/fundo anteriores volta a null', () => {
  const scene = new THREE.Scene();
  const ceu = criarCeuThree({ scene });
  assert.ok(scene.fog && scene.background);
  ceu.dispose();
  assert.equal(scene.fog, null);
  assert.equal(scene.background, null);
});

await test('C11: flag sombra padrão desligada, inválida recusada declarada', () => {
  assert.deepEqual(resolverFlagSombra(''), { optIn: false, erro: null });
  assert.deepEqual(resolverFlagSombra('?sombra=0'), { optIn: false, erro: null });
  assert.deepEqual(resolverFlagSombra('?sombra=1'), { optIn: true, erro: null });
  const invalida = resolverFlagSombra('?sombra=talvez');
  assert.equal(invalida.optIn, false);
  assert.match(invalida.erro, /sombra-invalida/);
  // Valor gigante ecoa com o teto de 160 do snapshot saneado.
  const gigante = resolverFlagSombra(`?sombra=${'x'.repeat(100000)}`);
  assert.equal(gigante.optIn, false);
  assert.equal(gigante.erro, `sombra-invalida:${'x'.repeat(160)}`);
  // Busca não-string não inventa opt-in por coerção nem lança.
  assert.deepEqual(resolverFlagSombra({ toString: () => '?sombra=1' }),
    { optIn: false, erro: null });
  assert.deepEqual(resolverFlagSombra(Object.create(null)), { optIn: false, erro: null });
  assert.deepEqual(resolverFlagSombra(new URLSearchParams('sombra=1')),
    { optIn: true, erro: null });
  // Proxy revogado lançava no instanceof cru; params real atrás de
  // proxy com get hostil idem. Ilegível desliga declarado.
  const revogado = Proxy.revocable({}, {}); revogado.revoke();
  assert.deepEqual(resolverFlagSombra(revogado.proxy),
    { optIn: false, erro: null });
  const hostil = new Proxy(new URLSearchParams('sombra=1'), {
    get() { throw new Error('boom'); },
  });
  assert.deepEqual(resolverFlagSombra(hostil), { optIn: false, erro: null });
});

await test('C11: marcarSombras opaco projeta, transparente só recebe; tier tem destino', () => {
  const scene = new THREE.Scene();
  const opaco = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial());
  const vidro = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.5 }));
  scene.add(opaco, vidro);
  const contagem = marcarSombras(scene);
  assert.deepEqual(contagem, { casters: 1, receivers: 2, transparentes: 1, ignorados: 0 });
  assert.equal(opaco.castShadow, true);
  assert.equal(vidro.castShadow, false);
  assert.equal(vidro.receiveShadow, true);

  const luzSol = new THREE.DirectionalLight(0xffffff, 1);
  scene.add(luzSol);
  const sombra = criarSombraSol({ scene, luzSol });
  assert.equal(sombra.habilitada(), false, 'nasce desligada');
  assert.equal(sombra.snapshot().veredito, 'nao-medido');
  assert.equal(sombra.aplicarMapaSombra(2048), 2048, 'tier alta aplicado');
  assert.equal(sombra.snapshot().mapa, 2048);
  assert.equal(sombra.aplicarMapaSombra(512), 512, 'tier media aplicado');
  assert.equal(sombra.aplicarMapaSombra(NaN), 512, 'inválido não mexe');
  const medicao = sombra.medirCasters(scene, { posicao: [0, 0, 0], direcaoSol: [0, 1, 0] });
  assert.equal(medicao.castersNaCaixa, 1, 'só o opaco conta como caster');
  sombra.dispose();
});

console.log(`\n${passed} testes OK`);
