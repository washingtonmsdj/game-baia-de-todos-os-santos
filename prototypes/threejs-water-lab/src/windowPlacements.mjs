// Lógica pura das janelas de fachada: recebe volumes de prédio (caixa
// orientada: centro XZ + meia-extensão + yaw + beiral) e devolve
// posições/orientações determinísticas. Sem THREE aqui, para testar em
// Node puro. Janela é vida de protótipo declarada: não afirma abertura
// real do prédio, só quebra a parede lisa.
//
// C2 (críticos cidade/instancing): janela segue a fachada real, não a
// bbox axis-aligned. A orientação vem da pegada (hull XZ dos vértices ->
// retângulo envolvente mínimo); caixa cuja pegada preenche mal o
// retângulo (L, cluster, triângulo) é rejeitada em vez de inventar
// fachada no ar/enterrada. Andar não passa do beiral estimado (maior Y
// cuja pegada ainda é a do prédio; telhado inclinado/caixa d'água fora).
// C3: tetos rateados proporcionalmente por caixa e por face antes de
// gerar — prédio/setor que estoura o teto mantém janela nas 4 faces e
// em todos os andares, sem fronteira reta da ordem de travessia.
import { ORCAMENTO_JANELAS } from './janelasOrcamentoCore.mjs';
import { COORD_MAX_M } from './minimapaCorredor.js';

export function hash01(text) {
  let hash = 2166136261;
  for (const char of String(text || '')) { hash ^= char.codePointAt(0); hash = Math.imul(hash, 16777619); }
  return (hash >>> 0) / 4294967295;
}

const RAZAO_PEGADA_MIN = 0.55;

// Vértices que o renderer realmente desenha: os de triângulo
// completo e não-degenerado (Mesh desenha TRIANGLES; sem índice, os
// triplos consecutivos). Vértice solto no dado (loose vertex do
// Blender, fora de qualquer face) não desenha nada, mas entrava na
// amostragem/bbox da coleta de janelas e da caixa-fonte do merge:
// pegada esticada até o vértice solto, razão de pegada derrubada e o
// prédio inteiro perdia as janelas (36 -> 0 na sonda, solto e
// fundido). O mesmo vale p/ vértice só referenciado por triângulo
// degenerado (índice repetido, dois vértices coincidentes ou três
// colineares exatos: área zero, nenhum fragmento — prédio só de
// linhas verticais nos cantos gerava 36 janelas flutuando, e spike
// colinear derrubava o prédio são de 36 p/ 0) ou pelo resto
// incompleto do índice
// (count % 3: o renderer ignora) — 48 -> 0 na sonda. Índice
// inválido (fora da posição/não-inteiro) invalida o triângulo
// inteiro. `intervalos` (opcional) limita aos trechos da sequência
// de índices/vértices que o renderer realmente desenha (drawRange ×
// grupos de material visível, na coleta de janelas): volume em grupo
// count 0 ou de material invisível não desenha, mas entrava na
// caixa/pegada do prédio solto e derrubava as janelas dele
// (36 -> 0 na sonda). Sem intervalos, a sequência inteira — o merge
// de cidade só funde drawRange inteiro com material único (grupos
// ignorados pelo renderer nesse caso).
export function indicesVerticesReferenciados(geometry, intervalos = null) {
  const posicao = geometry?.attributes?.position;
  const totalVertices = posicao?.count;
  if (!(totalVertices > 0)) return [];
  // Posição sem xyz por vértice não descreve volume: itemSize 1/2
  // desenha plano (componente ausente vale 0 no GL), mas
  // fromBufferAttribute lê o componente do vértice seguinte e
  // inventava pegada/caixa (itemSize 2: z ±7 de prédio plano em
  // z=0, janela flutuando). itemSize 4 segue válido (xyz + w
  // ignorado pelo shader); fora de inteiro 3..4, nenhum vértice
  // referenciado é prova de fachada/caixa.
  if (!Number.isInteger(posicao.itemSize) ||
      posicao.itemSize < 3 || posicao.itemSize > 4) return [];
  const array = geometry.index ? (geometry.index.array || []) : null;
  const totalTriplos = array ? array.length : totalVertices;
  const trechos = intervalos === null ? [[0, totalTriplos]]
    : (intervalos || []).map(([inicio, fim]) => [
        Math.min(totalTriplos, Math.max(0, Math.floor(inicio))),
        Math.min(totalTriplos, Math.max(0, Math.floor(fim))),
      ]).filter(([inicio, fim]) => fim - inicio >= 3);
  // Coincidência/colinearidade exata só sem morph: com
  // morphAttributes os vértices coincidentes/colineares na base
  // podem se separar no desenho. Sem tolerância: triângulo fino
  // com área não-zero desenha a lasca e segue contando — só o
  // produto vetorial exatamente zero é área zero provada.
  const confereDegenerado = posicao.itemSize >= 3 &&
    !geometry.morphAttributes?.position?.length;
  const degenerado = (a, b, c) => {
    const ax = posicao.getX(a), ay = posicao.getY(a), az = posicao.getZ(a);
    const bx = posicao.getX(b), by = posicao.getY(b), bz = posicao.getZ(b);
    const cx = posicao.getX(c), cy = posicao.getY(c), cz = posicao.getZ(c);
    if ((ax === bx && ay === by && az === bz) ||
        (bx === cx && by === cy && bz === cz) ||
        (ax === cx && ay === cy && az === cz)) return true;
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    return uy * vz - uz * vy === 0 &&
      uz * vx - ux * vz === 0 &&
      ux * vy - uy * vx === 0;
  };
  const vistos = new Set();
  const indices = [];
  for (const [inicio, fim] of trechos) {
    for (let i = inicio; i + 2 < fim; i += 3) {
      const a = array ? array[i] : i;
      const b = array ? array[i + 1] : i + 1;
      const c = array ? array[i + 2] : i + 2;
      if (![a, b, c].every((v) =>
        Number.isInteger(v) && v >= 0 && v < totalVertices)) continue;
      if (a === b || b === c || a === c) continue;
      if (confereDegenerado && degenerado(a, b, c)) continue;
      for (const v of [a, b, c]) {
        if (!vistos.has(v)) { vistos.add(v); indices.push(v); }
      }
    }
  }
  return indices;
}

