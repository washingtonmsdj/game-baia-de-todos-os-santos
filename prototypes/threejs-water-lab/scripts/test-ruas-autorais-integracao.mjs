// Integracao das ruas autorais (?ruas=1) + limite de queda.
// Roda no PC: node scripts/test-ruas-autorais-integracao.mjs
import {readFileSync} from 'node:fs';
import assert from 'node:assert';
import {validarAuthoredStreets, aplicarAuthoredStreets, camadasFisicas, amostradorPista, amostradorMalhas, REPLACED_SLICE_ROLES, MATERIAL_GROUPS, RECORTE} from '../src/authoredStreets.js';
import {limiteQueda} from '../src/urbanPlayer.js';

let n = 0; const ok = (cond, msg) => { assert.ok(cond, msg); console.log('ok', ++n, msg); };
const doc = JSON.parse(readFileSync(new URL('../public/data/authored-streets/chile-ajuda-vassouras.json', import.meta.url), 'utf8'));
const slice = JSON.parse(readFileSync(new URL('../public/data/urban_slice.json', import.meta.url), 'utf8'));

ok(validarAuthoredStreets(doc).ok, 'dado autoral valida (schema/gates/approved=false)');
ok(doc.approved === false && slice.status === 'terrain_review', 'candidate/terrain_review intactos');

const {config, relatorio} = aplicarAuthoredStreets(slice, doc);
ok(!config.surfaces.some(s => ['road', 'curb', 'walkable'].includes(s.role)), 'fita antiga road/curb/walkable removida');
ok(config.surfaces.some(s => s.role === 'authored_ground'), 'chao autoral entra em surfaces');
ok((config.lateralCollision || []).length >= 1, 'lateral autoral entra em lateralCollision');
ok(relatorio.recortadas.length >= 1, 'terreno do slice recortado sob a cobertura');

const chao = amostradorMalhas(camadasFisicas(doc).ground)(slice.spawn[0], slice.spawn[2]);
ok(chao !== null && Math.abs(chao - 67.07) < 0.05, 'chao autoral no spawn ~67,07 m (medido ' + chao?.toFixed(2) + ')');
ok(Math.abs(chao - slice.spawn[1]) < 3, 'spawn ajustavel pelo dado (<3 m do spawn antigo)');

const pista = amostradorPista(doc);
ok(pista(slice.spawn[0], slice.spawn[2]) === null || pista(slice.spawn[0], slice.spawn[2]) > 60, 'amostrador de pista nao inventa chao fora da pista');

// Queda: limite abaixo do chao jogavel mais baixo, nao spawn-20.
const limiteCorredor = limiteQueda(config);
ok(limiteCorredor < 61 && limiteCorredor > 55, 'limite corredor ~60,5 m (chao min 65,5 - 5): ' + limiteCorredor.toFixed(2));
const redeBaixa = {spawn: [0, 68.36, 0], surfaces: [
  {role: 'authored_ground', positions: [0, 7.25, 0, 1, 7.25, 0, 0, 7.25, 1], indices: [0, 1, 2]},
  {role: 'terrain', positions: [0, -10, 0, 1, -10, 0, 0, -10, 1], indices: [0, 1, 2]},
]};
ok(Math.abs(limiteQueda(redeBaixa) - 2.25) < 1e-9, 'Cidade Baixa (7,25 m) nao reseta: limite 2,25 m, nao spawn-20=48,36');
ok(limiteQueda({spawn: [0, 68.36, 0], surfaces: []}) === 68.36 - 20, 'sem superficies, fallback declarado spawn-20');
// C3: limite nasce da particao real — mesh invalida (sem indices validos)
// ou lateral vazada com vertice a -100 m nao derruba o limite.
const comLixo = {spawn: [0, 68.36, 0], surfaces: [
  ...redeBaixa.surfaces,
  {role: 'authored_ground', positions: [0, -100, 0, 1, -100, 0, 0, -100, 1], indices: [0, 1, 9]},
  {role: 'lateral_collision', positions: [0, -100, 0, 1, -100, 0, 0, -100, 1], indices: [0, 1, 2]},
]};
ok(Math.abs(limiteQueda(comLixo) - 2.25) < 1e-9, 'mesh invalida/lateral a -100 m nao altera limiteQueda (particao, nao surfaces cru)');
// Vertice finito absurdo em mesh VALIDA (indices ok) nao nasce limite:
// -1e308 desligava o reset de queda para sempre, +1e308 sozinho
// resetava em loop e spawn NaN gerava limite NaN (comparacao falsa).
const meshY = (y) => ({role: 'authored_ground',
  positions: [0, y, 0, 1, y, 0, 0, y, 1], indices: [0, 1, 2]});
