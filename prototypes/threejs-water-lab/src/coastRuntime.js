// Bay of All Saints — costa autoral no runtime (adaptador Three.js).
// Opt-in ?costa=1 enquanto a costa for candidata (approved:false).
//
// O que muda com a costa ligada, tudo a partir de public/data/coast/setores/ (global.json + sector_*.json com bytes/sha256 conferidos)
// (tools/world/build_coast.py, fonte única = coastline OSM):
//   - terreno sobre o mar sai (visual dos setores e colisão role terrain);
//   - parede de cais, fundo candidato, decks dos píeres B56, passarela do
//     Cairu e saídas da água entram com colisão igual ao visual;
//   - a contenção visual antiga (CAIS | contenção costeira, 3,6 m acima do
//     chão e sem colisão) e a espuma R30A8 do contorno antigo saem: a parede
//     e a espuma novas seguem a coastline;
//   - isWaterAt passa a ser ponto-no-polígono do mesmo dado;
//   - o oceano visual estende até a costa e a margem do shader recebe só
//     bordas reais (coast/shore-edge.json) — interface de dado, sem tocar o
//     shader.
import { createCoast, COAST_MESH_KINDS, fotoOceanBoundsCosta } from './coastCore.mjs';
import { criarControladorSetores, STREAMING_PADRAO, fotografarBoundsSetor, idSetorValido, setoresStreamingValidos } from './runtime/sectorStreamingCore.mjs';
import { arquivoRelativoPacoteValido } from './runtime/assetsCore.mjs';
import { mensagemDeErro, rotuloValorSeguro } from './erroCore.mjs';
import { parseJsonEstrito } from './runtime/jsonEstrito.mjs';
import { fotografarConfigColisao } from './geometriaQuadCore.mjs';
import { nomeObjeto } from './windowPlacements.mjs';

// Bounds de setor da costa: metadados do global quando existirem
// (build_coast.py passa a emitir bounds_xz/bytes/sha256); senão derivados
// do id i_j na grade origem [-512,-768], 256 m — mesma grade das ruas,
// confirmada em build_coast.py split_sectors. Derivação é declarada
// (boundsDerivados) no resumo, nunca fingida como metadado da fonte.
// Freeze fundo: origemXz mutável deixava importador deslocar a grade
// exportada e os bounds derivados de todo setor sem metadado iam
// junto (setor 2_3 de [0,0,256,256] p/ 10 km da costa), em silêncio
// p/ todo consumidor — mesma régua do retryBackoffMs do streaming.
export const COSTA_GRADE = Object.freeze({
  origemXz: Object.freeze([-512, -768]), tamanhoM: 256,
});
// Bounds pela fotografia SSOT do controlador de setores
// (fotografarBoundsSetor): mesmo teto de coordenada, comprimento
// conferido antes de copiar e ilegível vale null. A cópia local
// anterior espalhava a lista crua antes da checagem — bounds_xz
// esparso gigante materializava buraco a buraco — e o Array.isArray
// cru lançava com bounds revogado, derrubando o fallback declarado
// p/ merge global em vez do null.
// Campo lido uma única vez, protegido (mesma régua do controlador de
// setores): getter que lança derrubava o fallback declarado p/ merge
// global, e getter mutante de bounds_xz validava são e a cópia devolvia
// absurdo/invertido ([1e308,0,-1e308,10]) fora da régua conferida.
const ILEGIVEL = Symbol('campo-ilegivel');
const lerCampo = (obj, campo) => {
  try { return obj?.[campo]; } catch { return ILEGIVEL; }
};
// Status HTTP ecoado pela régua SSOT dos loaders irmãos
// (rotuloValorSeguro, teto de 160): status sem-protótipo/hostil
// lançava dentro do template e o catch declarava o erro trocado,
// e status texto de 1 MB ecoava inteiro no erro do snapshot.
const rotuloHttp = (resp) => {
  const status = lerCampo(resp, 'status');
  if (status === ILEGIVEL) return 'status-ilegivel';
  if (status === null || status === undefined) return 'sem-resposta';
  return rotuloValorSeguro(status).slice(0, 160);
};