// LOD desenha UM nível por distância (projectObject chama
// lod.update(camera), que liga a visibilidade de um nível só), mas
// traverse visita todos: o merge de cidade arrancava os níveis do
// LOD e fundia alto+baixo no mesmo substituto (os dois volumes
// desenhados sobrepostos p/ sempre, LOD vazio), e a coleta de
// janelas gerava caixa dos dois níveis do mesmo prédio (135
// janelas na sonda, contra as do nível próximo + vizinho). Estado
// único p/ os dois consumidores: null fora de LOD; dentro,
// `representante` só no nível mais próximo (levels[0], ordenado
// pelo addLevel) de todo LOD ancestral — é a caixa que descreve o
// prédio; nível distante é o mesmo volume simplificado e não gera
// caixa própria. Ancestral acima de `root` não conta (o substituto/
// grupo de janelas nasce sob a mesma raiz); root sendo o próprio
// LOD conta, porque o substituto nasceria filho dele fora dos
// níveis. LOD sem níveis declarados não tem representante: contido.
export function estadoLOD(object, root = null) {
  if (!object || object === root) return null;
  let filho = object;
  let dentro = false;
  for (let node = object.parent; node; node = node.parent) {
    if (node.isLOD) {
      dentro = true;
      if (node.levels?.[0]?.object !== filho) {
        return { representante: false };
      }
    }
    if (node === root) break;
    filho = node;
  }
  return dentro ? { representante: true } : null;
}

// Janela é plano vertical sobre retângulo XZ: só descreve a fachada
// se a transformação mantém o prédio em pé. Pitch/roll de 30° no mesh
// solto (ou ancestral) esticava a pegada XZ do volume inclinado com
// razão 1 e gerava 61–77 janelas verticais flutuando/cortando a
// fachada inclinada (36 no reto); shear XY idem (70). O caminho
// fundido já rejeitava inclinação do substituto, mas o solto e a
// sourceBox assada do merge (transformação da fonte) não tinham a
// régua. Fonte única p/ os três: eixos locais X/Z horizontais e
// ortogonais entre si, eixo Y vertical — seno até 0,05 (~2,9°, a
// mesma folga do fundido), normalizado p/ escala não-uniforme e
// yaw seguirem coletando. Espelho/escala negativa não inclina a
// parede e segue válido no solto (o fundido barra espelho à parte).
export function transformacaoEmPe(elements) {
  if (!elements || elements.length < 11) return false;
  const colunas = [0, 1, 2].map((i) => [
    elements[i * 4], elements[i * 4 + 1], elements[i * 4 + 2]]);
  const comprimentos = colunas.map(([x, y, z]) => Math.hypot(x, y, z));
  if (!comprimentos.every((l) => Number.isFinite(l) && l > 0)) return false;
  const [x, y, z] = colunas;
  if (Math.abs(x[1]) / comprimentos[0] > 0.05 ||
      Math.abs(z[1]) / comprimentos[2] > 0.05 ||
      Math.abs(y[0]) / comprimentos[1] > 0.05 ||
      Math.abs(y[2]) / comprimentos[1] > 0.05) return false;
  const ortogonalidade = Math.abs(x[0] * z[0] + x[1] * z[1] + x[2] * z[2]) /
    (comprimentos[0] * comprimentos[2]);
  return ortogonalidade <= 0.05;
}

