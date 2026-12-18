// Prova da composição usada no UrbanPlayer:
// createSupportIndex(partitionCollision(config).ground)
// Parede lateral vazada para config.surfaces NÃO pode suportar o jogador;
// chão autoral continua suportando; mesh inválida não vira chão.
import assert from 'node:assert/strict';
import { partitionCollision } from '../src/lateralCollision.js';
import { createSupportIndex } from '../src/supportIndex.js';
import { limiteQueda } from '../src/urbanPlayer.js';

let n = 0;
const check = (name, fn) => { fn(); n++; console.log('ok -', name); };
// Quad XZ de 10x10 centrado em (cx,cz), y=0.
const quad = (role, cx = 0, cz = 0, id = role) => ({
  id, role,
  positions: [cx - 5, 0, cz - 5, cx + 5, 0, cz - 5, cx + 5, 0, cz + 5, cx - 5, 0, cz + 5],
  indices: [0, 1, 2, 0, 2, 3],
});
const supportOf = config => createSupportIndex(partitionCollision(config).ground);

check('chão walkable suporta, fora dele não', () => {
  const s = supportOf({ surfaces: [quad('walkable')] });
  assert.equal(s.supported(0, 0), true);
  assert.equal(s.supported(20, 0), false);
});
check('parede lateral vazada em surfaces não vira chão', () => {
  const config = { surfaces: [quad('walkable', 0, 0), quad('lateral_collision', 20, 0, 'parede')] };
  const s = supportOf(config);
  assert.equal(s.supported(0, 0), true);
  assert.equal(s.supported(20, 0), false); // antes do patch: true (chão invisível)
  assert.equal(partitionCollision(config).stats.lateralMeshes, 1);
});
check('roles laterais alternativos também saem do chão', () => {
  for (const role of ['collision_lateral', 'wall_collision', 'parede', ' Lateral_Collision ']) {
    assert.equal(supportOf({ surfaces: [quad(role, 20, 0)] }).supported(20, 0), false, role);
  }
});
check('camada lateral própria não entra no suporte', () => {
  const s = supportOf({ surfaces: [quad('road')], lateralCollision: [quad('lateral_collision', 20, 0)] });
  assert.equal(s.supported(0, 0), true);
  assert.equal(s.supported(20, 0), false);
});
check('mesh inválida rejeitada não suporta nem derruba o chão válido', () => {
  const bad = { id: 'bad', role: 'walkable', positions: [0, 0, 0], indices: [0, 1, 9] };
  const config = { surfaces: [quad('walkable'), bad] };
  assert.equal(supportOf(config).supported(0, 0), true);
  assert.equal(partitionCollision(config).stats.rejected, 1);
});
check('sem camada lateral declarada: comportamento anterior preservado', () => {
  const config = { surfaces: [quad('road'), quad('walkable', 20, 0)] };
  const s = supportOf(config);
  assert.equal(s.supported(0, 0), true);
  assert.equal(s.supported(20, 0), true);
  assert.equal(partitionCollision(config).stats.lateralDeclared, false);
});
check('escada (steps) continua chão para o suporte', () => {
  assert.equal(supportOf({ surfaces: [quad('steps')] }).supported(0, 0), true);
});
check('C2: supported com y só autoriza chão na janela dos pés (patamares empilhados)', () => {
  const quadY = (role, y, cx = 0, cz = 0) => ({
    id: role + '@' + y, role,
    positions: [cx - 5, y, cz - 5, cx + 5, y, cz - 5, cx + 5, y, cz + 5, cx - 5, y, cz + 5],
    indices: [0, 1, 2, 0, 2, 3],
  });
  // Baixa y=7 sob patamar da Alta y=68, mesma planta XZ.
  const s = supportOf({ surfaces: [quadY('walkable', 7), quadY('walkable', 68)] });
  assert.equal(s.supported(0, 0), true);        // planta XZ: qualquer nível
  assert.equal(s.supported(0, 0, 7), true);     // pés na Baixa, chão da Baixa
  assert.equal(s.supported(0, 0, 68), true);    // pés na Alta, chão da Alta
  assert.equal(s.supported(0, 0, 30), false);   // entre andares: nenhum autoriza
  // Só o patamar de cima: quem anda embaixo não é suportado por ele.
  const soAlta = supportOf({ surfaces: [quadY('walkable', 68)] });
  assert.equal(soAlta.supported(0, 0), true);
  assert.equal(soAlta.supported(0, 0, 7), false);
  // Janela: degrau até +0,35 sobe; descida até -1,0 autoriza; além, não.
  const chao = supportOf({ surfaces: [quadY('walkable', 10)] });
  assert.equal(chao.supported(0, 0, 9.7), true);
  assert.equal(chao.supported(0, 0, 9.6), false);
  assert.equal(chao.supported(0, 0, 11), true);
  assert.equal(chao.supported(0, 0, 11.1), false);
  // Extra dinâmico (streaming) propaga o y.
  const dyn = supportOf({ surfaces: [] });
  dyn.adicionar('setor', [quadY('authored_ground', 7, 50, 0)]);
  assert.equal(dyn.supported(50, 0, 7), true);
  assert.equal(dyn.supported(50, 0, 68), false);
});
check('coordenada absurda e mesh degenerada são rejeitadas nomeadas', () => {
  // 1e308 é finito: passava e ia ao trimesh como Float32 Infinity.
  const absurda = partitionCollision({ lateralCollision: [quad('lateral_collision', 1e308, 0, 'absurda')] });
  assert.equal(absurda.stats.lateralMeshes, 0);
  assert.equal(absurda.stats.rejected, 1);
  assert.match(absurda.reports[0].errors.join(' '), /teto de coordenada/);
  // Área zero: collider que não é parede nem chão, contado presente.
  const degenerada = { id: 'deg', role: 'walkable',
    positions: [0, 0, 0, 10, 0, 0, 20, 0, 0], indices: [0, 1, 2] };
  const partDeg = partitionCollision({ surfaces: [quad('walkable'), degenerada] });
  assert.equal(partDeg.stats.groundMeshes, 1);
  assert.equal(partDeg.stats.rejected, 1);
  assert.match(partDeg.reports[1].errors.join(' '), /degenerada/);
  // Teto exato segue válido; triângulo degenerado ao lado de real idem.
  assert.equal(partitionCollision(
    { lateralCollision: [quad('lateral_collision', 49995, 0, 'teto')] })
    .stats.lateralMeshes, 1);
  const mista = { ...quad('walkable'), indices: [0, 1, 2, 0, 2, 3, 0, 0, 0] };
  assert.equal(partitionCollision({ surfaces: [mista] }).stats.groundMeshes, 1);
});
check('lista malformada no config rejeita nomeada, sem lançar nem iterar string', () => {
  for (const config of [
    { surfaces: { a: 1 } }, { surfaces: 'abc' },
    { lateralCollision: { a: 1 } }, { lateralCollision: 'abc' },
    { surfaces: null }, { lateralCollision: null },
  ]) {
    const part = partitionCollision(config);
    assert.equal(part.stats.groundMeshes, 0);
    assert.equal(part.stats.lateralMeshes, 0);
    assert.equal(part.stats.rejected, 1);
    assert.match(part.reports[0].errors.join(' '), /deve ser lista de meshes/);
  }
  // Declarada malformada não é ausência; ausente segue não declarada.
  assert.equal(partitionCollision({ lateralCollision: 'abc' }).stats.lateralDeclared, true);
  assert.equal(partitionCollision({}).stats.lateralDeclared, false);
  // Chão válido ao lado da camada malformada segue suportando.
  const mista = { surfaces: [quad('walkable')], lateralCollision: { a: 1 } };
  assert.equal(supportOf(mista).supported(0, 0), true);
  assert.equal(partitionCollision(mista).stats.rejected, 1);
});
check('limiteQueda: ground malformado cai no fallback, item quebrado não derruba o válido', () => {
  const config = { spawn: [0, 68, 0] };
  const chao = { role: 'walkable', positions: [0, 7, 0, 1, 7, 0, 1, 7, 1] };
  // Antes: número/objeto não-iterável e item null lançavam TypeError.
  for (const ground of [42, {}, 'abc', [null], [undefined]])
    assert.equal(limiteQueda(config, ground), 48, String(ground));
  // Item quebrado ao lado de chão válido: o válido manda (7-5).
  assert.equal(limiteQueda(config, [null, chao]), 2);
  assert.equal(limiteQueda(config, [chao]), 2);
  // Terreno proxy segue fora do mínimo mesmo com item quebrado junto.
  const proxy = { role: 'terrain', positions: [0, -50, 0, 1, -50, 0, 1, -50, 1] };
  assert.equal(limiteQueda(config, [null, proxy, chao]), 2);
});
console.log(`${n}/${n} verdes`);
