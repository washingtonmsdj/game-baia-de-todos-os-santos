// Escala do runtime autoral (rede inteira): criacao do objeto sem estourar
// a pilha e recorte de terreno por celulas de 2 m com equivalencia em
// 20 mil pontos. Roda no PC: node scripts/test-authored-runtime-escala.mjs
// Sem mvp-network.json (gerado/ignorado), roda so a parte sintetica.
import {readFileSync, existsSync} from 'node:fs';
import assert from 'node:assert';
import {criarObjetoAuthoredStreets, criarCoberturaExata, recortarMalhaExata,
  camadasFisicas, amostradorMalhas} from '../src/authoredStreets.js';

let n = 0; const ok = (c, m) => { assert.ok(c, m); console.log('ok', ++n, m); };

// Sintetico: malha visual maior que o limite de argumentos do spread
// (calcada da rede inteira tem ~264 mil numeros; push(...pos) = RangeError).
const verts = 120000, pos = new Array(verts * 3).fill(0), idx = [];
for (let i = 0; i + 2 < verts; i += 3) idx.push(i, i + 1, i + 2);
const docSint = {id: 'sintetico', approved: false, decals: {items: []}, meshes: [
  {layer: 'visual', role: 'sidewalk', positions: pos, indices: idx},
  {layer: 'collision', collision: 'ground',
   positions: [0, 0, 0, 10, 0, 0, 0, 0, 10], indices: [0, 1, 2]},
]};
const obj = criarObjetoAuthoredStreets(docSint);
ok(obj.userData.stats.triangles === verts / 3, 'criarObjeto sintetico grande sem RangeError');
// Estrutura do streaming: grupo -> subgrupo (setor/rede inteira) -> mesh.
ok(obj.children[0].children[0].geometry.attributes.position.array instanceof Float32Array,
   'posicoes pre-alocadas Float32Array');

const rede = new URL('../public/world/releases/authored-streets/mvp-network.json', import.meta.url);
if (!existsSync(rede)) { console.log('sem mvp-network.json: rede inteira pulada'); process.exit(0); }
const doc = JSON.parse(readFileSync(rede, 'utf8'));
ok(doc.approved === false, 'rede candidata approved=false intacto');

let t = Date.now();
const objeto = criarObjetoAuthoredStreets(doc);
const msObjeto = Date.now() - t;
ok(objeto.userData.stats.triangles > 400000,
   `criarObjeto rede inteira ${objeto.userData.stats.triangles} tris em ${msObjeto} ms`);

t = Date.now();
const cob = criarCoberturaExata(doc);
console.log('cobertura', cob.tris.length, 'tris,', cob.cells.size, 'celulas 2m,', Date.now() - t, 'ms');

// Terreno sintetico 4 m sobre todos os bounds da rede (pior caso de area),
// seguindo a cota do chao autoral: o recorte so atua na faixa de altura
// RECORTE (-2/+5 m), entao y=0 fixo nao recortava a Cidade Alta e o teste
// media a diferenca de cota, nao a equivalencia do recorte. Vertice fora
// do chao herda a media dos vizinhos (superficie continua, sem degrau).
const B = cob.bounds, step = 4;
const nx = Math.round((B.maxX - B.minX) / step), nz = Math.round((B.maxZ - B.minZ) / step);
const chao = amostradorMalhas(camadasFisicas(doc).ground);
const alt = [];
for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++)
  alt.push(chao(B.minX + i * step, B.minZ + j * step));
for (let volta = 0; volta < Math.max(nx, nz); volta++) {
  let faltam = 0;
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
    const k = j * (nx + 1) + i; if (alt[k] != null) continue;
    const viz = [alt[k - 1], alt[k + 1], alt[k - nx - 1], alt[k + nx + 1]].filter(v => v != null);
    if (viz.length) alt[k] = viz.reduce((a, v) => a + v, 0) / viz.length; else faltam++;
  }
  if (!faltam) break;
}
const tp = [], ti = [];
for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++)
  tp.push(B.minX + i * step, alt[j * (nx + 1) + i] ?? 0, B.minZ + j * step);
for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
  const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
  ti.push(a, c, b, b, c, d);
}
t = Date.now();
const r = recortarMalhaExata({positions: tp, indices: ti}, cob);
const msRecorte = Date.now() - t;
console.log(`recorte bounds ${ti.length / 3} tris -> ${r.mesh.indices.length / 3} em ${msRecorte} ms (tocados ${r.tocados})`);
// Marcador da assinatura do vermelho conhecido declarado no agregador
// (run-tests-core.mjs): só sai quando o teto abaixo estoura, para o
// agregador distinguir esta falha de qualquer outra morte deste arquivo.
if (msRecorte >= 20000)
  console.log(`BOAS-VERMELHO-CONHECIDO: recorte-escala ms=${msRecorte} teto-ms=20000`);
ok(msRecorte < 20000, 'recorte da rede inteira em segundos, nao minutos');

// Equivalencia: 20 mil pontos deterministicos; dentro da cobertura autoral
// <=> fora do terreno recortado (discordancia so na faixa de fronteira).
const terreno = amostradorMalhas([r.mesh]);
let disc = 0;
for (let i = 0; i < 200; i++) for (let j = 0; j < 100; j++) {
  const x = B.minX + (B.maxX - B.minX) * (i + 0.5) / 200;
  const z = B.minZ + (B.maxZ - B.minZ) * (j + 0.5) / 100;
  if ((chao(x, z) != null) === (terreno(x, z) != null)) disc++;
}
console.log(`equivalencia 20000 pontos: ${disc} discordantes (${(100 * disc / 20000).toFixed(2)}%)`);
ok(disc / 20000 < 0.02, 'equivalencia >= 98% nos 20 mil pontos');
console.log(n + '/' + n + ' verdes');