// Amostra da pegada/beiral com teto, sem perder os cantos do prédio.
// O stride sozinho depende da ordem dos vértices no dado: mesh densa
// (20.008 referenciados, grade interna em y=7 + volume 14x15x10 no
// fim) amostrou só os cantos da esquerda e a caixa saiu centro
// x=-0,56, meia 5x6,44, yaw 90°, beiral 7 e 18 janelas, contra
// centro 0, meia 7x5, yaw 0, beiral 15 e 47 do volume são — solto e
// fundido/instanciado (sourceBoxOf duplicava o mesmo stride). Além
// do stride entram os extremos direcionais XZ (eixos e diagonais,
// o canto do retângulo rotacionado é extremo de alguma delas), com
// o ponto mais alto perto do extremo p/ o beiral enxergar o anel do
// topo. Extremo exige suporte: outro vértice na mesma vizinhança XZ
// (canto da base e do beiral dividem o XZ). Sem isso, 1 vértice-
// spike desenhado a quilômetros — que o stride hoje ignora e os
// bounds do rateio já tratam como fora do retângulo — viraria
// pegada e derrubaria as janelas do prédio são. `pontoEm(i)` pode
// devolver objeto reutilizado; quem guarda, copia. Sem stride
// (total <= teto) devolve todos os pontos finitos, como antes.
export const MAX_AMOSTRAS_PEGADA = 4096;
const DIRECOES_EXTREMAS_PEGADA = [[1, 0],
  [Math.SQRT1_2, Math.SQRT1_2], [0, 1], [-Math.SQRT1_2, Math.SQRT1_2]];
export function amostrarComExtremosSuportados(total, maxAmostras, pontoEm) {
  if (!Number.isInteger(total) || total <= 0 ||
      typeof pontoEm !== 'function') return [];
  const teto = Number.isInteger(maxAmostras) && maxAmostras > 0
    ? maxAmostras : MAX_AMOSTRAS_PEGADA;
  const stride = Math.max(1, Math.ceil(total / teto));
  const valido = (p) => p && Number.isFinite(p.x) &&
    Number.isFinite(p.y) && Number.isFinite(p.z);
  const copiar = (p) => ({ x: p.x, y: p.y, z: p.z });
  const amostras = [];
  if (stride === 1) {
    for (let i = 0; i < total; i++) {
      const ponto = pontoEm(i);
      if (valido(ponto)) amostras.push(copiar(ponto));
    }
    return amostras;
  }
  const indicesAmostrados = new Set();
  const suporte = new Map(); // célula XZ de 0,5 m -> contagem (teto 2)
  const celula = (v) => Math.round(v * 2);
  for (let i = 0; i < total; i++) {
    const ponto = pontoEm(i);
    if (!valido(ponto)) continue;
    if (i % stride === 0) {
      amostras.push(copiar(ponto));
      indicesAmostrados.add(i);
    }
    const chave = `${celula(ponto.x)},${celula(ponto.z)}`;
    suporte.set(chave, Math.min(2, (suporte.get(chave) || 0) + 1));
  }
  const suportado = (ponto) => {
    const cx = celula(ponto.x), cz = celula(ponto.z);
    // Coordenada absurda não é canto de prédio (o teto de janela é
    // 50 km) e célula fora do inteiro seguro faria vizinhos
    // colidirem na mesma chave, inventando suporte p/ spike.
    if (!Number.isSafeInteger(cx) || !Number.isSafeInteger(cz)) return false;
    let soma = 0;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        soma += suporte.get(`${cx + dx},${cz + dz}`) || 0;
        if (soma >= 2) return true;
      }
    }
    return false;
  };
  const limites = DIRECOES_EXTREMAS_PEGADA.map(() => [Infinity, -Infinity]);
  for (let i = 0; i < total; i++) {
    const ponto = pontoEm(i);
    if (!valido(ponto) || !suportado(ponto)) continue;
    DIRECOES_EXTREMAS_PEGADA.forEach(([dx, dz], d) => {
      const score = ponto.x * dx + ponto.z * dz;
      if (score < limites[d][0]) limites[d][0] = score;
      if (score > limites[d][1]) limites[d][1] = score;
    });
  }
  const candidatos = new Map();
  for (let i = 0; i < total; i++) {
    const ponto = pontoEm(i);
    if (!valido(ponto) || !suportado(ponto)) continue;
    DIRECOES_EXTREMAS_PEGADA.forEach(([dx, dz], d) => {
      const score = ponto.x * dx + ponto.z * dz;
      for (const sinal of [-1, 1]) {
        const limite = sinal < 0 ? limites[d][0] : limites[d][1];
        if (!Number.isFinite(limite)) continue;
        // Folga de 5 cm: beiral recuado da face extrema ainda é o
        // canto do topo; entre os candidatos vale o mais alto.
        if (sinal < 0 ? score > limite + 0.05 : score < limite - 0.05) continue;
        const chave = `${d}:${sinal}`;
        const atual = candidatos.get(chave);
        const distancia = Math.abs(score - limite);
        if (!atual || ponto.y > atual.ponto.y ||
            (ponto.y === atual.ponto.y && distancia < atual.distancia)) {
          candidatos.set(chave, { i, ponto: copiar(ponto), distancia });
        }
      }
    });
  }
  for (const candidato of candidatos.values()) {
    if (!indicesAmostrados.has(candidato.i)) amostras.push(candidato.ponto);
  }
  return amostras;
}