export function boundsSetorCosta(entrada, glob = {}) {
  // Bounds declarados malformados (NaN/invertidos/ilegíveis) não viram
  // bounds nem derivação fingida: null declarado e o streaming visual
  // cai p/ merge global. Cópia fotografada antes de validar: o valor
  // conferido é o valor devolvido.
  const declarados = lerCampo(entrada, 'bounds_xz');
  if (declarados !== undefined)
    return {bounds_xz: fotografarBoundsSetor(declarados), derivado: false};
  const id = lerCampo(entrada, 'id');
  // Só texto curto casa a grade: String(id) cru lançava com id
  // sem-protótipo/toString hostil em vez do null declarado (fallback
  // p/ merge global), e id gigante era varrido inteiro pelo regex.
  const m = typeof id === 'string' && id.length <= 64
    ? /^(-?\d+)_(-?\d+)$/.exec(id) : null;
  if (!m) return {bounds_xz: null, derivado: false};
  // Global não-objeto (null) cai na grade declarada, sem lançar;
  // campo do global ilegível vale null, nunca grade fingida.
  const g = glob && typeof glob === 'object' ? glob : {};
  let origem = lerCampo(g, 'origin_xz');
  if (origem === ILEGIVEL) return {bounds_xz: null, derivado: false};
  if (!origem) {
    origem = lerCampo(g, 'origem_xz');
    if (origem === ILEGIVEL) return {bounds_xz: null, derivado: false};
  }
  if (!origem) origem = COSTA_GRADE.origemXz;
  let tamanho = lerCampo(g, 'sector_size_m');
  if (tamanho === ILEGIVEL) return {bounds_xz: null, derivado: false};
  if (tamanho === null || tamanho === undefined) {
    tamanho = lerCampo(g, 'tamanho_m');
    if (tamanho === ILEGIVEL) return {bounds_xz: null, derivado: false};
  }
  if (tamanho === null || tamanho === undefined) tamanho = COSTA_GRADE.tamanhoM;
  // Origem fotografada uma única vez: elemento mutante não deriva um
  // bounds e valida outro.
  let origemX, origemZ;
  try {
    if (!Array.isArray(origem) || origem.length < 2)
      return {bounds_xz: null, derivado: false};
    [origemX, origemZ] = origem;
  } catch { return {bounds_xz: null, derivado: false}; }
  if (!Number.isFinite(origemX) || !Number.isFinite(origemZ) ||
      !Number.isFinite(tamanho) || tamanho <= 0)
    return {bounds_xz: null, derivado: false};
  const i = Number(m[1]), j = Number(m[2]);
  // Origem/tamanho/id absurdos geravam bounds ±1e308/Infinity derivados:
  // derivado só vale se passar na mesma régua do declarado.
  const derivados = fotografarBoundsSetor([origemX + i * tamanho, origemZ + j * tamanho,
    origemX + (i + 1) * tamanho, origemZ + (j + 1) * tamanho]);
  return derivados
    ? {bounds_xz: derivados, derivado: true}
    : {bounds_xz: null, derivado: false};
}

