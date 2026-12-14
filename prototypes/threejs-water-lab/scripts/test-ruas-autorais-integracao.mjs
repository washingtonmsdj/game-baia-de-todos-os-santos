// Integracao das ruas autorais (?ruas=1) + limite de queda.
// Roda no PC: node scripts/test-ruas-autorais-integracao.mjs
import {readFileSync} from 'node:fs';
import assert from 'node:assert';
import {validarAuthoredStreets, aplicarAuthoredStreets, camadasFisicas, amostradorPista, amostradorMalhas} from '../src/authoredStreets.js';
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
console.log(n + '/' + n + ' verdes');