function hullXZ(points) {
  const seen = new Map();
  for (const p of points || []) {
    const x = Array.isArray(p) ? p[0] : p?.x, z = Array.isArray(p) ? p[1] : p?.z;
    if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
    seen.set(`${Math.round(x * 1000)},${Math.round(z * 1000)}`, [x, z]);
  }
  const pts = [...seen.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (pts.length < 3) return pts;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [], upper = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower.at(-2), lower.at(-1), p) <= 0) lower.pop();
    lower.push(p);
  }
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper.at(-2), upper.at(-1), p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop(); upper.pop();
  return lower.concat(upper);
}

function hullArea(hull) {
  let area2 = 0;
  for (let i = 0; i < hull.length; i++) {
    const [x1, z1] = hull[i], [x2, z2] = hull[(i + 1) % hull.length];
    area2 += x1 * z2 - x2 * z1;
  }
  return Math.abs(area2) / 2;
}

// Retângulo envolvente mínimo da pegada (rotating calipers sobre as
// arestas do hull). yaw no referencial do runtime: eixo local X do
// prédio em mundo = (cos yaw, -sin yaw), eixo local Z = (sin yaw,
// cos yaw) — o mesmo yaw que vira rotationY da janela na face +Z.
export function orientedFootprint(points) {
  const hull = hullXZ(points);
  if (hull.length < 3) return null;
  const area = hullArea(hull);
  if (!(area > 0)) return null;
  let best = null;
  for (let i = 0; i < hull.length; i++) {
    const [x1, z1] = hull[i], [x2, z2] = hull[(i + 1) % hull.length];
    const len = Math.hypot(x2 - x1, z2 - z1);
    if (!(len > 0)) continue;
    const ux = (x2 - x1) / len, uz = (z2 - z1) / len;
    const vx = -uz, vz = ux; // eixo local Z quando u é o eixo local X
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const [x, z] of hull) {
      const pu = x * ux + z * uz, pv = x * vx + z * vz;
      if (pu < minU) minU = pu; if (pu > maxU) maxU = pu;
      if (pv < minV) minV = pv; if (pv > maxV) maxV = pv;
    }
    const rectArea = (maxU - minU) * (maxV - minV);
    const yaw = Math.atan2(-uz, ux);
    if (!best || rectArea < best.rectArea - 1e-9 ||
        (Math.abs(rectArea - best.rectArea) <= 1e-9 && Math.abs(yaw) < Math.abs(best.yaw))) {
      const midU = (minU + maxU) / 2, midV = (minV + maxV) / 2;
      best = { rectArea, yaw,
        center: { x: ux * midU + vx * midV, z: uz * midU + vz * midV },
        halfExtents: { x: (maxU - minU) / 2, z: (maxV - minV) / 2 } };
    }
  }
  if (!best) return null;
  return { center: best.center, halfExtents: best.halfExtents, yaw: best.yaw,
    hullArea: area, footprintRatio: area / best.rectArea };
}