// Pacote por setores (mesma grade de 256 m da rede de ruas): global.json +
// sector_i_j.json. A união dos setores é a malha exata (triângulo inteiro
// por setor, sem trinca).
//
// Streaming (onda 2 nº 9, D-9.2 ⭐): colisão/sampler/isWater/boat ficam
// RESIDENTES (setores somam ~900 KB; nado/mergulho/barco nunca encontram
// buraco) — por isso o download continua total e declarado em bytesBoot;
// o que streama é o VISUAL por setor (draw calls/memória de GPU), via
// criarObjetoCosta(THREE, costa, {streaming:true, posicaoInicial}).
// Sem streaming, objeto mesclado global como hoje.
export async function carregarCostaSetores(fetchFn, base = '/data/coast/setores/', opcoes = {}) {
  try {
    const r = await fetchFn(base + 'global.json');
    let tipoConteudo = null;
    try { tipoConteudo = r?.headers?.get?.('content-type'); } catch { /* ilegível vale ausente */ }
    if (lerCampo(r, 'ok') !== true || typeof tipoConteudo !== 'string' ||
        !tipoConteudo.includes('json'))
      return { costa: null, erro: `HTTP ${rotuloHttp(r)}` };
    const bufGlobal = await r.arrayBuffer();
    const glob = parseJsonEstrito(new TextDecoder().decode(bufGlobal)); // duplicada lava approved/setores
    const manifestoBytes = bufGlobal.byteLength;
    const meshes = [];
    if (!Array.isArray(glob.setores) || !glob.setores.length)
      throw new Error('global.json sem setores');
    // Setor duplicado duplicava malhas de colisão/sampler e quebrava o
    // controlador visual (id repetido) só na montagem: reprova na carga.
    const idsManifestos = new Set();
    for (const e of glob.setores) {
      if (!idSetorValido(e?.id) || idsManifestos.has(e.id) || !arquivoRelativoPacoteValido(e.file))
        throw new Error('global.json: setor inválido/duplicado: ' +
          rotuloValorSeguro(e?.id).slice(0, 160));
      idsManifestos.add(e.id);
    }
    const hashVerificado = Boolean(globalThis.crypto?.subtle);
    const resultadosSetores = await Promise.all(glob.setores.map(async (e) => {
      if (!Number.isInteger(e.bytes) || e.bytes < 0 || !/^[0-9a-f]{64}$/.test(e.sha256 || ''))
        throw new Error(`${e.file}: manifesto sem bytes/sha256 (regenerar build_coast.py)`);
      const rs = await fetchFn(base + e.file);
      if (lerCampo(rs, 'ok') !== true)
        throw new Error(`${e.file}: HTTP ${rotuloHttp(rs)}`);
      const buf = await rs.arrayBuffer();
      if (buf.byteLength !== e.bytes)
        throw new Error(`${e.file}: tamanho divergente (${buf.byteLength} != ${e.bytes})`);
      if (hashVerificado) {
        const h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))]
          .map(b => b.toString(16).padStart(2, '0')).join('');
        if (h !== e.sha256) throw new Error(`${e.file}: sha256 divergente`);
      }
      const s = parseJsonEstrito(new TextDecoder().decode(buf));
      // meshes vazio também reprova: o gerador só emite setor com
      // triângulo, e setor vazio residente declarava prontoEm no ponto
      // sem visual/colisão nenhum (outro setor supria o doc.meshes) —
      // mesma régua do manifesto das ruas autorais.
      if (s?.id !== e.id || !Array.isArray(s.meshes) || !s.meshes.length)
        throw new Error(`${e.file}: setor divergente/sem malhas (${rotuloValorSeguro(s?.id).slice(0, 160)}, esperado ${rotuloValorSeguro(e.id).slice(0, 160)})`);
      // bounds do arquivo do setor (quando presentes e válidos) vencem
      // a derivação; malformados viram null declarado, nunca bounds NaN.
      // Régua única boundsSetorCosta (s.id já conferido = e.id, então a
      // derivação sem bounds declarados é a mesma).
      const bounds = boundsSetorCosta(s, glob);
      return {
        info: {id: s.id, bounds_xz: bounds.bounds_xz, boundsDerivado: bounds.derivado,
          bytes: e.bytes, sha256: e.sha256, hashVerificado,
          triangulos: e.triangulos ?? null, draw_calls_mesclado: e.draw_calls_mesclado ?? null},
        meshes: s.meshes.map((m) => ({ ...m, setor: s.id })),
      };
    }));
    const setores = resultadosSetores.map((r) => r.info);
    // Promise.all preserva a ordem do manifesto nos resultados, mas
    // empurrar malhas num array comum dentro de cada download fazia
    // colisão/visual dependerem de qual setor respondesse primeiro.
    // Achatar só depois, na ordem declarada, mantém o pacote
    // determinístico em qualquer rede/tier (GTX 750 é piso, não teto).
    for (const r of resultadosSetores) meshes.push(...r.meshes);
    const coast = createCoast({ ...glob, meshes });
    if (!coast.ok) return { costa: null, erro: coast.problems.join('; ') };
    coast.setoresInfo = setores;
    coast.boundsDerivados = setores.some(s => s.boundsDerivado);
    const bytesSetores = setores.reduce((a, x) => a + x.bytes, 0);
    coast.resumoStreaming = {
      // Régua declarada D-9.2 (R4): costa fora do orçamento de redução
      // do boot — download total ~900 KB por colisão residente; o número
      // real vai registrado, não escondido.
      bytesBoot: manifestoBytes + bytesSetores,
      manifestoBytes, bytesSetores,
      colisaoResidente: true,
      motivo: 'colisão/sampler residentes (~900 KB); streaming é do visual por setor',
      boundsDerivados: coast.boundsDerivados,
      setores: setores.length,
      approved: false, hashVerificado,
      ...(hashVerificado ? {} : {aviso: 'WebCrypto ausente: só bytes conferidos'}),
    };
    return { costa: coast, erro: null, setores: setores.map(s => s.id), setoresInfo: setores,
      boundsDerivados: coast.boundsDerivados, resumoStreaming: coast.resumoStreaming };
  } catch (e) { return { costa: null, erro: mensagemDeErro(e) }; }
}

