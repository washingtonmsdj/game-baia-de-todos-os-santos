// Prova da composição usada no UrbanPlayer:
// createSupportIndex(partitionCollision(config).ground)
// Parede lateral vazada para config.surfaces NÃO pode suportar o jogador;
// chão autoral continua suportando; mesh inválida não vira chão.
import assert from 'node:assert/strict';
import { partitionCollision, validateLateralDocument, meshBounds,
  lateralClearanceGate, isLateralRole, LATERAL_ROLES } from '../src/lateralCollision.js';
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
check('getter hostil/mutante na partição degrada nomeado, são ao lado segue', () => {
  // Config ilegível numa camada não derruba a outra; mesh hostil
  // rejeita nomeada sem apagar o chão são.
  const configHostil = partitionCollision({
    get surfaces() { throw new Error('boom'); },
    lateralCollision: [quad('lateral_collision', 20, 0, 'parede')],
  });
  assert.equal(configHostil.stats.lateralMeshes, 1);
  assert.equal(configHostil.stats.rejected, 1);
  assert.match(configHostil.reports[0].errors.join(' '), /surfaces deve ser lista/);
  const meshHostil = partitionCollision({ surfaces: [
    { id: 'bad', role: 'walkable',
      get positions() { throw new Error('boom'); }, indices: [0, 1, 2] },
    quad('walkable'),
  ] });
  assert.equal(meshHostil.stats.groundMeshes, 1);
  assert.equal(meshHostil.stats.rejected, 1);
  // Mutante: validava y=0 e entregava y=999 ao suporte/Rapier.
  // Fotografia lida 1×: o validado é o entregue, bounds idem.
  let leituras = 0;
  const mutante = { id: 'mut', role: 'walkable', indices: [0, 1, 2, 0, 2, 3],
    get positions() {
      leituras++;
      const y = leituras === 1 ? 0 : 999;
      return [-5, y, -5, 5, y, -5, 5, y, 5, -5, y, 5];
    } };
  const partMut = partitionCollision({ surfaces: [mutante] });
  assert.equal(leituras, 1);
  assert.equal(partMut.ground[0].positions[1], 0);
  assert.equal(partMut.reports[0].bounds.hi[1], 0);
  // Role só texto: toString hostil não lança, objeto que devolve
  // 'lateral_collision' não vira parede sem role no dado.
  assert.equal(isLateralRole({ toString() { throw new Error('boom'); } }), false);
  assert.equal(isLateralRole({ toString: () => 'lateral_collision' }), false);
  assert.equal(isLateralRole(' Lateral_Collision '), true);
  // Vocabulário é só leitura: mutar a lista exportada não apaga
  // parede nem promove terreno a parede (Set exportado mutável
  // fazia os dois, para todo consumidor).
  assert.equal(Object.isFrozen(LATERAL_ROLES), true);
  assert.throws(() => LATERAL_ROLES.push('terrain'), TypeError);
  assert.throws(() => { LATERAL_ROLES[0] = 'terrain'; }, TypeError);
  assert.equal(isLateralRole('lateral_collision'), true);
  assert.equal(isLateralRole('terrain'), false);
  const partRoles = partitionCollision({
    surfaces: [quad('terrain', 0, 0), quad('lateral_collision', 20, 0, 'parede')] });
  assert.deepEqual(partRoles.ground.map(m => m.role), ['terrain']);
  assert.deepEqual(partRoles.lateral.map(m => m.role), ['lateral_collision']);
  // Bounds/gate na mesma régua: string/absurdo/hostil vale null,
  // distância ilegível não é folga provada (null segue sem-hit).
  assert.equal(meshBounds({ positions: '123456' }), null);
  assert.equal(meshBounds({ positions: [0, 0, 0, 1e308, 0, 0] }), null);
  assert.deepEqual(meshBounds(quad('walkable')),
    { lo: [-5, 0, -5], hi: [5, 0, 5] });
  assert.deepEqual(lateralClearanceGate('0.5'), { player: false, npc: false });
  assert.deepEqual(lateralClearanceGate(Symbol('x')), { player: false, npc: false });
  assert.deepEqual(lateralClearanceGate(null), { player: true, npc: true });
  assert.deepEqual(lateralClearanceGate(0.5), { player: true, npc: true });
  // Documento: meshes string não itera caractere, source hostil
  // reprova nomeado e o documento válido segue ok.
  const docBase = { schema: 'boas/lateral-collision-v1',
    source: { file: 'f', revision: 'r', sha256: 's' }, approved: false,
    meshes: [{ ...quad('lateral_collision'), sourceObject: 'parede' }] };
  assert.equal(validateLateralDocument(docBase).ok, true);
  const docString = validateLateralDocument({ ...docBase, meshes: 'abc' });
  assert.equal(docString.ok, false);
  assert.equal(docString.errors.length, 1);
  const docHostil = validateLateralDocument({ ...docBase,
    get source() { throw new Error('boom'); } });
  assert.equal(docHostil.ok, false);
  assert.match(docHostil.errors.join(' '), /proveniência/);
  // Lista revogada: o próprio Array.isArray lança nela — surfaces/
  // positions/meshes revogadas derrubavam a partição inteira com o
  // erro cru, inclusive a camada sã ao lado. Vale ilegível nomeado.
  const revogada = () => {
    const r = Proxy.revocable([], {}); r.revoke(); return r.proxy;
  };
  const partRev = partitionCollision({ surfaces: revogada(),
    lateralCollision: [quad('lateral_collision', 20, 0, 'parede')] });
  assert.equal(partRev.stats.lateralMeshes, 1);
  assert.equal(partRev.stats.rejected, 1);
  assert.match(partRev.reports[0].errors.join(' '), /surfaces deve ser lista/);
  const posRev = partitionCollision({ surfaces: [
    { ...quad('walkable'), positions: revogada() }, quad('walkable', 20, 0)] });
  assert.equal(posRev.stats.groundMeshes, 1);
  assert.equal(posRev.stats.rejected, 1);
  assert.equal(meshBounds({ positions: revogada() }), null);
  const docRev = validateLateralDocument({ ...docBase, meshes: revogada() });
  assert.equal(docRev.ok, false);
  assert.match(docRev.errors.join(' '), /meshes vazio/);
  // Identidade gigante não ecoa no relatório (teto 160 dos ecos
  // irmãos): vale sem-id, mesh sã segue chão; id no teto exato vale.
  const idGigante = partitionCollision({ surfaces: [
    quad('walkable', 0, 0, 'x'.repeat(100_000))] });
  assert.equal(idGigante.stats.groundMeshes, 1);
  assert.equal(idGigante.reports[0].id, 'walkable');
  assert.ok(JSON.stringify(idGigante.reports).length < 1000);
  const idTeto = partitionCollision({ surfaces: [
    quad('walkable', 0, 0, 'y'.repeat(160))] });
  assert.equal(idTeto.reports[0].id.length, 160);
  const roleGigante = partitionCollision({ surfaces: [
    quad('x'.repeat(100_000), 0, 0, 'sem-role')] });
  assert.equal(roleGigante.reports[0].role, null);
  assert.ok(JSON.stringify(roleGigante.reports).length < 1000);
});
check('limiteQueda: hostil/revogado degrada, chão são ao lado manda', () => {
  const config = { spawn: [0, 68, 0] };
  const chao = { role: 'walkable', positions: [0, 7, 0, 1, 7, 0, 1, 7, 1] };
  const hostil = (campo) => ({ role: 'walkable',
    positions: [0, 7, 0], [campo]: undefined,
    get [campo]() { throw new Error('boom'); } });
  // Antes: cada forma lançava o erro cru e o chão são ao lado se perdia.
  for (const item of [hostil('role'), hostil('positions')])
    assert.equal(limiteQueda(config, [item, chao]), 2);
  const lengthHostil = { role: 'walkable',
    positions: { get length() { throw new Error('boom'); } } };
  assert.equal(limiteQueda(config, [lengthHostil, chao]), 2);
  const p = [0, 7, 0];
  Object.defineProperty(p, '1', { get() { throw new Error('boom'); } });
  assert.equal(limiteQueda(config, [{ role: 'walkable', positions: p }, chao]), 2);
  const rev = Proxy.revocable(chao, {}); rev.revoke();
  assert.equal(limiteQueda(config, [rev.proxy, chao]), 2);
  const listaRev = Proxy.revocable([chao], {}); listaRev.revoke();
  assert.equal(limiteQueda(config, listaRev.proxy), 48); // fallback spawn-20
  // Spawn hostil/revogado: fallback declarado -20, sem lançar.
  assert.equal(limiteQueda({ get spawn() { throw new Error('boom'); } }, []), -20);
  const cfgRev = Proxy.revocable({ spawn: [0, 68, 0] }, {}); cfgRev.revoke();
  assert.equal(limiteQueda(cfgRev.proxy, []), -20);
  // Mutante: spawn e Y lidos 1×, o conferido é o usado.
  let leiturasSpawn = 0;
  const cfgMut = { get spawn() {
    leiturasSpawn++; return [0, leiturasSpawn === 1 ? 68 : 7, 0]; } };
  assert.equal(limiteQueda(cfgMut, []), 48);
  assert.equal(leiturasSpawn, 1);
  let leiturasY = 0;
  const pMut = [0, 0, 0];
  Object.defineProperty(pMut, '1', { get() {
    leiturasY++; return leiturasY === 1 ? 7 : -90; } });
  assert.equal(limiteQueda(config, [{ role: 'walkable', positions: pMut }]), 2);
  assert.equal(leiturasY, 1);
  // Vista tipada segue válida exata; string não inventa vértice.
  assert.equal(limiteQueda(config,
    [{ role: 'walkable', positions: new Float32Array([0, 7, 0]) }]), 2);
  assert.equal(limiteQueda(config,
    [{ role: 'walkable', positions: 'abc' }]), 48);
  // Contagem sem teto travava criacao/reset fotografando buraco:
  // lista esparsa gigante vale malformada (fallback spawn-20, sem
  // truncar e perder o chao mais baixo) e positions esparsa
  // gigante vale item sem chao provado, com o sao ao lado mandando.
  assert.equal(limiteQueda(config, new Array(50_000_000)), 48);
  const posGigante = new Array(50_000_000); posGigante[1] = -90;
  assert.equal(limiteQueda(config,
    [{ role: 'walkable', positions: posGigante }, chao]), 2);
  // No teto exato segue valendo: positions de 999.999 com Y sao.
  const posTeto = new Array(999_999); posTeto[1] = 7;
  assert.equal(limiteQueda(config,
    [{ role: 'walkable', positions: posTeto }]), 2);
});
check('contagem sem teto na partição rejeita nomeada, sem travar nem truncar', () => {
  // Lista de meshes esparsa gigante: malformada inteira (nunca
  // truncar e aprovar pela metade), rejeitada nomeada.
  const surfaces = [quad('walkable')]; surfaces.length = 50_000_000;
  const partLista = partitionCollision({ surfaces });
  assert.equal(partLista.stats.groundMeshes, 0);
  assert.equal(partLista.stats.rejected, 1);
  assert.match(partLista.reports[0].errors.join(' '), /deve ser lista de meshes/);
  // Camada lateral gigante não derruba o chão são ao lado.
  const lateral = [quad('lateral_collision')]; lateral.length = 50_000_000;
  const partLat = partitionCollision(
    { surfaces: [quad('walkable')], lateralCollision: lateral });
  assert.equal(partLat.stats.groundMeshes, 1);
  assert.equal(partLat.stats.lateralMeshes, 0);
  assert.equal(partLat.stats.lateralDeclared, true);
  assert.equal(partLat.stats.rejected, 1);
  // positions/indices esparsos gigantes: mesh rejeitada nomeada,
  // chão são ao lado segue suportando.
  for (const campo of ['positions', 'indices']) {
    const gigante = quad('walkable', 20, 0, 'gigante');
    gigante[campo] = [...gigante[campo]]; gigante[campo].length = 50_000_001;
    const part = partitionCollision({ surfaces: [quad('walkable'), gigante] });
    assert.equal(part.stats.groundMeshes, 1, campo);
    assert.equal(part.stats.rejected, 1, campo);
    assert.equal(supportOf({ surfaces: [quad('walkable'), gigante] })
      .supported(0, 0), true, campo);
  }
  // Bounds/documento na mesma régua; no teto exato segue valendo.
  const posGigante = [0, 0, 0]; posGigante.length = 50_000_001;
  assert.equal(meshBounds({ positions: posGigante }), null);
  assert.deepEqual(meshBounds({ positions: new Array(999_999).fill(0) }),
    { lo: [0, 0, 0], hi: [0, 0, 0] });
  const docBase = { schema: 'boas/lateral-collision-v1',
    source: { file: 'f', revision: 'r', sha256: 's' }, approved: false,
    meshes: [quad('lateral_collision')] };
  docBase.meshes.length = 50_000_000;
  assert.equal(validateLateralDocument(docBase).ok, false);
});
console.log(`${n}/${n} verdes`);