// Beiral: maior Y amostrado cuja pegada (hull XZ dos vértices naquela
// faixa de altura) ainda cobre >=80% da pegada do prédio. Telhado
// inclinado, caixa d'água e pavimento recuado encolhem a pegada e ficam
// acima do beiral — janela não nasce sobre o telhado. Sem faixa
// qualificada devolve null (quem chama usa max.y, comportamento antigo
// só para caixa sem vértices amostrados).
export function estimateEaveY(samples, footprintArea) {
  if (!samples?.length || !(footprintArea > 0)) return null;
  const bins = new Map();
  for (const s of samples) {
    if (!Number.isFinite(s?.x) || !Number.isFinite(s?.y) || !Number.isFinite(s?.z)) continue;
    const key = Math.round(s.y / 0.25);
    if (!bins.has(key)) bins.set(key, { maxY: s.y, points: [] });
    const bin = bins.get(key);
    bin.maxY = Math.max(bin.maxY, s.y);
    bin.points.push([s.x, s.z]);
  }
  let eave = null;
  for (const bin of bins.values()) {
    if (hullArea(hullXZ(bin.points)) >= 0.8 * footprintArea) {
      eave = eave === null ? bin.maxY : Math.max(eave, bin.maxY);
    }
  }
  return eave;
}

// sourceBoxes compacto (C5): Float32Array, stride fixo, 1 registro por
// mesh-fonte fundido — sem objeto por prédio retido pela vida do setor.
// [minX,minY,minZ,maxX,maxY,maxZ,centroX,centroZ,meiaX,meiaZ,yaw,beiral,razaoPegada]
export const SOURCE_BOX_STRIDE = 13;
export function encodeSourceBoxes(boxes) {
  const data = new Float32Array((boxes?.length || 0) * SOURCE_BOX_STRIDE);
  (boxes || []).forEach((box, i) => {
    const o = i * SOURCE_BOX_STRIDE;
    data[o] = box.min.x; data[o + 1] = box.min.y; data[o + 2] = box.min.z;
    data[o + 3] = box.max.x; data[o + 4] = box.max.y; data[o + 5] = box.max.z;
    data[o + 6] = box.center.x; data[o + 7] = box.center.z;
    data[o + 8] = box.halfExtents.x; data[o + 9] = box.halfExtents.z;
    data[o + 10] = box.yaw || 0;
    data[o + 11] = Number.isFinite(box.eaveY) ? box.eaveY : box.max.y;
    data[o + 12] = Number.isFinite(box.footprintRatio) ? box.footprintRatio : 0;
  });
  return data;
}
export function decodeSourceBoxes(data, names = []) {
  if (!data?.length) return [];
  // names null (config/save) lançava ao indexar em vez de cair no
  // padrão declarado (nome inventado por índice), como o ausente.
  const nomes = names ?? [];
  const boxes = [];
  for (let o = 0, i = 0; o + SOURCE_BOX_STRIDE <= data.length; o += SOURCE_BOX_STRIDE, i++) {
    boxes.push({ name: nomes[i] || `fonte-${i}`,
      min: { x: data[o], y: data[o + 1], z: data[o + 2] },
      max: { x: data[o + 3], y: data[o + 4], z: data[o + 5] },
      center: { x: data[o + 6], z: data[o + 7] },
      halfExtents: { x: data[o + 8], z: data[o + 9] },
      yaw: data[o + 10], eaveY: data[o + 11], footprintRatio: data[o + 12] });
  }
  return boxes;
}

// Rateio proporcional com maior resto; empate pelo índice (determinístico).
// Garante soma = min(total, soma dos pesos) e, se total cobre todos os
// pesos não-zero, cada um recebe ao menos 1.
function ratear(pesos, total) {
  const soma = pesos.reduce((a, b) => a + b, 0);
  const alvo = Math.min(Math.max(0, Math.floor(total)), soma);
  const quotas = pesos.map(() => 0);
  if (!alvo || !soma) return quotas;
  const restos = pesos.map((peso, i) => {
    const exato = (peso / soma) * alvo;
    quotas[i] = Math.min(peso, Math.floor(exato));
    return { i, resto: exato - Math.floor(exato) };
  });
  let falta = alvo - quotas.reduce((a, b) => a + b, 0);
  restos.sort((a, b) => b.resto - a.resto || a.i - b.i);
  for (const { i } of restos) {
    if (!falta) break;
    if (quotas[i] < pesos[i]) { quotas[i]++; falta--; }
  }
  const naoZero = pesos.map((p, i) => (p > 0 ? i : -1)).filter((i) => i >= 0);
  if (alvo >= naoZero.length) {
    for (const i of naoZero) {
      if (quotas[i] > 0) continue;
      const doador = quotas.indexOf(Math.max(...quotas));
      if (quotas[doador] > 1) { quotas[doador]--; quotas[i] = 1; }
    }
  }
  return quotas;
}