// Camadas derivadas do vocabulário SSOT do núcleo (coastCore): kind
// novo entra lá uma vez, não em listas paralelas que divergem.
const kindsDaCamada = (camada) => new Set(Object.entries(COAST_MESH_KINDS)
  .filter(([, c]) => c.camada === camada).map(([kind]) => kind));
const GROUND_KINDS = kindsDaCamada('chao');
const LATERAL_KINDS = kindsDaCamada('lateral');

// Colisão: terreno sobre o mar sai; chão e paredes da costa entram.
// Malhas vêm de `coast.meshes` (fotografia validada do createCoast),
// nunca de `coast.doc.meshes` cru: doc mutado após a validação não
// entra na colisão/visual sem gate nem diverge do sampler.
export function aplicarCostaColisao(config, coast) {
  const rel = { terrenoRecortado: [], chaoNovo: [], lateralNova: [], empilhadoSobreMar: [] };
  const surfaces = [];
  // Config fotografado (régua SSOT): getter hostil/chave desconhecida
  // lançava no spread, surfaces/lateralCollision string inventava
  // superfícies por caractere e elemento null derrubava o aplicar.
  const {foto: configFoto, lista} = fotografarConfigColisao(config);
  const nomeDe = (s) => {
    const nome = lerCampo(s, 'name');
    return typeof nome === 'string' && nome ? nome : null;
  };
  for (const s of lista('surfaces')) {
    const role = lerCampo(s, 'role');
    if (role !== 'terrain') {
      // chão não-terreno sobre o mar = nível empilhado sem decisão: só registra
      let n = 0; const P = lerCampo(s, 'positions'), I = lerCampo(s, 'indices');
      const listaOuVista = (v) => Array.isArray(v) || ArrayBuffer.isView(v);
      if (listaOuVista(P) && listaOuVista(I))
        for (let k = 0; k + 2 < I.length; k += 3) {
          const cx = (P[I[k] * 3] + P[I[k + 1] * 3] + P[I[k + 2] * 3]) / 3, cz = (P[I[k] * 3 + 2] + P[I[k + 1] * 3 + 2] + P[I[k + 2] * 3 + 2]) / 3;
          if (Number.isFinite(cx) && Number.isFinite(cz) && coast.isWater(cx, cz)) n++;
        }
      if (n) rel.empilhadoSobreMar.push({ name: nomeDe(s) || (typeof role === 'string' ? role : null),
        role: typeof role === 'string' ? role : null, triangulos: n });
      surfaces.push(s); continue;
    }
    const r = coast.clip(lerCampo(s, 'positions'), lerCampo(s, 'indices'));
    rel.terrenoRecortado.push({ name: nomeDe(s), ...r.stats });
    surfaces.push({ ...fotografarConfigColisao(s).foto,
      positions: Array.from(r.positions), indices: r.indices });
  }
  for (const m of coast.meshes) {
    if (!m.collision) continue;
    if (GROUND_KINDS.has(m.kind)) {
      surfaces.push({ name: `COSTA | ${m.id}`, role: m.kind === 'seabed' ? 'seabed' : 'walkable', positions: m.positions, indices: m.indices, approved: false });
      rel.chaoNovo.push(m.id);
    }
  }
  const lateralCollision = lista('lateralCollision');
  for (const m of coast.meshes) {
    if (!m.collision || !LATERAL_KINDS.has(m.kind)) continue;
    lateralCollision.push({ id: `COSTA | ${m.id}`, role: 'lateral_collision', sourceObject: m.id, sourceRevision: 'coast-authored-v1', positions: m.positions, indices: m.indices, approved: false });
    rel.lateralNova.push(m.id);
  }
  return { config: { ...configFoto, surfaces, lateralCollision }, relatorio: rel };
}

const MATERIAIS = {
  cais_pedra: { color: 0x8c8676, roughness: 0.95 },
  fundo_areia: { color: 0x7d7358, roughness: 1 },
  pier_madeira: { color: 0x6e5538, roughness: 0.9 },
  estaca_concreto: { color: 0x7a7a74, roughness: 0.95 },
  FOAM: { color: 0xf4f8f8, roughness: 0.6, transparent: true, opacity: 0.55, depthWrite: false },
};