ok(Math.abs(limiteQueda({spawn: [0, 68.36, 0],
  surfaces: [meshY(7.25), meshY(-1e308), meshY(-10000)]}) - 2.25) < 1e-9,
  'Y absurdo em mesh valida nao derruba limiteQueda');
ok(limiteQueda({spawn: [0, 68.36, 0], surfaces: [meshY(1e308)]}) === 68.36 - 20,
  'so Y absurdo alto: fallback spawn-20, sem reset em loop');
ok(limiteQueda({spawn: [0, NaN, 0], surfaces: []}) === -20,
  'spawn NaN sem chao: limite finito declarado -20');
ok(limiteQueda({spawn: [0, 1e308, 0], surfaces: []}) === -20,
  'spawn absurdo sem chao: limite finito declarado -20');
ok(Math.abs(limiteQueda({spawn: [0, 68.36, 0],
  surfaces: [meshY(-16)]}) - -21) < 1e-9,
  'chao baixo legitimo (-16, batimetria) segue contando');
// Validador fail-closed: NaN/índice fora/mesh vazia não viram chão sumido.
// positions ausente/null com índices válidos lançava TypeError (a checagem
// de faixa lia positions.length sem guarda) em vez de reprovar nomeada.
for (const mesh of [
  {role: 'x', positions: [0,0,0, NaN,0,0, 0,0,1], indices: [0,1,2]},
  {role: 'x', positions: [0,0,0, 1,0,0, 0,0,1], indices: [0,1,99]},
  {role: 'x', positions: [], indices: []},
  {role: 'x', indices: [0,1,2]},
  {role: 'x', positions: null, indices: [0,1,2]},
]) ok(!validarAuthoredStreets({schema: 'boas/authored-streets-v1',
  approved: false, gates: {passed: true}, meshes: [mesh]}).ok,
  'mesh autoral inválida reprova nomeada');

// Vocabulário só leitura: Set exportado mutável deixava apagar 'road'
// (fita antiga sob a rua autoral) e somar 'terrain' (terreno removido
// sem recorte) para todo consumidor.
ok(Object.isFrozen(REPLACED_SLICE_ROLES) &&
  REPLACED_SLICE_ROLES.join(',') === 'road,curb,walkable',
  'vocabulario de papeis substituidos congelado e exato');
let mutacaoLancou = false;
try { REPLACED_SLICE_ROLES.push('terrain'); } catch { mutacaoLancou = true; }
ok(mutacaoLancou, 'push no vocabulario substituido lanca TypeError');
const reaplicado = aplicarAuthoredStreets(slice, doc);
ok(!reaplicado.config.surfaces.some(s => ['road', 'curb', 'walkable'].includes(s.role)),
  'fita antiga segue removida apos tentativa de mutacao');

// Mesma régua no vocabulário do contrato e nos parâmetros de recorte:
// apagar 'sidewalk' reprovava malha sã, somar role inventado aprovava
// malha fora do vocabulário e mutar RECORTE divergia do declive pré-calculado.
ok(Object.isFrozen(MATERIAL_GROUPS) && MATERIAL_GROUPS.sidewalk === 'calcada' &&
  Object.isFrozen(RECORTE) && RECORTE.acima_m === 5.0,
  'MATERIAL_GROUPS e RECORTE congelados e exatos');
let mutacaoGruposLancou = false;
try { delete MATERIAL_GROUPS.sidewalk; } catch { mutacaoGruposLancou = true; }
try { MATERIAL_GROUPS.heliporto = 'pista'; } catch { mutacaoGruposLancou = true; }
try { RECORTE.acima_m = 999; } catch { mutacaoGruposLancou = true; }
ok(mutacaoGruposLancou, 'mutacao em MATERIAL_GROUPS/RECORTE lanca TypeError');
const docRole = (role) => ({schema: 'boas/authored-streets-v1', approved: false,
  gates: {passed: true, hard_errors: []},
  meshes: [{layer: 'visual', role, collision: 'none',
    positions: [0, 0, 0, 1, 0, 0, 0, 0, 1], indices: [0, 1, 2]}]});
ok(validarAuthoredStreets(docRole('sidewalk')).ok &&
  !validarAuthoredStreets(docRole('heliporto')).ok && RECORTE.acima_m === 5.0,
  'contrato segue exato apos tentativa de mutacao');

console.log(n + '/' + n + ' verdes');