// Validação única da caixa que pode gerar janela (SSOT): quem mede
// bounds do setor p/ ratear orçamento usa a mesma geometria
// (centro/meia/yaw daqui, não o min/max cru), senão caixa rejeitada
// aqui (prédio gigante/absurdo) ou bbox envenenado por vértice-spike
// esticava os bounds até o jogador e o setor longe recebia o teto
// cheio de perto.
export function geometriaCaixaJanela(box) {
  const { min, max } = box || {};
  if (!min || !max) return null;
  // Caixa parcialmente NaN (centro.z, min.x) gerava placement NaN:
  // instancia invisivel queimando orcamento e bounding sphere NaN no
  // grupo inteiro. Geometria invalida rejeita, nao inventa fachada.
  if (![min.x, min.y, min.z, max.x, max.y, max.z].every(Number.isFinite) ||
      min.x > max.x || min.y > max.y || min.z > max.z) return null;
  if (box.center !== undefined &&
      !(Number.isFinite(box.center?.x) && Number.isFinite(box.center?.z))) return null;
  if (box.halfExtents !== undefined &&
      !(Number.isFinite(box.halfExtents?.x) && box.halfExtents.x > 0 &&
        Number.isFinite(box.halfExtents?.z) && box.halfExtents.z > 0)) return null;
  if (box.yaw !== undefined && !Number.isFinite(box.yaw)) return null;
  if (box.eaveY !== undefined && !Number.isFinite(box.eaveY)) return null;
  // Razão declarada mas inválida (NaN) não é "sem razão": rejeita em
  // vez de inventar fachada. Ausente (caixa legada/teste) segue aceita.
  // Razão é área do hull / área do retângulo: >1 é dado malformado
  // (tolerância só para erro de float do próprio cálculo).
  if (box.footprintRatio !== undefined &&
      !(Number.isFinite(box.footprintRatio) && box.footprintRatio >= RAZAO_PEGADA_MIN &&
        box.footprintRatio <= 1 + 1e-6)) return null;
  const center = box.center && Number.isFinite(box.center.x)
    ? box.center : { x: (min.x + max.x) / 2, z: (min.z + max.z) / 2 };
  const half = box.halfExtents && Number.isFinite(box.halfExtents.x)
    ? box.halfExtents : { x: (max.x - min.x) / 2, z: (max.z - min.z) / 2 };
  const yaw = Number.isFinite(box.yaw) ? box.yaw : 0;
  // Centro finito mas absurdo (setor/sourceBox com translação
  // corrompida, ex. x=1e9) passava em todas as checagens relativas
  // ao bbox e gerava janela queimando a fração mínima do orçamento
  // a 1e9 m do mapa — e a matriz de instância Float32 deslocava a
  // janela metros da fachada (espaçamento de 64 m nessa magnitude).
  // Mesmo teto de coordenada das redes/cidade/HUD (COORD_MAX_M),
  // sobre o centro de onde as janelas nascem — não sobre min/max
  // XZ crus, que um vértice-spike estica sem mover a fachada.
  if (Math.abs(center.x) > COORD_MAX_M ||
      Math.abs(center.z) > COORD_MAX_M) return null;
  // Centro/meia-extensões inconsistentes com o bbox inventavam fachada
  // longe do prédio: centro a 1 km gerava 47 janelas no ar e meia de
  // 44 m num prédio de 14x10 gerava 140, queimando o orçamento.
  // Retângulo orientado legítimo tem centro dentro do bbox
  // (tolerância p/ Float32/transformação do coletor) e área no máximo
  // a do bbox — o retângulo mínimo da pegada não supera o bbox, que
  // também a envolve; folga de 2% p/ o cisalhamento residual que o
  // coletor fundido aceita. Fora disso é dado malformado: rejeita.
  if (center.x < min.x - 0.05 || center.x > max.x + 0.05 ||
      center.z < min.z - 0.05 || center.z > max.z + 0.05) return null;
  if (4 * half.x * half.z >
      (max.x - min.x) * (max.z - min.z) * 1.02 + 1e-6) return null;
  // Área sozinha não basta: meia longa e fina (20 x 1,75 num prédio
  // de 14x10) tem a mesma área do bbox e gerava 99 de 140 janelas
  // fora do prédio. Lado do retângulo orientado legítimo é a faixa
  // de projeção da pegada num eixo, que nunca passa do diâmetro da
  // pegada — e o diâmetro não passa da diagonal do bbox. Folga de
  // 2% + 5 cm p/ Float32/escala residual do coletor, como na área.
  const diagonal = Math.hypot(max.x - min.x, max.z - min.z);
  if (half.x * 2 > diagonal * 1.02 + 0.05 ||
      half.z * 2 > diagonal * 1.02 + 0.05) return null;
  // Área/diagonal não conferem o yaw: meia 7x5 com yaw 0,3 num bbox
  // 14x10 passava nos dois e gerava 47 janelas, 18 fora do bbox do
  // prédio (yaw trocado/corrompido na sourceBox). O retângulo
  // orientado legítimo cabe no bbox que envolve a pegada: a meia-
  // extensão do AABB dele (|half.x·cos|+|half.z·sin| em X, trocado
  // em Z), somada ao centro, não passa de min/max. Folga de
  // 5 cm + 2% p/ Float32 e o cisalhamento residual que o coletor
  // fundido aceita, como nas checagens acima.
  const cosYaw = Math.abs(Math.cos(yaw)), sinYaw = Math.abs(Math.sin(yaw));
  const folgaContencao = 0.05 + 0.02 * Math.max(
    (max.x - min.x) / 2, (max.z - min.z) / 2);
  if (center.x - (half.x * cosYaw + half.z * sinYaw) < min.x - folgaContencao ||
      center.x + (half.x * cosYaw + half.z * sinYaw) > max.x + folgaContencao ||
      center.z - (half.x * sinYaw + half.z * cosYaw) < min.z - folgaContencao ||
      center.z + (half.x * sinYaw + half.z * cosYaw) > max.z + folgaContencao) {
    return null;
  }
  const width = half.x * 2, depth = half.z * 2;
  const top = Number.isFinite(box.eaveY) ? Math.min(max.y, box.eaveY) : max.y;
  // Idem no Y das janelas (min.y..beiral): prédio a y=1e9 com
  // altura sã gerava andar no céu queimando orçamento. Beiral
  // acima do topo segue clampado em top, como na geração.
  if (Math.abs(min.y) > COORD_MAX_M || Math.abs(top) > COORD_MAX_M) return null;
  const height = top - min.y;
  if (!(height >= 5) || !(width >= 3.5) || !(depth >= 3.5)) return null;
  if (width > 90 || depth > 90 || max.y - min.y > 70) return null;
  return { min, max, center, half, yaw, width, depth, top };
}