// Visual da costa. Sem streaming: merge por material de todos os setores
// (~5 draws; medido na GTX 750). Com streaming (onda 2 nº 9): merge por
// material DENTRO de cada setor residente (a chave de lote ganha o setor:
// todos|material|tipo -> <setor>|material|tipo), controlador monta/
// desmonta subgrupos por distância; materiais compartilhados, geometria
// por setor descartada na descarga, espuma segue por setor com
// renderOrder=2. Teto orçado: +10 draws vs. hoje nas vistas waterfront
// (medir no PC). Colisão/sampler não passam por aqui: residentes.
export function criarObjetoCosta(THREE, coast, opcoes = {}) {
  const grupo = new THREE.Group();
  grupo.name = 'COSTA | autoral candidata';
  const mats = new Map();
  const materialDe = (material, tipo) => {
    const chave = material + '|' + tipo;
    if (!mats.has(chave)) {
      const def = MATERIAIS[material] || { color: 0x888888 };
      const mat = new THREE.MeshStandardMaterial({ ...def, side: tipo === 'foam' ? THREE.FrontSide : THREE.DoubleSide });
      mat.name = material === 'FOAM' ? 'COSTA | FOAM | pé do cais' : `COSTA | ${material}`;
      mats.set(chave, mat);
    }
    return mats.get(chave);
  };

  function montarLotes(setorId, meshes) {
    const sub = new THREE.Group();
    sub.name = 'COSTA | ' + (setorId ? 'setor ' + setorId : 'todos os setores');
    sub.userData = {setor: setorId, approved: false, triangulos: 0};
    const lotes = new Map();
    for (const m of meshes) {
      const tipo = m.kind === 'foam_strip' ? 'foam' : 'solido';
      // Chave estruturada, nunca texto concatenado p/ depois split('|'):
      // id de setor válido é texto não-vazio qualquer ('2|3' com bounds
      // declarados passava no loader/controlador) e o split trocava
      // material/tipo — espuma perdia FOAM/renderOrder e cais+espuma
      // viravam o mesmo lote/material errado.
      const key = JSON.stringify([setorId ?? null, m.material, tipo]);
      if (!lotes.has(key))
        lotes.set(key, {setor: setorId ?? 'todos', material: m.material, tipo, lista: []});
      lotes.get(key).lista.push(m);
    }
    for (const {setor, material, tipo, lista} of lotes.values()) {
      let nv = 0, ni = 0;
      for (const m of lista) { nv += m.positions.length; ni += m.indices.length; }
      const pos = new Float32Array(nv), idx = new Uint32Array(ni);
      let ov = 0, oi = 0;
      for (const m of lista) {
        pos.set(m.positions, ov);
        const base = ov / 3;
        for (let i = 0; i < m.indices.length; i++) idx[oi + i] = m.indices[i] + base;
        ov += m.positions.length; oi += m.indices.length;
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setIndex(new THREE.BufferAttribute(idx, 1));
      g.computeVertexNormals();
      g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, materialDe(material, tipo));
      mesh.name = tipo === 'foam' ? `COSTA | FOAM | setor ${setor}` : `COSTA | ${material} | setor ${setor}`;
      mesh.userData = { setores: [...new Set(lista.map((m) => m.setor))], kinds: [...new Set(lista.map((m) => m.kind))], status: 'candidate', approved: false };
      if (tipo === 'foam') mesh.renderOrder = 2;
      mesh.matrixAutoUpdate = false; mesh.updateMatrix();
      sub.add(mesh);
      sub.userData.triangulos += ni / 3;
    }
    return sub;
  }

  const stats = { drawCalls: 0, materiais: 0, triangulos: 0, setoresResidentes: [] };
  grupo.userData.stats = stats;
  grupo.userData.approved = false;
  const atualizarStats = () => {
    stats.drawCalls = 0; stats.triangulos = 0; stats.setoresResidentes = [];
    for (const sub of grupo.children) {
      stats.drawCalls += sub.children.length;
      stats.triangulos += sub.userData.triangulos || 0;
      if (sub.userData.setor) stats.setoresResidentes.push(sub.userData.setor);
    }
    stats.materiais = mats.size;
  };

  // Opções não-objeto (null de save/config) caem no padrão, sem lançar.
  const opts = opcoes && typeof opcoes === 'object' && !Array.isArray(opcoes)
    ? opcoes : {};
  // Contrato inteiro do controlador (SSOT): esparso/duplicado/bytes
  // absurdos caem no merge global declarado, não lançam na montagem.
  const streamingAtivo = opts.streaming === true && opts.posicaoInicial != null &&
    setoresStreamingValidos(coast.setoresInfo);
  if (!streamingAtivo) {
    grupo.add(montarLotes(null, coast.meshes));
    atualizarStats();
    grupo.userData.streaming = {ativo: false,
      motivo: opts.streaming === true ? 'sem posicaoInicial/setoresInfo: merge global declarado'
        : 'streaming visual desligado: merge global (comportamento atual)',
      colisaoResidente: true, boundsDerivados: Boolean(coast.boundsDerivados),
      stats: () => ({ativo: false, drawCalls: stats.drawCalls, colisaoResidente: true})};
    return grupo;
  }

  const malhasPorSetor = new Map();
  for (const m of coast.meshes) {
    if (!malhasPorSetor.has(m.setor)) malhasPorSetor.set(m.setor, []);
    malhasPorSetor.get(m.setor).push(m);
  }
  const subgrupos = new Map();
  const controlador = criarControladorSetores({
    setores: coast.setoresInfo,
    raioCargaM: opts.raioCargaM ?? STREAMING_PADRAO.raioCargaM,
    raioDescargaM: opts.raioDescargaM ?? STREAMING_PADRAO.raioDescargaM,
    concorrencia: opts.concorrencia ?? STREAMING_PADRAO.concorrencia,
    permanenciaMinimaMs: opts.permanenciaMinimaMs ?? STREAMING_PADRAO.permanenciaMinimaMs,
    // Recurso já residente (colisão/sampler): "carregar" só monta o
    // visual do setor; descarregar dispõe a geometria. Sem fetch novo.
    carregar: async (setor) => montarLotes(setor.id, malhasPorSetor.get(setor.id) || []),
    descarregar: (setor, sub) => { for (const mesh of sub.children) mesh.geometry.dispose(); },
    onCarregado: (setor, sub) => { subgrupos.set(setor.id, sub); grupo.add(sub); atualizarStats(); },
    onDescarregado: (setor) => {
      const sub = subgrupos.get(setor.id);
      if (sub) { subgrupos.delete(setor.id); grupo.remove(sub); }
      atualizarStats();
    },
  });
  controlador.update(opts.posicaoInicial);
  atualizarStats();
  grupo.userData.streaming = {
    ativo: true, controlador, colisaoResidente: true,
    boundsDerivados: Boolean(coast.boundsDerivados),
    update: pos => controlador.update(pos),
    ensureReadyAt: (pos, opts) => controlador.ensureReadyAt(pos, opts),
    prontoEm: pos => controlador.prontoEm(pos),
    stats: () => ({ativo: true, ...controlador.stats(), drawCalls: stats.drawCalls,
      triangulosResidentes: stats.triangulos, colisaoResidente: true,
      boundsDerivados: Boolean(coast.boundsDerivados), approved: false}),
  };
  return grupo;
}

