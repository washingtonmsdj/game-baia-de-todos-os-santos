// Prova da composição usada no UrbanPlayer:
// createSupportIndex(partitionCollision(config).ground)
// Parede lateral vazada para config.surfaces NÃO pode suportar o jogador;
// chão autoral continua suportando; mesh inválida não vira chão.
import assert from 'node:assert/strict';
import { partitionCollision } from '../src/lateralCollision.js';
import { createSupportIndex } from '../src/supportIndex.js';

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
console.log(`${n}/${n} verdes`);