export function caixaElegivelJanela(box) {
  return geometriaCaixaJanela(box) !== null;
}

function candidatosDaCaixa(box) {
  const geo = geometriaCaixaJanela(box);
  if (!geo) return null;
  const { min, name = '' } = box;
  const { center, half, yaw, width, depth, top } = geo;
  const cos = Math.cos(yaw), sin = Math.sin(yaw);
  // Faces no referencial do prédio: normal local +Z/-Z/+X/-X.
  const faces = [
    { eixo: 'z', sinal: 1, span: width, fixo: half.z },
    { eixo: 'z', sinal: -1, span: width, fixo: -half.z },
    { eixo: 'x', sinal: 1, span: depth, fixo: half.x },
    { eixo: 'x', sinal: -1, span: depth, fixo: -half.x },
  ].map((face) => {
    const lista = [];
    if (face.span < 4.5) return lista;
    const cols = Math.floor((face.span - 1.8) / 2.5);
    if (cols < 1) return lista;
    for (let floorY = min.y + 2.6; floorY < top - 1.1; floorY += 3.0) {
      for (let col = 0; col < cols; col++) {
        const along = -face.span / 2 + (face.span / (cols + 1)) * (col + 1);
        const key = `${name}|${face.eixo}${face.sinal}|${Math.round(along * 2)}|${Math.round(floorY)}`;
        const roll = hash01(key);
        if (roll < 0.22) continue; // parede cega determinística
        const offset = 0.045 * face.sinal;
        const localX = face.eixo === 'z' ? along : face.fixo + offset;
        const localZ = face.eixo === 'z' ? face.fixo + offset : along;
        lista.push({
          x: center.x + localX * cos + localZ * sin,
          y: floorY,
          z: center.z - localX * sin + localZ * cos,
          rotationY: yaw + (face.eixo === 'z'
            ? (face.sinal > 0 ? 0 : Math.PI)
            : (face.sinal > 0 ? Math.PI / 2 : -Math.PI / 2)),
          lit: roll > 0.82, seed: roll,
        });
      }
    }
    return lista;
  });
  return faces;
}

