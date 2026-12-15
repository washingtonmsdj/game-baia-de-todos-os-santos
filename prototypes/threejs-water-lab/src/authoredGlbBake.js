// Prepara offline o recorte da cidade visual sob a rede autoral (o mesmo
// código do runtime: recortarCenaSobAutoral) e verifica que o pacote
// remonta exatamente a mesma geometria. Usado por scripts/bake-authored-glb-clip.mjs.
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {carregarRedeAutoral, recortarCenaSobAutoral, aplicarRecortePreparado, serializarRecortePreparado,
  AUTHORED_NETWORK_URL, FILTRO_RECORTE_CENA} from './authoredStreets.js';

const params = new URLSearchParams(location.search);
const GLB = '/assets/city/salvador_lacerda_mvp_r30a11_full.glb';
const log = m => { document.querySelector('#log').textContent += '\n' + m; };
const t0 = performance.now();
const rede = await carregarRedeAutoral(fetch.bind(window), AUTHORED_NETWORK_URL, {aceitarParcial: params.get('gate') === 'relatorio'});
if (!rede.doc) throw new Error('pacote: ' + rede.resumo.erro);
const doc = rede.doc;
const loader = new GLTFLoader();
const a = (await loader.loadAsync(GLB)).scene;
const gravar = {entradas: [], intocadas: []};
const t1 = performance.now();
const rel = recortarCenaSobAutoral(a, doc, FILTRO_RECORTE_CENA, {gravar});
const msVivo = performance.now() - t1;
const {json, bin} = serializarRecortePreparado(gravar.entradas, gravar.intocadas, doc.provenance.doc_sha256,
  {glb: GLB, bytes: null});
// verificação: segunda carga do GLB, recorte pelo pacote, geometria igual
const b = (await loader.loadAsync(GLB)).scene;
const pacote = {doc_sha256: json.doc_sha256, intocadas: gravar.intocadas,
  entradas: gravar.entradas};
const t2 = performance.now();
const relP = aplicarRecortePreparado(b, doc, pacote);
const msPreparado = performance.now() - t2;
const geoms = root => { const m = new Map(); root.traverse(o => { if (o.isMesh) m.set((o.parent?.name || '') + '/' + o.name + '#' + m.size, o.geometry.attributes.position.array); }); return m; };
const ga = geoms(a), gb = geoms(b);
let iguais = 0, diferentes = 0;
for (const [k, arr] of ga) { const o = gb.get(k); if (o && o.length === arr.length && o.every((v, i) => v === arr[i])) iguais++; else diferentes++; }
const bytesArr = Array.from(bin);
let b64 = ''; for (let i = 0; i < bin.length; i += 0x8000) b64 += String.fromCharCode.apply(null, bin.subarray(i, i + 0x8000));
window.__BAKE__ = {json, b64: btoa(b64), relatorio: {malhas_recortadas: rel.length, entradas: gravar.entradas.length,
  intocadas: gravar.intocadas.length, ms_recorte_vivo: Math.round(msVivo), ms_preparado: Math.round(msPreparado),
  preparadas: relP.preparadas, ao_vivo: relP.aoVivo, motivo_ao_vivo: relP.motivoAoVivo,
  verificacao: {malhas_iguais: iguais, malhas_diferentes: diferentes}, bin_bytes: bin.length,
  ms_total: Math.round(performance.now() - t0)}};
void bytesArr;
log(JSON.stringify(window.__BAKE__.relatorio, null, 1));
window.__BAKE_READY__ = true;