const TERRENO = /terreno corrigido|terrain proxy/i;
const SUBSTITUIDOS = /CAIS \| contenção costeira|R30A8 \| FOAM/;
// GLTFLoader troca espaço por '_' e o nome do nó fica no grupo pai quando a
// malha tem várias primitivas: compara o nome normalizado do objeto e pais.
// Nome pela régua SSOT nomeObjeto (protegido, teto de prefixo): nome
// Symbol/hostil lançava na concatenação e derrubava o recorte inteiro
// (malha sã ao lado inclusa), e nome gigante era varrido inteiro pelos
// regex e ecoado inteiro em escondidos. Pai ilegível encerra a subida.
const nomeDe = (o) => {
  let n = '', p = o;
  for (let i = 0; i < 3 && p; i++) {
    n += ' ' + nomeObjeto(p);
    const pai = lerCampo(p, 'parent');
    p = pai === ILEGIVEL ? null : pai;
  }
  return n.replace(/_/g, ' ');
};

// Recorta o terreno visual de uma cena/setor e esconde o que a costa substitui.
export function recortarCenaPelaCosta(root, coast, THREE) {
  const rel = { malhas: 0, removidos: 0, cortados: 0, escondidos: [] };
  root.updateMatrixWorld?.(true);
  root.traverse((o) => {
    if (lerCampo(o, 'isMesh') !== true) return;
    const nome = nomeDe(o);
    if (SUBSTITUIDOS.test(nome)) { o.visible = false; rel.escondidos.push(nomeObjeto(o)); return; }
    if (!TERRENO.test(nome) || o.userData.__costaRecortado) return;
    const g = o.geometry;
    if (!g?.attributes?.position) return;
    // trabalha em mundo; devolve em local (setores podem ter matriz)
    const local = g.attributes.position.array;
    const world = new Float32Array(local.length);
    const v = new THREE.Vector3();
    for (let i = 0; i < local.length; i += 3) { v.set(local[i], local[i + 1], local[i + 2]).applyMatrix4(o.matrixWorld); world[i] = v.x; world[i + 1] = v.y; world[i + 2] = v.z; }
    const idx = g.index ? Array.from(g.index.array) : [...Array(local.length / 3).keys()];
    const r = coast.clip(world, idx);
    o.userData.__costaRecortado = true;
    if (!r.stats.removed && !r.stats.cut) return;
    const inv = o.matrixWorld.clone().invert();
    const out = new Float32Array(r.positions.length);
    for (let i = 0; i < out.length; i += 3) { v.set(r.positions[i], r.positions[i + 1], r.positions[i + 2]).applyMatrix4(inv); out[i] = v.x; out[i + 1] = v.y; out[i + 2] = v.z; }
    const ng = new THREE.BufferGeometry();
    ng.setAttribute('position', new THREE.BufferAttribute(out, 3));
    // atributos por vértice (uv/cor): os vértices novos herdam do mais próximo original não é
    // garantido; o terreno usa só posição+normal, então normal é recalculada.
    ng.setIndex(r.indices);
    ng.computeVertexNormals();
    o.geometry = ng;
    g.dispose?.();
    rel.malhas++; rel.removidos += r.stats.removed; rel.cortados += r.stats.cut;
  });
  return rel;
}