export function computeWindowPlacements(boxes, opcoes = {}) {
  // Opções null lançavam na desestruturação em vez de cair no
  // padrão declarado (teto do orçamento), como o ausente.
  const { maxTotal: maxTotalBruto = ORCAMENTO_JANELAS.total,
    maxPerBox: maxPerBoxBruto = 140 } = opcoes ?? {};
  // Teto é contagem de instâncias: só número de verdade vale, e
  // fracionário vale o piso. Coagido inventava orçamento
  // (maxTotal true -> 1 janela, '10' -> 10) e maxPerBox 10,9
  // gerava 11, furando o teto declarado; Symbol ainda lançava na
  // comparação. Fora do contrato vale o inválido já declarado
  // (NaN/negativo: nenhuma janela); Infinity segue sem teto, como
  // o rateio já tratava.
  const tetoContagem = (valor) => valor === Infinity ? Infinity
    : Number.isFinite(valor) ? Math.floor(valor) : 0;
  const maxTotal = tetoContagem(maxTotalBruto);
  const maxPerBox = tetoContagem(maxPerBoxBruto);
  if (!(maxTotal > 0) || !(maxPerBox > 0)) return [];
  const porCaixa = [];
  // Mesmo volume coletado duas vezes (OSM + detalhe sobrepostos, ou
  // fonte repetida no merge) gerava janela duplicada na mesma parede:
  // z-fighting e orçamento queimado. Dedupe pela geometria da caixa
  // (nome não entra: o mesmo prédio pode vir com nomes distintos).
  const vistas = new Set();
  // Dedupe de caixa não basta: cópias sobrepostas com topo/beiral
  // diferentes (OSM baixo + detalhe alto, mesma pegada) escapam da
  // chave e emitiam as janelas dos andares comuns duas vezes, no
  // mesmo plano. Placement repetido (posição + orientação do plano,
  // módulo π) sai uma vez só — filtrado antes do rateio, p/ a
  // duplicata não queimar orçamento nem quota de outro prédio.
  const placementsVistos = new Set();
  for (const box of boxes || []) {
    // Valida antes de marcar vista: caixa inválida (razão/beiral/yaw
    // NaN) com a mesma chave da válida envenenava o dedupe e a cópia
    // boa do mesmo prédio perdia todas as janelas.
    const faces = candidatosDaCaixa(box);
    if (!faces) continue;
    const centro = box.center && Number.isFinite(box.center.x)
      ? box.center : { x: (box.min.x + box.max.x) / 2, z: (box.min.z + box.max.z) / 2 };
    const meia = box.halfExtents && Number.isFinite(box.halfExtents.x)
      ? box.halfExtents : { x: (box.max.x - box.min.x) / 2, z: (box.max.z - box.min.z) / 2 };
    // Retângulo não tem eixo privilegiado: yaw+90° com meia-extensões
    // trocadas é o mesmo volume — forma canônica p/ o dedupe enxergar.
    let yawCanon = Number.isFinite(box.yaw)
      ? ((box.yaw % Math.PI) + Math.PI) % Math.PI : 0;
    let meiaX = meia.x, meiaZ = meia.z;
    if (yawCanon >= Math.PI / 2) {
      yawCanon -= Math.PI / 2;
      [meiaX, meiaZ] = [meiaZ, meiaX];
    }
    // Beiral acima do topo é clampado na geração (top = min(max.y,
    // eaveY)); a chave usa o mesmo valor clampado, senão a cópia com
    // eaveY=100 do mesmo prédio escapava do dedupe e duplicava janela.
    const chave = [centro.x, centro.z, meiaX, meiaZ, box.min.y,
      Number.isFinite(box.eaveY) ? Math.min(box.max.y, box.eaveY) : box.max.y, yawCanon]
      .map((v) => Math.round(v * 20)).join('|');
    if (vistas.has(chave)) continue;
    vistas.add(chave);
    const facesUnicas = faces.map((lista) => lista.filter((p) => {
      const rot = ((p.rotationY % Math.PI) + Math.PI) % Math.PI;
      const chaveP = [p.x, p.y, p.z, rot]
        .map((v) => Math.round(v * 1000)).join('|');
      if (placementsVistos.has(chaveP)) return false;
      placementsVistos.add(chaveP);
      return true;
    }));
    const total = facesUnicas.reduce((a, f) => a + f.length, 0);
    if (total) porCaixa.push({ faces: facesUnicas, total, teto: Math.min(maxPerBox, total) });
  }
  const quotasCaixa = ratear(porCaixa.map((c) => c.teto), maxTotal);
  const placements = [];
  porCaixa.forEach((caixa, i) => {
    const quotasFace = ratear(caixa.faces.map((f) => f.length), quotasCaixa[i]);
    caixa.faces.forEach((lista, f) => {
      const quota = quotasFace[f];
      // Amostragem sistemática sobre andar×coluna: cobre todos os
      // andares em vez de cortar o topo quando o teto estoura.
      for (let k = 0; k < quota; k++) {
        placements.push(lista[Math.floor(((k + 0.5) * lista.length) / quota)]);
      }
    });
  });
  return placements;
}