// Chão para o modo água/nado: sobre o mar só vale o chão da costa (fundo,
// decks, passarela, saídas); em terra, o chão oficial de sempre.
// Superfície fotografada pela régua SSOT do config (campo ilegível vale
// ausente): spread cru lançava em getter hostil/revogado — inclusive
// chave desconhecida — derrubando a composição no boot, e source
// Symbol lançava na concatenação enquanto source gigante ecoava
// inteiro no snapshot. Source só vale texto até o teto de identidade
// dos ecos irmãos (160); fora da régua vale o 'chao' declarado, nunca
// truncado fingindo a fonte do prefixo.
export function comporChaoComCosta(groundSurface, coast) {
  const foto = fotografarConfigColisao(groundSurface).foto;
  const source = typeof foto.source === 'string' && foto.source &&
    foto.source.length <= 160 ? foto.source : 'chao';
  return {
    ...foto,
    source: `${source}+costa`,
    sample(x, z, ceiling = Infinity, roadOnly = false) {
      if (coast.isWater(x, z)) return roadOnly ? null : coast.sample(x, z, ceiling);
      return typeof foto.sample === 'function'
        ? foto.sample(x, z, ceiling, roadOnly) ?? null : null;
    },
  };
}

// Mundo da água com a costa: oceano até a coastline, margem real, sem canal duplicado.
// Bounds vêm da fotografia do createCoast (`oceanBoundsCosta`), nunca
// de `coast.doc` cru: getter hostil lançava aqui e bounds lixo
// sobrescrevia os bounds sãos do mundo. Sem bounds válidos da costa,
// valem os do mundo (fallback declarado, como o null do dado).
export function mundoAguaComCosta(world, coast) {
  const b = fotoOceanBoundsCosta(lerCampo(coast, 'oceanBoundsCosta'));
  // Mundo fotografado pela mesma régua: spread cru lançava em getter
  // hostil/revogado de qualquer campo, mesmo com os bounds já
  // protegidos — campo ilegível vale ausente e o resto do mundo segue.
  const foto = fotografarConfigColisao(world).foto;
  return {
    ...foto,
    oceanBounds: b ?? foto.oceanBounds,
    shore_edge_url: '/data/coast/shore-edge.json',
    ocean_reaches_coast: true,
  };
}
