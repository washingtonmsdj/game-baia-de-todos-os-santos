import * as THREE from 'three';
import { createFacadeWindows } from './facadeWindows.js';
import { amostradorMalhas, amostradorPista } from './authoredStreets.js';

// Passe de vida visual barato (padrão ligado, ?vida=0 desliga): céu em
// gradiente + sol + nuvens instanciadas, névoa quente, mar visível a oeste,
// cor determinística nas fachadas e props instanciados (árvores, postes,
// floreiras, balizadores) ao longo das rotas. Tudo somado são ~10 draw
// calls; nada aqui aprova terreno/fachada — é vida de protótipo declarada.
const FACADE_PALETTE = [0xf6c453, 0xef8354, 0x7fb069, 0x4ea8de, 0xf28482,
  0xffd6a5, 0x90be6d, 0x43aa8b, 0xf9c74f, 0xe07a5f, 0x81b29a, 0xf2cc8f];
const FACADE_NAME = /(reboco|fachada|volumes osm|edificios identificados|edifícios identificados|predio|prédio|building|mercado|casarao|casarão)/i;
const PROTECTED_NAME = /(terreno|asfalto|guia|cais|contencao|fundo|areia|water|foam|halo|escada|inox|vidro|telha|madeira)/i;

function hashText(text) {
  let hash = 2166136261;
  for (const char of String(text || '')) { hash ^= char.codePointAt(0); hash = Math.imul(hash, 16777619); }
  return (hash >>> 0) / 4294967295;
}
function seeded(seed) {
  let value = seed >>> 0;
  return () => { value = (Math.imul(value, 1664525) + 1013904223) >>> 0; return value / 4294967296; };
}

export function tintFacadeMaterials(root) {
  let tinted = 0;
  const seen = new Set();
  root?.traverse?.((object) => {
    if (!object.isMesh) return;
    const wasArray = Array.isArray(object.material);
    const materials = wasArray ? object.material : [object.material];
    const mapped = materials.map((material) => {
      if (!material?.color || seen.has(material.uuid)) return material;
      seen.add(material.uuid);
      const name = `${material.name || ''} ${object.name || ''}`;
      if (!FACADE_NAME.test(name) || PROTECTED_NAME.test(material.name || '')) return material;
      const clone = material.clone();
      const palette = new THREE.Color(FACADE_PALETTE[Math.floor(hashText(name) * FACADE_PALETTE.length)]);
      // Mistura com a cor autoral: ganha vida sem apagar o material do Blender.
      clone.color.lerp(palette, 0.55);
      clone.roughness = Math.min(0.92, (clone.roughness ?? 0.85));
      tinted++;
      return clone;
    });
    object.material = wasArray ? mapped : mapped[0];
  });
  return tinted;
}

function routePoints(config, roadNetwork) {
  const points = [];
  const routes = config?.routes || [];
  for (const route of routes) {
    const pts = route.points || route.path || route.waypoints || [];
    for (const point of pts) {
      if (Array.isArray(point) && point.length >= 3) points.push(point);
      else if (point && Number.isFinite(point.x)) points.push([point.x, point.y || 0, point.z]);
    }
  }
  const edges = roadNetwork?.edges || roadNetwork?.arestas || [];
  for (const edge of edges) {
    const pts = edge.points || edge.geometry || edge.path || [];
    for (const point of pts) {
      if (Array.isArray(point) && point.length >= 3) points.push(point);
      else if (Array.isArray(point) && point.length === 2) points.push([point[0], 0, point[1]]);
    }
  }
  if (config?.spawn) points.push(config.spawn);
  if (config?.junction) points.push(config.junction);
  if (config?.crossing?.points) points.push(...config.crossing.points);
  return points;
}

function propPlacements(config, roadNetwork, sampleGround) {
  const random = seeded(20261214);
  const anchors = routePoints(config, roadNetwork);
  const placements = { trees: [], lamps: [], planters: [], bollards: [] };
  if (!anchors.length) return placements;
  const seen = new Set();
  let cursor = 0;
  for (let i = 0; i < anchors.length; i++) {
    const a = anchors[i];
    const b = anchors[(i + 1) % anchors.length];
    const dx = b[0] - a[0], dz = b[2] - a[2];
    const length = Math.hypot(dx, dz);
    if (!Number.isFinite(length) || length < 4 || length > 260) continue;
    const steps = Math.max(1, Math.floor(length / 16));
    for (let step = 0; step < steps; step++) {
      cursor++;
      const t = (step + 0.5) / steps;
      const side = cursor % 2 ? 1 : -1;
      const offset = 5.2 + random() * 1.6;
      const x = a[0] + dx * t + (-dz / length) * offset * side;
      const z = a[2] + dz * t + (dx / length) * offset * side;
      const key = `${Math.round(x / 7)},${Math.round(z / 7)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const ground = sampleGround ? sampleGround(x, z) : a[1];
      const y = Number.isFinite(ground) ? ground : a[1];
      if (!Number.isFinite(y) || y < 2 || y > 95) continue;
      const item = { x, y, z, scale: 0.85 + random() * 0.45, rotation: random() * Math.PI * 2 };
      if (cursor % 3 === 0) placements.lamps.push(item);
      else if (cursor % 5 === 0) placements.planters.push(item);
      else placements.trees.push(item);
      if (cursor % 4 === 0) placements.bollards.push({ ...item, x: x - (-dz / length) * 2.2 * side, z: z - (dx / length) * 2.2 * side });
    }
  }
  placements.trees = placements.trees.slice(0, 110);
  placements.lamps = placements.lamps.slice(0, 70);
  placements.planters = placements.planters.slice(0, 50);
  placements.bollards = placements.bollards.slice(0, 80);
  return placements;
}

// Props nas calcadas REAIS da rede autoral (rev.5): grade deterministica
// sobre os bounds da malha visual role=sidewalk; ponto so entra se o
// amostrador de calcada confirmar chao ali, longe da pista (>=1,1 m),
// fora de rampa de travessia, fora de pegada de predio candidata e sem
// degrau forte ao redor. Sem calcada no dado = sem prop (nada inventado).
export function authoredSidewalkPlacements(doc, { spacing = 15, focoPontos = null } = {}) {
  const meshes = doc?.meshes || [];
  const calcadas = meshes.filter((m) => m.layer === 'visual' && m.role === 'sidewalk');
  if (!calcadas.length) return null;
  const rampas = meshes.filter((m) => m.layer === 'visual' && m.role === 'ramp');
  const amostraCalcada = amostradorMalhas(calcadas);
  const amostraRampa = rampas.length ? amostradorMalhas(rampas) : () => null;
  const amostraPista = amostradorPista(doc);
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const m of calcadas) { const p = m.positions;
    for (let i = 0; i + 2 < p.length; i += 3) {
      if (p[i] < minX) minX = p[i]; if (p[i] > maxX) maxX = p[i];
      if (p[i + 2] < minZ) minZ = p[i + 2]; if (p[i + 2] > maxZ) maxZ = p[i + 2]; } }
  // Pegadas candidatas de predio (building_collision) indexadas em grade.
  const obstaculos = doc.building_collision?.obstacles || [];
  const gradeObs = new Map(); const csObs = 32;
  obstaculos.forEach((o, idx) => { const b = o.bounds; if (!b) return;
    for (let gx = Math.floor(b[0][0] / csObs); gx <= Math.floor(b[1][0] / csObs); gx++)
      for (let gz = Math.floor(b[0][2] / csObs); gz <= Math.floor(b[1][2] / csObs); gz++) {
        const k = gx + ',' + gz; if (!gradeObs.has(k)) gradeObs.set(k, []); gradeObs.get(k).push(idx); } });
  const dentroDePredio = (x, y, z) => {
    for (const idx of gradeObs.get(Math.floor(x / csObs) + ',' + Math.floor(z / csObs)) || []) {
      const b = obstaculos[idx].bounds;
      if (x >= b[0][0] - 0.6 && x <= b[1][0] + 0.6 && z >= b[0][2] - 0.6 && z <= b[1][2] + 0.6
        && y >= b[0][1] - 1 && y <= b[1][1]) return true; }
    return false; };
  // Pegada exata: ponto-no-poligono dos vertices da pegada candidata
  // (o AABB de predio diagonal cobre calcada/rua e rejeita prop em
  // calcada confirmada). Sem vertices no dado = AABB conservador.
  const dentroDePredioExato = (x, y, z) => {
    for (const o of obstaculos) { const b = o.bounds; if (!b) continue;
      if (x < b[0][0] - 0.6 || x > b[1][0] + 0.6
        || z < b[0][2] - 0.6 || z > b[1][2] + 0.6
        || y < b[0][1] - 1 || y > b[1][1]) continue;
      const v = o.vertices;
      if (!Array.isArray(v) || v.length < 9) return true;
      let dentro = false;
      for (let i = 0, j = v.length - 3; i < v.length; j = i, i += 3) {
        const xi = v[i], zi = v[i + 2], xj = v[j], zj = v[j + 2];
        if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / (zj - zi) + xi))
          dentro = !dentro;
      }
      if (dentro) return true;
    }
    return false; };
  const random = seeded(20261215);
  const placements = { trees: [], lamps: [], planters: [], bollards: [] };
  const stats = { candidatos: 0, aceitos: 0, semCalcada: 0, pertoDaPista: 0,
    emRampa: 0, emPredio: 0, degrau: 0, respiro: 0, bounds: { minX, maxX, minZ, maxZ } };
  // Candidatos = centroides dos triangulos da calcada (dentro dela por
  // construcao), deduplicados em grade de `spacing` m e embaralhados com
  // semente fixa p/ nao enviesar p/ os primeiros setores do pacote.
  const celulas = new Map();
  for (const m of calcadas) { const p = m.positions, idx = m.indices;
    for (let i = 0; i + 2 < idx.length; i += 3) {
      const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
      const x = (p[a] + p[b] + p[c]) / 3, z = (p[a + 2] + p[b + 2] + p[c + 2]) / 3;
      const k = Math.round(x / spacing) + ',' + Math.round(z / spacing);
      if (!celulas.has(k)) celulas.set(k, [x, z]); } }
  const candidatos = [...celulas.values()];
  for (let i = candidatos.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [candidatos[i], candidatos[j]] = [candidatos[j], candidatos[i]]; }
  for (const [x, z] of candidatos) {
      stats.candidatos++;
      const y = amostraCalcada(x, z);
      if (!Number.isFinite(y) || y < 2 || y > 95) { stats.semCalcada++; continue; }
      const yr = amostraRampa(x, z);
      if (Number.isFinite(yr) && Math.abs(yr - y) < 0.35) { stats.emRampa++; continue; }
      let rejeita = false;
      for (const [dx, dz] of [[1.1, 0], [-1.1, 0], [0, 1.1], [0, -1.1]]) {
        const yp = amostraPista(x + dx, z + dz);
        if (Number.isFinite(yp) && yp > y - 0.45) { rejeita = true; break; } }
      if (rejeita) { stats.pertoDaPista++; continue; }
      if (dentroDePredio(x, y, z)) { stats.emPredio++; continue; }
      for (const [dx, dz] of [[1.2, 0], [-1.2, 0], [0, 1.2], [0, -1.2]]) {
        const yc = amostraCalcada(x + dx, z + dz);
        if (Number.isFinite(yc) && Math.abs(yc - y) > 0.4) { rejeita = true; break; } }
      if (rejeita) { stats.degrau++; continue; }
      const r = random();
      if (r < 0.18) { stats.respiro++; continue; }
      const item = { x, y, z, scale: 0.85 + random() * 0.45, rotation: random() * Math.PI * 2 };
      if (r < 0.62) placements.trees.push(item);
      else if (r < 0.86) placements.lamps.push(item);
      else placements.planters.push(item);
      stats.aceitos++;
  }
  // Balizadores na borda calcada/pista derivada da geometria: aresta de
  // fronteira da malha de calcada (usada por 1 triangulo) com pista
  // confirmada do outro lado e abaixo do meio-fio. Sem borda com pista
  // no dado = sem balizador (nada inventado); direcao = angulo da aresta.
  const contagemAresta = new Map(); const arestas = new Map();
  const chaveVertice = (x, z) => Math.round(x * 20) + ',' + Math.round(z * 20);
  for (const m of calcadas) { const p = m.positions, idx = m.indices;
    for (let i = 0; i + 2 < idx.length; i += 3) {
      const vs = [idx[i], idx[i + 1], idx[i + 2]].map((v) => [p[v * 3], p[v * 3 + 2]]);
      for (let e = 0; e < 3; e++) {
        const a = vs[e], b = vs[(e + 1) % 3];
        const ka = chaveVertice(a[0], a[1]), kb = chaveVertice(b[0], b[1]);
        if (ka === kb) continue;
        const k = ka < kb ? ka + '|' + kb : kb + '|' + ka;
        contagemAresta.set(k, (contagemAresta.get(k) || 0) + 1);
        if (!arestas.has(k)) arestas.set(k, [a, b]);
      } } }
  stats.bordasCalcada = 0; stats.bordaSemPista = 0;
  const celulaBalizador = new Set();
  for (const [k, [a, b]] of arestas) {
    if (contagemAresta.get(k) !== 1) continue;
    const dx = b[0] - a[0], dz = b[1] - a[1], comp = Math.hypot(dx, dz);
    if (comp < 0.3) continue;
    stats.bordasCalcada++;
    const nx = -dz / comp, nz = dx / comp;
    const passos = Math.max(1, Math.floor(comp / 12));
    for (let s = 0; s < passos; s++) {
      const t = (s + 0.5) / passos, mx = a[0] + dx * t, mz = a[1] + dz * t;
      const celula = Math.round(mx / 9) + ',' + Math.round(mz / 9);
      if (celulaBalizador.has(celula)) continue;
      let colocado = false;
      for (const lado of [1, -1]) {
        const x = mx + nx * lado * 0.45, z = mz + nz * lado * 0.45;
        const y = amostraCalcada(x, z);
        if (!Number.isFinite(y) || y < 2 || y > 95) continue;
        // Pista do outro lado da borda, abaixo do meio-fio (sonda a
        // 1,6 m e 2,6 m p/ atravessar a guia); sem pista, nao e borda
        // de rua (pode ser fundo de lote/setor) e nao entra.
        let pistaAbaixo = false;
        for (const d of [1.6, 2.6]) {
          const yp = amostraPista(mx - nx * lado * d, mz - nz * lado * d);
          if (Number.isFinite(yp) && yp <= y - 0.05) { pistaAbaixo = true; break; } }
        if (!pistaAbaixo) continue;
        const ypDentro = amostraPista(x, z);
        if (Number.isFinite(ypDentro) && ypDentro > y - 0.45) continue;
        const yr = amostraRampa(x, z);
        if (Number.isFinite(yr) && Math.abs(yr - y) < 0.35) continue;
        if (dentroDePredio(x, y, z)) continue;
        placements.bollards.push({ x, y, z, scale: 1, rotation: Math.atan2(dz, dx) });
        celulaBalizador.add(celula); colocado = true; break;
      }
      if (!colocado) stats.bordaSemPista++;
    }
  }
  // Braco do poste voltado p/ a pista: sonda radial no amostrador de
  // pista (dado real) em 16 direcoes e raios crescentes; a media das
  // direcoes com pista confirmada abaixo da calcada define o rumo do
  // braco. Sem pista em ate 6,4 m = poste simetrico, sem braco
  // inventado (rotation segue aleatoria e a luz fica sobre o poste).
  stats.postesComBraco = 0; stats.postesSemPistaPerto = 0;
  for (const lamp of placements.lamps) {
    let dir = null;
    for (const raio of [2.2, 3.4, 4.8, 6.4]) {
      let somaX = 0, somaZ = 0, achados = 0;
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2, dx = Math.cos(a), dz = Math.sin(a);
        const yp = amostraPista(lamp.x + dx * raio, lamp.z + dz * raio);
        if (Number.isFinite(yp) && yp <= lamp.y - 0.05) { somaX += dx; somaZ += dz; achados++; }
      }
      if (achados) { const m = Math.hypot(somaX, somaZ);
        if (m > 0.01) dir = [somaX / m, somaZ / m]; break; }
    }
    if (dir) { lamp.braco = true; lamp.rotation = Math.atan2(-dir[1], dir[0]);
      stats.postesComBraco++; }
    else stats.postesSemPistaPerto++;
  }
  // Travessias reais do dado autoral: zebra dos decals + centroides
  // das rampas de travessia (malha role=ramp) + arestas de travessia
  // da navegacao pedestre, deduplicados em grade de 14 m. Balizador a
  // <=11 m de uma travessia vira REFORCADO (mais alto, emissivo) em
  // mesh proprio; sem travessia no dado, nenhum reforco inventado.
  const pontosTravessia=[];const celTravessia=new Set();
  const fontesTravessia={zebra:0,rampas:0,navegacao:0};
  const addTravessia=(x,z,fonte)=>{
    if(!Number.isFinite(x)||!Number.isFinite(z))return;
    const k=Math.round(x/14)+','+Math.round(z/14);
    if(celTravessia.has(k))return;
    celTravessia.add(k);pontosTravessia.push([x,z]);fontesTravessia[fonte]++;};
  for(const item of doc.decals?.items??[]){
    if(item.kind!=='zebra'||!item.quad?.length)continue;
    addTravessia(item.quad.reduce((a,p)=>a+p[0],0)/item.quad.length,
      item.quad.reduce((a,p)=>a+p[2],0)/item.quad.length,'zebra');}
  for(const m of rampas){const p=m.positions,idx=m.indices??[];
    for(let i=0;i+2<idx.length;i+=3){
      const a=idx[i]*3,b=idx[i+1]*3,c=idx[i+2]*3;
      addTravessia((p[a]+p[b]+p[c])/3,(p[a+2]+p[b+2]+p[c+2])/3,'rampas');}}
  const nosNav=new Map((doc.navigation?.nodes??[])
    .map(n=>[n.id,n.position]).filter(([,p])=>Array.isArray(p)));
  for(const e of doc.navigation?.edges??[]){
    if(!/cross|travess/i.test(e.kind??''))continue;
    const a=nosNav.get(e.from),b=nosNav.get(e.to);
    if(a&&b)addTravessia((a[0]+b[0])/2,(a[2]+b[2])/2,'navegacao');}
  stats.travessiasDetectadas=pontosTravessia.length;
  stats.fontesTravessia=fontesTravessia;
  if(pontosTravessia.length){
    const gradeTrav=new Map();
    for(const [x,z] of pontosTravessia){
      const k=Math.floor(x/22)+','+Math.floor(z/22);
      if(!gradeTrav.has(k))gradeTrav.set(k,[]);gradeTrav.get(k).push([x,z]);}
    for(const b of placements.bollards){
      let perto=false;
      for(let gx=Math.floor(b.x/22)-1;gx<=Math.floor(b.x/22)+1&&!perto;gx++)
        for(let gz=Math.floor(b.z/22)-1;gz<=Math.floor(b.z/22)+1&&!perto;gz++)
          for(const [x,z] of gradeTrav.get(gx+','+gz)??[])
            if(Math.hypot(b.x-x,b.z-z)<=11){perto=true;break;}
      if(perto)b.travessia=true;
    }
    // Reforcado sobrevive ao teto: ordena travessia primeiro (estavel).
    placements.bollards.sort((a,b)=>(b.travessia?1:0)-(a.travessia?1:0));
  }
  // Par flanqueando a boca da zebra: listras agrupadas por crossing,
  // eixo e bocas da aresta de travessia da navegacao (mesmo crossing
  // ou a mais perto do centro da zebra, <=6 m). Cada boca ganha DOIS
  // balizadores reforcados, um de cada lado da faixa (afastamento =
  // meia-largura real da zebra + 0,55 m), recuando p/ dentro da
  // calcada. Lado so entra se o amostrador confirmar calcada ali,
  // fora de rampa/predio e sem pista embaixo; par so entra INTEIRO —
  // um lado sem calcada no dado = nenhum dos dois, declarado nas
  // stats. Balizador existente a <=1,1 m do ponto conta como o lado
  // (vira reforcado de boca, sem duplicar). Mesmo mesh laranja da
  // rodada 5: nenhum draw call novo.
  stats.bocasZebra=0;stats.bocasZebraConfirmadas=0;stats.bocasZebraSemPar=0;
  stats.balizadoresBocaZebra=0;
  stats.bocasZebraMotivos={semCalcada:0,emRampa:0,pista:0,predio:0};
  const zebrasPorCrossing=new Map();
  for(const item of doc.decals?.items??[]){
    if(item.kind!=='zebra'||!item.quad?.length)continue;
    const id=item.crossing??'sem-crossing';
    if(!zebrasPorCrossing.has(id))zebrasPorCrossing.set(id,[]);
    zebrasPorCrossing.get(id).push(item);
  }
  for(const [crossingId,itens] of zebrasPorCrossing){
    const pts=itens.flatMap(i=>i.quad)
      .filter(p=>Number.isFinite(p?.[0])&&Number.isFinite(p?.[2]));
    if(pts.length<4)continue;
    const cx=pts.reduce((a,p)=>a+p[0],0)/pts.length;
    const cz=pts.reduce((a,p)=>a+p[2],0)/pts.length;
    let eixo=null;
    for(const e of doc.navigation?.edges??[]){
      if(!/cross|travess/i.test(e.kind??''))continue;
      const a=nosNav.get(e.from),b=nosNav.get(e.to);
      if(!a||!b)continue;
      const d=Math.hypot((a[0]+b[0])/2-cx,(a[2]+b[2])/2-cz);
      const mesmo=e.crossing===crossingId;
      if(mesmo){eixo={a,b};break;}
      if(d<=6&&(!eixo||d<eixo.d))eixo={a,b,d};
    }
    if(!eixo){stats.bocasZebraSemPar+=2;continue;}
    const dx=eixo.b[0]-eixo.a[0],dz=eixo.b[2]-eixo.a[2];
    const comp=Math.hypot(dx,dz);
    if(comp<1)continue;
    const ux=dx/comp,uz=dz/comp,px=-uz,pz=ux;
    const proj=pts.map(p=>(p[0]-cx)*px+(p[2]-cz)*pz);
    const meiaLargura=(Math.max(...proj)-Math.min(...proj))/2;
    for(const boca of [eixo.a,eixo.b]){
      stats.bocasZebra++;
      const fora=Math.sign((boca[0]-cx)*ux+(boca[2]-cz)*uz)||1;
      const lados=[];
      for(const lado of [1,-1]){
        let achado=null;
        for(const recuo of [0.25,0.85,1.45,2.05]){
          for(const extra of [0,0.6,1.2,1.8]){
            const afastamento=meiaLargura+0.55+extra;
            const x=boca[0]+px*lado*afastamento+ux*fora*recuo;
            const z=boca[2]+pz*lado*afastamento+uz*fora*recuo;
            const existente=placements.bollards
              .find(b=>Math.hypot(b.x-x,b.z-z)<=1.1);
            if(existente){achado={existente};break;}
            const y=amostraCalcada(x,z);
            if(!Number.isFinite(y)||y<2||y>95){stats.bocasZebraMotivos.semCalcada++;continue;}
            const yr=amostraRampa(x,z);
            if(Number.isFinite(yr)&&Math.abs(yr-y)<0.35){stats.bocasZebraMotivos.emRampa++;continue;}
            const yp=amostraPista(x,z);
            if(Number.isFinite(yp)&&yp>y-0.45){stats.bocasZebraMotivos.pista++;continue;}
            if(dentroDePredioExato(x,y,z)){stats.bocasZebraMotivos.predio++;continue;}
            achado={x,y,z,scale:1,rotation:Math.atan2(uz,ux),
              travessia:true,bocaZebra:true};
            break;
          }
          if(achado)break;
        }
        lados.push(achado);
      }
      if(lados.every(Boolean)){
        stats.bocasZebraConfirmadas++;
        for(const l of lados){
          if(l.existente){l.existente.travessia=true;l.existente.bocaZebra=true;}
          else placements.bollards.push(l);
          stats.balizadoresBocaZebra++;
        }
      }else stats.bocasZebraSemPar++;
    }
  }
  // Par nas bocas de travessia SEM zebra (crossing_unmarked da
  // navegacao): mesmo par inteiro da zebra, mas sem largura de faixa
  // no dado — o afastamento lateral e BUSCA por calcada confirmada
  // (1,0-2,8 m), nunca largura inventada. Boca duplicada (<=8 m de
  // outra ja vista) e travessia ja com zebra perto (<=14 m do centro)
  // nao ganham par novo. TETO PROPRIO de 24 bocas (48 balizadores).
  // Com foco do corredor (spawn/rotas do config, dado do jogo):
  // metade do teto vai p/ as bocas mais perto do corredor e metade
  // segue espalhada (stride) pelo resto da rede; sem foco, stride
  // puro como na rodada 7. Fora do teto fica declarado nas stats.
  // Mesmo mesh laranja: nenhum draw call novo.
  const TETO_BOCAS_SEM_ZEBRA=24;
  stats.arestasSemZebra=0;stats.bocasSemZebra=0;
  stats.bocasSemZebraCandidatas=0;stats.bocasSemZebraConfirmadas=0;
  stats.bocasSemZebraSemPar=0;stats.bocasSemZebraForaDoTeto=0;
  stats.bocasSemZebraDuplicadas=0;stats.bocasSemZebraComZebra=0;
  stats.balizadoresBocaSemZebra=0;stats.tetoBocasSemZebra=TETO_BOCAS_SEM_ZEBRA;
  stats.bocasSemZebraMotivos={semCalcada:0,emRampa:0,pista:0,predio:0};
  const centrosZebra=[...zebrasPorCrossing.values()].map(itens=>{
    const pts=itens.flatMap(i=>i.quad)
      .filter(p=>Number.isFinite(p?.[0])&&Number.isFinite(p?.[2]));
    return pts.length?[pts.reduce((a,p)=>a+p[0],0)/pts.length,
      pts.reduce((a,p)=>a+p[2],0)/pts.length]:null;}).filter(Boolean);
  const paresSemZebra=[];const bocasSemZebraVistas=[];
  const existentesReivindicados=new Set();
  for(const e of doc.navigation?.edges??[]){
    if(!/cross/i.test(e.kind??'')||!/unmarked|sem.?zebra/i.test(e.kind??''))continue;
    const a=nosNav.get(e.from),b=nosNav.get(e.to);
    if(!a||!b)continue;
    stats.arestasSemZebra++;
    const dx=b[0]-a[0],dz=b[2]-a[2],comp=Math.hypot(dx,dz);
    if(comp<3||comp>80)continue;
    const mx=(a[0]+b[0])/2,mz=(a[2]+b[2])/2;
    if(centrosZebra.some(c=>Math.hypot(c[0]-mx,c[1]-mz)<=14)){
      stats.bocasSemZebraComZebra++;continue;}
    const ux=dx/comp,uz=dz/comp,px=-uz,pz=ux;
    for(const boca of [a,b]){
      if(bocasSemZebraVistas.some(v=>Math.hypot(v[0]-boca[0],v[2]-boca[2])<=8)){
        stats.bocasSemZebraDuplicadas++;continue;}
      bocasSemZebraVistas.push(boca);
      stats.bocasSemZebra++;
      const fora=Math.sign((boca[0]-mx)*ux+(boca[2]-mz)*uz)||1;
      const lados=[];
      for(const lado of [1,-1]){
        let achado=null;
        for(const recuo of [0.25,0.85,1.45,2.05]){
          for(const afastamento of [1.0,1.6,2.2,2.8]){
            const x=boca[0]+px*lado*afastamento+ux*fora*recuo;
            const z=boca[2]+pz*lado*afastamento+uz*fora*recuo;
            const existente=placements.bollards
              .find(bb=>Math.hypot(bb.x-x,bb.z-z)<=1.1);
            if(existente){
              if(existente.bocaZebra||existentesReivindicados.has(existente))continue;
              achado={existente};break;}
            if(paresSemZebra.some(par=>par.lados.some(l=>!l.existente
              &&Math.hypot(l.x-x,l.z-z)<=1.1)))continue;
            const y=amostraCalcada(x,z);
            if(!Number.isFinite(y)||y<2||y>95){stats.bocasSemZebraMotivos.semCalcada++;continue;}
            const yr=amostraRampa(x,z);
            if(Number.isFinite(yr)&&Math.abs(yr-y)<0.35){stats.bocasSemZebraMotivos.emRampa++;continue;}
            const yp=amostraPista(x,z);
            if(Number.isFinite(yp)&&yp>y-0.45){stats.bocasSemZebraMotivos.pista++;continue;}
            if(dentroDePredioExato(x,y,z)){stats.bocasSemZebraMotivos.predio++;continue;}
            achado={x,y,z,scale:1,rotation:Math.atan2(uz,ux),
              travessia:true,bocaSemZebra:true};
            break;
          }
          if(achado)break;
        }
        lados.push(achado);
      }
      if(lados.every(Boolean)){
        for(const l of lados)if(l.existente)existentesReivindicados.add(l.existente);
        paresSemZebra.push({lados,boca:[boca[0],boca[2]]});
      }else stats.bocasSemZebraSemPar++;
    }
  }
  stats.bocasSemZebraCandidatas=paresSemZebra.length;
  const foco=(Array.isArray(focoPontos)?focoPontos:[])
    .filter(q=>Number.isFinite(q?.[0])&&Number.isFinite(q?.[2]));
  stats.focoCorredorPontos=foco.length;
  stats.bocasSemZebraPertoCorredor=0;
  stats.bocasSemZebraDistFocoMax=null;
  let paresSemZebraSel;
  if(paresSemZebra.length<=TETO_BOCAS_SEM_ZEBRA)paresSemZebraSel=paresSemZebra;
  else if(foco.length){
    for(const par of paresSemZebra)par.distFoco=Math.min(
      ...foco.map(q=>Math.hypot(par.boca[0]-q[0],par.boca[1]-q[2])));
    const metadePerto=Math.ceil(TETO_BOCAS_SEM_ZEBRA/2);
    const perto=[...paresSemZebra].sort((a,b)=>a.distFoco-b.distFoco)
      .slice(0,metadePerto);
    const resto=paresSemZebra.filter(par=>!perto.includes(par));
    const espalhadas=Array.from(
      {length:TETO_BOCAS_SEM_ZEBRA-perto.length},(_,i)=>
        resto[Math.floor(i*resto.length/(TETO_BOCAS_SEM_ZEBRA-perto.length))]);
    paresSemZebraSel=[...perto,...espalhadas];
    stats.bocasSemZebraPertoCorredor=perto.length;
    stats.bocasSemZebraDistFocoMax=Math.round(
      Math.max(...perto.map(par=>par.distFoco))*10)/10;
  }else paresSemZebraSel=Array.from({length:TETO_BOCAS_SEM_ZEBRA},(_,i)=>
      paresSemZebra[Math.floor(i*paresSemZebra.length/TETO_BOCAS_SEM_ZEBRA)]);
  stats.bocasSemZebraConfirmadas=paresSemZebraSel.length;
  stats.bocasSemZebraForaDoTeto=paresSemZebra.length-paresSemZebraSel.length;
  for(const par of paresSemZebraSel)for(const l of par.lados){
    if(l.existente){l.existente.travessia=true;l.existente.bocaSemZebra=true;}
    else placements.bollards.push(l);
    stats.balizadoresBocaSemZebra++;
  }
  if(stats.balizadoresBocaZebra||stats.balizadoresBocaSemZebra)
    placements.bollards.sort((a,b)=>
      ((b.bocaZebra?3:b.bocaSemZebra?2:b.travessia?1:0)
        -(a.bocaZebra?3:a.bocaSemZebra?2:a.travessia?1:0)));
  const cap = (lista, teto) => lista.length <= teto ? lista
    : lista.filter((_, i) => i % Math.ceil(lista.length / teto) === 0).slice(0, teto);
  placements.trees = cap(placements.trees, 420);
  placements.lamps = cap(placements.lamps, 300);
  placements.planters = cap(placements.planters, 160);
  // Teto sem derrubar o par da boca: boca entra primeiro, o resto
  // (reforcado de travessia + comum) volta ao stride da rodada 5 —
  // priorizar todo o reforcado enchia os 260 so de laranja.
  const prioritarios=placements.bollards.filter((b)=>b.bocaZebra||b.bocaSemZebra);
  const restoBalizadores=placements.bollards.filter((b)=>!b.bocaZebra&&!b.bocaSemZebra);
  placements.bollards=placements.bollards.length<=260?placements.bollards
    :[...prioritarios,...cap(restoBalizadores,Math.max(0,260-prioritarios.length))].slice(0,260);
  stats.balizadores = placements.bollards.length;
  stats.balizadoresTravessia = placements.bollards.filter((b) => b.travessia).length;
  stats.balizadoresBocaZebra = placements.bollards.filter((b) => b.bocaZebra).length;
  stats.balizadoresBocaSemZebra = placements.bollards.filter((b) => b.bocaSemZebra).length;
  stats.postesComBraco = placements.lamps.filter((l) => l.braco).length;
  return { placements, stats };
}

function instanced(geometry, material, items, place) {
  if (!items.length) return null;
  const mesh = new THREE.InstancedMesh(geometry, material, items.length);
  const matrix = new THREE.Matrix4(), quaternion = new THREE.Quaternion(),
    euler = new THREE.Euler(), scale = new THREE.Vector3(), position = new THREE.Vector3();
  items.forEach((item, index) => {
    place(item, position, euler, scale);
    quaternion.setFromEuler(euler);
    matrix.compose(position, quaternion, scale);
    mesh.setMatrixAt(index, matrix);
  });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere?.();
  mesh.frustumCulled = true;
  return mesh;
}

// Copa por trecho de rua (rodada 11): o placement nao carrega nome
// de rua, entao a familia da copa vem da celula espacial de 70 m
// (trecho/quadra) — arvores do mesmo trecho compartilham familia,
// como plantio de rua, e o tom varia por arvore. Familia florida
// (ipe) e rara de proposito. Deterministico, sem inventar especie
// por rua nomeada que o dado nao traz no placement.
const FAMILIAS_COPA = [
  { nome: 'verde-vivo', tons: [0x2e7d32, 0x43a047, 0x388e3c] },
  { nome: 'verde-escuro', tons: [0x1b5e20, 0x2e7d32, 0x33691e] },
  { nome: 'verde-claro', tons: [0x66bb6a, 0x81c784, 0x558b2f] },
  { nome: 'amarelado', tons: [0x9e9d24, 0xafb42b, 0x827717] },
  { nome: 'florido', tons: [0xec7fa5, 0xf2c230, 0xe58bb1] },
];
export function familiaCopaArvore(item) {
  const cx = Math.round((item?.x ?? 0) / 70), cz = Math.round((item?.z ?? 0) / 70);
  const h = hashText(`copa-trecho:${cx},${cz}`);
  if (h > 0.93) return FAMILIAS_COPA[4];
  return FAMILIAS_COPA[Math.floor(h / 0.93 * 4) % 4];
}
export function corCopaArvore(item) {
  const familia = familiaCopaArvore(item);
  const h = hashText(`copa-arvore:${Math.round((item?.x ?? 0) * 10)},${Math.round((item?.z ?? 0) * 10)}`);
  return familia.tons[Math.floor(h * familia.tons.length) % familia.tons.length];
}
// Sombra de contato falsa dos props (rodada 11): nao ha shadowMap no
// jogo (lane 5 provou desligado), entao cada prop ganha um disco
// escuro achatado no chao confirmado do placement, deslocado p/ o
// lado oposto ao sol da cena (-520,-620 -> sombra p/ +x/+z), raio
// pela altura/tipo. 1 InstancedMesh p/ todos os props.
const SOMBRA_DIR = (() => { const m = Math.hypot(520, 620); return [520 / m, 620 / m]; })();
export function sombrasContatoProps(placements) {
  const lista = [];
  const add = (item, tipo, raio, altura) => lista.push({
    x: item.x + SOMBRA_DIR[0] * altura * 0.22, y: item.y + 0.03,
    z: item.z + SOMBRA_DIR[1] * altura * 0.22,
    raio, alongamento: 1.35, rotacao: Math.atan2(SOMBRA_DIR[1], SOMBRA_DIR[0]), tipo });
  for (const t of placements?.trees ?? []) add(t, 'arvore', 1.85 * (t.scale ?? 1), 3.55 * (t.scale ?? 1));
  for (const l of placements?.lamps ?? []) add(l, 'poste', 0.55, 4.6);
  for (const f of placements?.planters ?? []) add(f, 'floreira', 1.0 * (f.scale ?? 1), 0.55);
  for (const b of placements?.bollards ?? []) add(b, 'balizador', 0.34, b.travessia ? 1.05 : 0.75);
  return lista;
}
// Pocas da chuva (rodada 11): so sobre calcada confirmada — derivam
// de floreiras/balizadores ja validados no placement, subconjunto
// deterministico, teto 140. So visiveis no clima chuva (+1 draw
// call declarado so ai, alem do Points da chuva).
export function pocasChuvaProps(placements) {
  const base = [...(placements?.planters ?? []), ...(placements?.bollards ?? [])];
  const lista = [];
  for (const item of base) {
    const h = hashText(`poca:${Math.round(item.x * 10)},${Math.round(item.z * 10)}`);
    if (h > 0.38) continue;
    lista.push({ x: item.x + (h - 0.19) * 3, y: item.y + 0.035,
      z: item.z + (0.19 - h) * 2.4, raio: 0.7 + h * 1.9,
      alongamento: 1.5 + h, rotacao: h * Math.PI });
    if (lista.length >= 140) break;
  }
  return lista;
}

// Reflexo de luz no chao molhado (rodadas 13-14): faixa emissiva
// alongada sob a luz do poste com braco (pista confirmada na sonda)
// e sob o balizador de travessia (1 InstancedMesh aditivo p/ todos,
// +1 draw call declarado so onde visivel). Poste sem braco nao
// ganha faixa: sem pista confirmada, direcao seria inventada. E
// brilho falso declarado, nao reflexo planar. Opacidade por clima:
// chuva calibrada 0,30 -> 0,24 (aditivo sobre asfalto escurecido +
// pocas ja somava brilho; -20% declarado, playtest confirma);
// crepusculo opt-in fraco, metade da chuva (0,12) — so aparece se o
// dono escolher esse clima; dia sem faixa (0). Rodada 15: nevoa
// opt-in ainda mais fraca (0,06 = metade do crepusculo, quarto da
// chuva) — umidade no chao sem fingir chuva; +1 draw call declarado
// so na nevoa, intensidade final e do playtest do dono.
export const REFLEXO_MOLHADO_OPACIDADE = {
  dia: 0, crepusculo: 0.12, nevoa: 0.06, chuva: 0.24,
};
export function reflexoMolhadoOpacidade(clima) {
  return REFLEXO_MOLHADO_OPACIDADE[clima] ?? 0;
}
export function reflexosMolhadosProps(placements) {
  const lista = [];
  for (const l of placements?.lamps ?? []) {
    if (!l.braco) continue;
    const dx = Math.cos(l.rotation), dz = -Math.sin(l.rotation);
    lista.push({ x: l.x + dx * 2.35, y: l.y + 0.045, z: l.z + dz * 2.35,
      raio: 0.22, alongamento: 6, rotacao: Math.atan2(dz, dx),
      tipo: 'poste', cor: 0xffc95c });
  }
  for (const b of placements?.bollards ?? []) {
    if (!b.travessia) continue;
    lista.push({ x: b.x, y: b.y + 0.045, z: b.z,
      raio: 0.16, alongamento: 4, rotacao: b.rotation ?? 0,
      tipo: 'balizador-travessia', cor: 0xff8c1a });
  }
  return lista;
}


// Brilho molhado (rodada 12): chuva escurece e baixa a rugosidade
// das superficies de rua (pista/sarjeta/calcada/meio-fio/decal do
// dado autoral + asfalto da cidade por nome), entao o sol/luz da
// cena desenha o brilho especular de asfalto molhado. Sem material
// novo alem do clone de registro, nenhum draw call novo; voltar ao
// dia restaura roughness/cor originais exatos. Nevoa/crepusculo
// molham de leve (umidade declarada), nada finge clima real.
export const MOLHADO_CLIMA = {
  dia: { roughness: 1, escurecer: 0 },
  crepusculo: { roughness: 0.94, escurecer: 0.02 },
  nevoa: { roughness: 0.82, escurecer: 0.05 },
  chuva: { roughness: 0.42, escurecer: 0.2 },
};
export function molhadoPorClima(clima) {
  return MOLHADO_CLIMA[clima] ?? MOLHADO_CLIMA.dia;
}
const ROLE_MOLHAVEL = new Set(['pista', 'sarjeta', 'calcada', 'meio_fio', 'decal']);
export function superficieMolhavel(object) {
  if (!object?.isMesh) return false;
  if (ROLE_MOLHAVEL.has(object.userData?.role)) return true;
  const mats = Array.isArray(object.material) ? object.material : [object.material];
  const nome = `${object.name || ''} ${mats.map((m) => m?.name || '').join(' ')}`;
  if (/(terreno|ground|chao|chão|water|agua|água|mar-baia|fachada|reboco|vidro|telha)/i.test(nome)) return false;
  return /(asfalto|paralelep|pista|calcada|calçada)/i.test(nome);
}
export function aplicarMolhadoMaterial(material, clima, original = null) {
  if (!material) return original;
  const orig = original ?? { roughness: material.roughness ?? 0.9,
    color: material.color?.clone?.() ?? null };
  const m = molhadoPorClima(clima);
  material.roughness = Math.min(1, Math.max(0.16, orig.roughness * m.roughness));
  if (material.color && orig.color) {
    material.color.copy(orig.color).lerp(new THREE.Color(0x2c3840), m.escurecer);
  }
  return orig;
}
// Sombra de contato dos predios (rodada 12): pegada candidata do
// building_collision (approved=false, declarada) deslocada p/ o lado
// oposto ao sol, deslocamento pela altura (teto 6 m), escala 1,03
// sobre o centro. Sem pegada no dado = sem sombra inventada; teto
// de 400 maiores pegadas, resto declarado no snapshot.
export function sombrasPredioContato(doc, { teto = 400 } = {}) {
  const obstaculos = doc?.building_collision?.obstacles ?? [];
  const lista = [];
  for (const o of obstaculos) {
    const b = o?.bounds;
    if (!Array.isArray(b) || !Array.isArray(b[0]) || !Array.isArray(b[1])) continue;
    const altura = b[1][1] - b[0][1];
    if (!Number.isFinite(altura) || altura < 2.5) continue;
    let pontos = [];
    const v = o.vertices;
    if (Array.isArray(v) && v.length >= 9) {
      for (let i = 0; i + 2 < v.length; i += 3) {
        const x = v[i], z = v[i + 2];
        if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
        const ult = pontos[pontos.length - 1];
        if (!ult || Math.hypot(x - ult[0], z - ult[1]) > 0.01) pontos.push([x, z]);
      }
      if (pontos.length > 1) {
        const [fx, fz] = pontos[0], [lx, lz] = pontos[pontos.length - 1];
        if (Math.hypot(fx - lx, fz - lz) <= 0.01) pontos.pop();
      }
    }
    if (pontos.length < 3) {
      pontos = [[b[0][0], b[0][2]], [b[1][0], b[0][2]],
        [b[1][0], b[1][2]], [b[0][0], b[1][2]]];
    }
    let area2 = 0;
    for (let i = 0, j = pontos.length - 1; i < pontos.length; j = i++) {
      area2 += (pontos[j][0] + pontos[i][0]) * (pontos[j][1] - pontos[i][1]);
    }
    const area = Math.abs(area2) / 2;
    if (!Number.isFinite(area) || area < 12) continue;
    const centro = [pontos.reduce((a, q) => a + q[0], 0) / pontos.length,
      pontos.reduce((a, q) => a + q[1], 0) / pontos.length];
    const deslocamento = Math.min(6, Math.max(0.8, altura * 0.28));
    lista.push({ altura, area, centro, baseY: b[0][1], deslocamento,
      pontos: pontos.map(([x, z]) => [
        centro[0] + (x - centro[0]) * 1.03 + SOMBRA_DIR[0] * deslocamento,
        centro[1] + (z - centro[1]) * 1.03 + SOMBRA_DIR[1] * deslocamento]) });
  }
  lista.sort((a, b2) => (b2.area - a.area)
    || (a.centro[0] - b2.centro[0]) || (a.centro[1] - b2.centro[1]));
  return { lista: lista.slice(0, teto), total: lista.length, teto };
}

export const CLIMAS_VIDA = ['dia', 'crepusculo', 'nevoa', 'chuva'];
const PALETAS_CLIMA = {
  dia: { bg: 0x9fd3e8, fog: 0xc7e3ee, fogNear: 220, fogFar: 900, top: 0x3f8fd2, horizon: 0xd9f0f7, warm: 0xffd9a0,
    sun: 0xffe9a8, sunY: 330, sunScale: 1, sunOpacity: 0.95, cloud: 0xffffff, cloudOpacity: 0.82,
    sea: 0x147d9e, seaEmissive: 0x06394d, seaEmissiveI: 0.55, lampI: 1.5, bollardI: 0.55, sombraI: 0.34, sombraPredioI: 0.26 },
  crepusculo: { bg: 0x5b6fa6, fog: 0xd9a37e, fogNear: 220, fogFar: 900, top: 0x2e4370, horizon: 0xf2b27d, warm: 0xff9a4d,
    sun: 0xffb35c, sunY: 95, sunScale: 46 / 34, sunOpacity: 0.95, cloud: 0xf6c9a8, cloudOpacity: 0.7,
    sea: 0x1a5f7d, seaEmissive: 0x8a4a1d, seaEmissiveI: 0.35, lampI: 2.6, bollardI: 1.1, sombraI: 0.3, sombraPredioI: 0.24 },
  nevoa: { bg: 0xc9d6da, fog: 0xd4dee0, fogNear: 55, fogFar: 430, top: 0x8fb2c4, horizon: 0xe6eeee, warm: 0xf2e3c2,
    sun: 0xfff2d0, sunY: 240, sunScale: 1.2, sunOpacity: 0.35, cloud: 0xe8eeee, cloudOpacity: 0.9,
    sea: 0x4d7d8c, seaEmissive: 0x2c4a52, seaEmissiveI: 0.3, lampI: 2.2, bollardI: 0.9, sombraI: 0.16, sombraPredioI: 0.12 },
  chuva: { bg: 0x7e939e, fog: 0x9db2ba, fogNear: 90, fogFar: 620, top: 0x4d6a7d, horizon: 0xb9c8cc, warm: 0xc9bfa8,
    sun: 0xe8e2cc, sunY: 260, sunScale: 1, sunOpacity: 0.18, cloud: 0x9fb2b8, cloudOpacity: 0.95,
    sea: 0x2c5f73, seaEmissive: 0x173c47, seaEmissiveI: 0.35, lampI: 2.4, bollardI: 1.0, sombraI: 0.12, sombraPredioI: 0.09 },
};

export function createVisualLife(scene, { config = null, roadNetwork = null, cityObject = null, sampleGround = null, authoredDoc = null, authoredFonte = null, lightScale = 0, crepusculo = false, clima = null } = {}) {
  // Crepusculo e passe visual OPT-IN declarado (?crepusculo=1 no main):
  // nao ha sistema de hora no dado, entao o padrao segue o dia das
  // rodadas anteriores e nada aqui finge horario real de Salvador.
  let climaAtual = CLIMAS_VIDA.includes(clima) ? clima : (crepusculo === true ? 'crepusculo' : 'dia');
  const paleta = () => PALETAS_CLIMA[climaAtual];
  const group = new THREE.Group();
  group.name = 'vida-visual';
  const random = seeded(731);
  let tintedMaterials = tintFacadeMaterials(cityObject);

  scene.background = new THREE.Color(paleta().bg);
  scene.fog = new THREE.Fog(paleta().fog, paleta().fogNear, paleta().fogFar);
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(980, 24, 12),
    new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { top: { value: new THREE.Color(paleta().top) },
        horizon: { value: new THREE.Color(paleta().horizon) },
        warm: { value: new THREE.Color(paleta().warm) } },
      vertexShader: 'varying vec3 vP; void main(){ vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
      // Includes de tonemapping/colorspace: sem eles o ShaderMaterial
      // escreve linear cru no framebuffer sRGB/ACES e o ceu fica mais
      // escuro que a cidade (mesmo defeito corrigido na agua, lane 6).
      fragmentShader: `varying vec3 vP; uniform vec3 top; uniform vec3 horizon; uniform vec3 warm;
        void main(){ float h=normalize(vP).y; vec3 c=mix(horizon,top,smoothstep(0.02,0.55,h));
        c=mix(warm,c,smoothstep(-0.08,0.16,h)); gl_FragColor=vec4(c,1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        }`,
    }));
  sky.name = 'ceu-gradiente';
  sky.frustumCulled = false;
  group.add(sky);

  const sun = new THREE.Mesh(new THREE.CircleGeometry(34, 28),
    new THREE.MeshBasicMaterial({ color: paleta().sun, fog: false, transparent: true, opacity: paleta().sunOpacity }));
  sun.position.set(-520, paleta().sunY, -620);
  sun.scale.setScalar(paleta().sunScale);
  sun.lookAt(0, 70, 0);
  group.add(sun);
  // Luz: o main ja tem hemi 2.5 + sol 2.8; somar hemi 0.55 + sol 1.15 aqui
  // lavava a cena (A/B rodada 2). Padrao sem luz duplicada; ?luzvida=1
  // religa na intensidade antiga, ?luzvida=0.5 metade (escala declarada).
  const escalaLuz = Number.isFinite(lightScale) ? Math.max(0, lightScale) : 0;
  if (escalaLuz > 0) {
    const sunLight = new THREE.DirectionalLight(0xffe3b3, 1.15 * escalaLuz);
    sunLight.position.set(-180, 260, -140);
    group.add(sunLight);
    group.add(new THREE.HemisphereLight(0xcfeaff, 0x8a7a5c, 0.55 * escalaLuz));
  }

  const clouds = [];
  for (let i = 0; i < 42; i++) clouds.push({ x: -650 + random() * 1300, y: 190 + random() * 130,
    z: -650 + random() * 1300, scale: 18 + random() * 34, rotation: random() * Math.PI });
  const cloudMesh = instanced(new THREE.SphereGeometry(1, 10, 7),
    new THREE.MeshStandardMaterial({ color: paleta().cloud, roughness: 1, transparent: true, opacity: paleta().cloudOpacity }),
    clouds, (item, position, euler, scale) => {
      position.set(item.x, item.y, item.z); euler.set(0, item.rotation, 0);
      scale.set(item.scale, item.scale * 0.24, item.scale * 0.55);
    });
  if (cloudMesh) { cloudMesh.name = 'nuvens-instanciadas'; group.add(cloudMesh); }

  const sea = new THREE.Mesh(new THREE.PlaneGeometry(620, 1050, 1, 1),
    new THREE.MeshStandardMaterial({ color: paleta().sea, roughness: 0.28, metalness: 0.05,
      emissive: paleta().seaEmissive, emissiveIntensity: paleta().seaEmissiveI, transparent: true, opacity: 0.96 }));
  sea.rotation.x = -Math.PI / 2;
  sea.position.set(-575, 0.3, -90);
  sea.name = 'mar-baia-visivel';
  group.add(sea);

  const autoral = authoredDoc ? authoredSidewalkPlacements(authoredDoc,
    { focoPontos: routePoints(config, null) }) : null;
  const usaAutoral = Boolean(autoral && autoral.stats.aceitos >= 20);
  const placements = usaAutoral ? autoral.placements
    : propPlacements(config, roadNetwork, sampleGround);
  const propsSource = usaAutoral
    ? (authoredFonte === 'rede' ? 'rede-autoral-calcadas' : 'corredor-autoral-calcadas')
    : 'rotas-corredor';
  const trunk = instanced(new THREE.CylinderGeometry(0.14, 0.22, 2.6, 7),
    new THREE.MeshStandardMaterial({ color: 0x6b4423, roughness: 0.95 }), placements.trees,
    (item, position, euler, scale) => { position.set(item.x, item.y + 1.3 * item.scale, item.z);
      euler.set(0, item.rotation, 0); scale.setScalar(item.scale); });
  const copasFamilias = {};
  for (const t of placements.trees) {
    const f = familiaCopaArvore(t).nome;
    copasFamilias[f] = (copasFamilias[f] ?? 0) + 1;
  }
  const canopy = instanced(new THREE.IcosahedronGeometry(1.55, 1),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, flatShading: true }), placements.trees,
    (item, position, euler, scale) => { position.set(item.x, item.y + 3.55 * item.scale, item.z);
      euler.set(0, item.rotation, 0); scale.set(item.scale, item.scale * 1.18, item.scale); });
  if (canopy) placements.trees.forEach((item, index) =>
    canopy.setColorAt(index, new THREE.Color(corCopaArvore(item))));
  if (canopy?.instanceColor) canopy.instanceColor.needsUpdate = true;
  const pole = instanced(new THREE.CylinderGeometry(0.07, 0.1, 4.6, 7),
    new THREE.MeshStandardMaterial({ color: 0x263238, roughness: 0.65 }), placements.lamps,
    (item, position, euler, scale) => { position.set(item.x, item.y + 2.3, item.z);
      euler.set(0, item.rotation, 0); scale.setScalar(1); });
  // Braco (1 InstancedMesh) so p/ poste com pista confirmada na sonda;
  // geometria ao longo de +X local, rotation mira a pista, luz na ponta.
  const lampsComBraco = placements.lamps.filter((item) => item.braco);
  const lampArm = instanced(new THREE.BoxGeometry(1.7, 0.09, 0.09).translate(0.85, 0, 0),
    new THREE.MeshStandardMaterial({ color: 0x263238, roughness: 0.65 }), lampsComBraco,
    (item, position, euler, scale) => { position.set(item.x, item.y + 4.58, item.z);
      euler.set(0, item.rotation, 0); scale.setScalar(1); });
  const lampHead = instanced(new THREE.SphereGeometry(0.24, 10, 8),
    new THREE.MeshStandardMaterial({ color: 0xfff3c4, emissive: 0xffc95c, emissiveIntensity: paleta().lampI }),
    placements.lamps,
    (item, position, euler, scale) => {
      const dx = item.braco ? Math.cos(item.rotation) * 1.65 : 0;
      const dz = item.braco ? -Math.sin(item.rotation) * 1.65 : 0;
      position.set(item.x + dx, item.y + (item.braco ? 4.62 : 4.72), item.z + dz);
      euler.set(0, 0, 0); scale.setScalar(1); });
  const planter = instanced(new THREE.BoxGeometry(1.5, 0.55, 0.65),
    new THREE.MeshStandardMaterial({ color: 0xb5542d, roughness: 0.85 }), placements.planters,
    (item, position, euler, scale) => { position.set(item.x, item.y + 0.3, item.z);
      euler.set(0, item.rotation, 0); scale.setScalar(item.scale); });
  const bollardsComuns = placements.bollards.filter((item) => !item.travessia);
  const bollardsTravessia = placements.bollards.filter((item) => item.travessia);
  const bollard = instanced(new THREE.CylinderGeometry(0.13, 0.13, 0.75, 9),
    new THREE.MeshStandardMaterial({ color: 0xf2c230, roughness: 0.55 }), bollardsComuns,
    (item, position, euler, scale) => { position.set(item.x, item.y + 0.38, item.z);
      euler.set(0, item.rotation, 0); scale.setScalar(1); });
  // Reforcado de travessia: mais alto/grosso e emissivo laranja p/
  // marcar a boca da travessia de longe (1 draw call a mais, so se
  // houver travessia real perto de balizador no dado).
  const bollardTravessia = instanced(new THREE.CylinderGeometry(0.16, 0.16, 1.05, 9),
    new THREE.MeshStandardMaterial({ color: 0xff8c1a, roughness: 0.45,
      emissive: 0xcc5500, emissiveIntensity: paleta().bollardI }), bollardsTravessia,
    (item, position, euler, scale) => { position.set(item.x, item.y + 0.53, item.z);
      euler.set(0, item.rotation, 0); scale.setScalar(1); });
  for (const [mesh, name] of [[trunk, 'arvores-troncos'], [canopy, 'arvores-copas'],
    [pole, 'postes'], [lampArm, 'postes-bracos'], [lampHead, 'postes-luzes'], [planter, 'floreiras'], [bollard, 'balizadores'], [bollardTravessia, 'balizadores-travessia']]) {
    if (mesh) { mesh.name = name; group.add(mesh); }
  }

  // Sombra de contato (1 InstancedMesh, +1 draw call declarado) e
  // pocas da chuva (1 InstancedMesh, so visivel na chuva). Fora do
  // reflexo planar (boasSemReflexo, contrato da lane 6).
  const sombrasLista = sombrasContatoProps(placements);
  const discoChao = (lista, material, nome) => {
    const mesh = instanced(new THREE.CircleGeometry(1, 20), material, lista,
      (item, position, euler, scale) => {
        position.set(item.x, item.y, item.z);
        euler.set(-Math.PI / 2, 0, item.rotacao);
        scale.set(item.raio * item.alongamento, item.raio, 1);
      });
    if (mesh) {
      mesh.name = nome;
      mesh.renderOrder = 1;
      mesh.userData.boasSemReflexo = true;
      group.add(mesh);
    }
    return mesh;
  };
  const sombrasContato = discoChao(sombrasLista,
    new THREE.MeshBasicMaterial({ color: 0x10202a, transparent: true,
      opacity: paleta().sombraI, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -1 }),
    'sombras-contato-props');
  const pocasLista = pocasChuvaProps(placements);
  const pocas = discoChao(pocasLista,
    new THREE.MeshBasicMaterial({ color: 0xa8c8d4, transparent: true,
      opacity: 0.5, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2 }),
    'pocas-chuva');
  if (pocas) pocas.visible = climaAtual === 'chuva';
  const reflexosLista = reflexosMolhadosProps(placements);
  const reflexosMolhados = discoChao(reflexosLista,
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true,
      opacity: reflexoMolhadoOpacidade(climaAtual), depthWrite: false, blending: THREE.AdditiveBlending,
      polygonOffset: true, polygonOffsetFactor: -3 }),
    'reflexos-molhados-props');
  if (reflexosMolhados) {
    reflexosLista.forEach((item, index) =>
      reflexosMolhados.setColorAt(index, new THREE.Color(item.cor)));
    if (reflexosMolhados.instanceColor) reflexosMolhados.instanceColor.needsUpdate = true;
    reflexosMolhados.renderOrder = 2;
    reflexosMolhados.visible = reflexoMolhadoOpacidade(climaAtual) > 0;
  }

  // Sombra de contato dos predios: 1 malha mesclada das pegadas
  // candidatas deslocadas do sol (+1 draw call declarado), y
  // amostrado no chao autoral (calcada/pista) com clamp na base do
  // predio; fora do reflexo planar.
  const sombrasPredioInfo = authoredDoc
    ? sombrasPredioContato(authoredDoc) : { lista: [], total: 0, teto: 400 };
  let sombrasPredio = null;
  if (sombrasPredioInfo.lista.length) {
    const amostraChaoAutoral = amostradorMalhas((authoredDoc.meshes ?? [])
      .filter((m) => m.layer === 'visual'
        && ['carriageway', 'intersection', 'gutter', 'sidewalk', 'ramp', 'transition'].includes(m.role)));
    const posicoes = [], indices = [];
    for (const sombra of sombrasPredioInfo.lista) {
      const contorno = sombra.pontos.map(([x, z]) => new THREE.Vector2(x, z));
      let faces = [];
      try { faces = THREE.ShapeUtils.triangulateShape(contorno, []); } catch { faces = []; }
      if (!faces.length) continue;
      const base = posicoes.length / 3;
      for (const [x, z] of sombra.pontos) {
        const yAmostrado = amostraChaoAutoral(x, z);
        const y = Number.isFinite(yAmostrado)
          ? Math.min(sombra.baseY + 2, Math.max(sombra.baseY - 1.5, yAmostrado))
          : sombra.baseY;
        posicoes.push(x, y + 0.04, z);
      }
      for (const face of faces) indices.push(base + face[0], base + face[1], base + face[2]);
    }
    if (indices.length) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(posicoes, 3));
      geo.setIndex(indices);
      sombrasPredio = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
        color: 0x10202a, transparent: true, opacity: paleta().sombraPredioI,
        depthWrite: false, side: THREE.DoubleSide,
        polygonOffset: true, polygonOffsetFactor: -1 }));
      sombrasPredio.name = 'sombras-contato-predios';
      sombrasPredio.renderOrder = 1;
      sombrasPredio.userData.boasSemReflexo = true;
      group.add(sombrasPredio);
    }
  }
  // Superficies molhaveis registradas (clone por material p/ nao
  // vazar o molhado p/ material compartilhado de fachada/terreno).
  const superficiesMolhaveis = new Map();
  const registrarMolhaveis = (root) => {
    root?.traverse?.((object) => {
      if (!superficieMolhavel(object)) return;
      const eraArray = Array.isArray(object.material);
      const mats = eraArray ? object.material : [object.material];
      const mapeados = mats.map((material) => {
        if (!material || superficiesMolhaveis.has(material.uuid)) return material;
        const clone = material.clone ? material.clone() : material;
        if (clone.userData) clone.userData.boasMolhavel = true;
        const registro = { material: clone, role: object.userData?.role ?? null,
          original: aplicarMolhadoMaterial(clone, climaAtual) };
        superficiesMolhaveis.set(clone.uuid, registro);
        return clone;
      });
      object.material = eraArray ? mapeados : mapeados[0];
    });
  };
  registrarMolhaveis(scene);

  const birdPositions = new Float32Array(36 * 3);
  const birdGeometry = new THREE.BufferGeometry();
  birdGeometry.setAttribute('position', new THREE.BufferAttribute(birdPositions, 3));
  const birds = new THREE.Points(birdGeometry,
    new THREE.PointsMaterial({ color: 0x17323f, size: 1.7, sizeAttenuation: true }));
  birds.name = 'passaros';
  birds.frustumCulled = false;
  group.add(birds);

  // Chuva leve opt-in: 1 Points (900 gotas) sobre corredor/baia,
  // so visivel no clima chuva (+1 draw call declarado so ai).
  const CHUVA_PONTOS = 900;
  const chuvaPositions = new Float32Array(CHUVA_PONTOS * 3);
  for (let i = 0; i < CHUVA_PONTOS; i++) {
    chuvaPositions[i * 3] = -380 + random() * 560;
    chuvaPositions[i * 3 + 1] = random() * 70;
    chuvaPositions[i * 3 + 2] = -480 + random() * 660;
  }
  const chuvaGeometry = new THREE.BufferGeometry();
  chuvaGeometry.setAttribute('position', new THREE.BufferAttribute(chuvaPositions, 3));
  const chuva = new THREE.Points(chuvaGeometry,
    new THREE.PointsMaterial({ color: 0xcfe4ee, size: 0.55, transparent: true, opacity: 0.65 }));
  chuva.name = 'chuva-leve';
  chuva.frustumCulled = false;
  chuva.visible = climaAtual === 'chuva';
  group.add(chuva);
  scene.add(group);

  // Janelas de fachada (agente3): vidro+moldura instanciados, orcamento total
  // compartilhado entre cidade inicial e setores que entram no streaming.
  let windowCount = 0, litWindows = 0, windowGroups = 0;
  const windowedRoots = new Map(); // uuid -> {root,count,lit,permanent}
  const pendingWindowRoots = new Set(); // setores sem orcamento, retry ao liberar
  // Setor descarregado sai da cena (disposeScene removeFromParent):
  // devolve o orcamento para os proximos setores nao ficarem sem janela.
  const pruneWindows = () => {
    let freed = 0;
    for (const [uuid, rec] of windowedRoots) {
      if (rec.permanent || rec.root.parent) continue;
      windowCount -= rec.count; litWindows -= rec.lit; windowGroups--;
      freed += rec.count; windowedRoots.delete(uuid);
    }
    for (const root of pendingWindowRoots) if (!root.parent) pendingWindowRoots.delete(root);
    if (freed > 0) for (const root of [...pendingWindowRoots]) {
      pendingWindowRoots.delete(root); addWindows(root, root);
    }
    return freed;
  };
  const addWindows = (root, parent, permanent = false) => {
    if (!root || windowedRoots.has(root.uuid)) return;
    pruneWindows();
    const remaining = 3000 - windowCount;
    if (remaining <= 0) { if (!permanent) pendingWindowRoots.add(root); return; }
    const made = createFacadeWindows(root, { maxTotal: Math.min(900, remaining) });
    windowedRoots.set(root.uuid, { root, count: made.count, lit: made.lit, permanent });
    if (!made.object) return;
    if (parent && parent !== group) {
      const origin = new THREE.Vector3();
      parent.getWorldPosition?.(origin);
      made.object.position.copy(origin).multiplyScalar(-1);
    }
    (parent || group).add(made.object);
    windowCount += made.count; litWindows += made.lit; windowGroups++;
  };
  addWindows(cityObject, group, true);

  let elapsed = 0, pruneTimer = 0;
  return {
    object: group,
    tintSector(sectorScene) {
      tintedMaterials += tintFacadeMaterials(sectorScene);
      registrarMolhaveis(sectorScene);
      addWindows(sectorScene, sectorScene);
      return tintedMaterials;
    },
    update(dt) {
      elapsed += dt;
      pruneTimer += dt; if (pruneTimer >= 1) { pruneTimer = 0; pruneWindows(); }
      if (cloudMesh) cloudMesh.position.x = Math.sin(elapsed * 0.008) * 18;
      sea.position.y = 0.3 + Math.sin(elapsed * 0.55) * 0.035;
      for (let i = 0; i < 36; i++) {
        const phase = elapsed * 0.16 + i * 0.55;
        birdPositions[i * 3] = -190 + Math.cos(phase) * (70 + (i % 5) * 9);
        birdPositions[i * 3 + 1] = 96 + Math.sin(elapsed * 0.9 + i) * 4 + (i % 4) * 2;
        birdPositions[i * 3 + 2] = -130 + Math.sin(phase) * 85;
      }
      birdGeometry.attributes.position.needsUpdate = true;
      if (chuva.visible) {
        for (let i = 0; i < CHUVA_PONTOS; i++) {
          chuvaPositions[i * 3 + 1] -= dt * 26;
          chuvaPositions[i * 3] += dt * 3;
          if (chuvaPositions[i * 3 + 1] < 0) chuvaPositions[i * 3 + 1] += 70;
          if (chuvaPositions[i * 3] > 180) chuvaPositions[i * 3] -= 560;
        }
        chuvaGeometry.attributes.position.needsUpdate = true;
      }
    },
    // Troca de clima ao vivo (menu inicial/pausa, mesma fonte de
    // settings): so paleta/fog/chuva, nenhum objeto novo alem da
    // chuva ja criada; valor invalido nao inventa, mantem o atual.
    setClima(novo) {
      if (!CLIMAS_VIDA.includes(novo) || novo === climaAtual) return climaAtual;
      climaAtual = novo;
      const p = paleta();
      scene.background?.set?.(p.bg);
      if (scene.fog) { scene.fog.color.set(p.fog); scene.fog.near = p.fogNear; scene.fog.far = p.fogFar; }
      sky.material.uniforms.top.value.set(p.top);
      sky.material.uniforms.horizon.value.set(p.horizon);
      sky.material.uniforms.warm.value.set(p.warm);
      sun.material.color.set(p.sun); sun.material.opacity = p.sunOpacity;
      sun.position.y = p.sunY; sun.scale.setScalar(p.sunScale);
      if (cloudMesh) { cloudMesh.material.color.set(p.cloud); cloudMesh.material.opacity = p.cloudOpacity; }
      sea.material.color.set(p.sea); sea.material.emissive.set(p.seaEmissive);
      sea.material.emissiveIntensity = p.seaEmissiveI;
      if (lampHead) lampHead.material.emissiveIntensity = p.lampI;
      if (bollardTravessia) bollardTravessia.material.emissiveIntensity = p.bollardI;
      chuva.visible = climaAtual === 'chuva';
      if (sombrasContato) sombrasContato.material.opacity = p.sombraI;
      if (pocas) pocas.visible = climaAtual === 'chuva';
      if (reflexosMolhados) {
        reflexosMolhados.material.opacity = reflexoMolhadoOpacidade(climaAtual);
        reflexosMolhados.visible = reflexosMolhados.material.opacity > 0;
      }
      if (sombrasPredio) sombrasPredio.material.opacity = p.sombraPredioI;
      for (const registro of superficiesMolhaveis.values())
        aplicarMolhadoMaterial(registro.material, climaAtual, registro.original);
      return climaAtual;
    },
    snapshot: () => ({ enabled: true, clima: climaAtual, crepusculo: climaAtual === 'crepusculo', chuvaPontos: chuva.visible ? CHUVA_PONTOS : 0,
      sombrasContato: sombrasLista.length, sombraOpacidade: paleta().sombraI,
      copasFamilias, pocasChuva: pocasLista.length,
      sombrasPredio: sombrasPredioInfo.lista.length,
      sombrasPredioTotal: sombrasPredioInfo.total,
      sombraPredioOpacidade: paleta().sombraPredioI,
      sombrasPredioFonte: authoredDoc ? 'building_collision-candidate' : 'sem-doc-autoral',
      superficiesMolhaveis: superficiesMolhaveis.size,
      molhado: molhadoPorClima(climaAtual),
      asfaltoRoughness: (() => { const pista = [...superficiesMolhaveis.values()]
        .find((r) => r.role === 'pista');
        return pista ? Math.round(pista.material.roughness * 1000) / 1000 : null; })(),
      pocasVisiveis: pocas?.visible ? pocasLista.length : 0,
      reflexosMolhados: reflexosLista.length,
      reflexosMolhadosPostes: reflexosLista.filter((r) => r.tipo === 'poste').length,
      reflexosMolhadosBalizadores: reflexosLista.filter((r) => r.tipo === 'balizador-travessia').length,
      reflexosMolhadosVisiveis: reflexosMolhados?.visible ? reflexosLista.length : 0,
      reflexosMolhadosOpacidade: reflexosMolhados?.material.opacity ?? reflexoMolhadoOpacidade(climaAtual),
      tintedMaterials, propsSource,
      propsStats: usaAutoral ? autoral.stats : null,
      lightScale: escalaLuz, luzDuplicada: escalaLuz > 0,
      trees: placements.trees.length, lamps: placements.lamps.length,
      lampsComBraco: lampsComBraco.length,
      planters: placements.planters.length, bollards: placements.bollards.length,
      bollardsTravessia: bollardsTravessia.length,
      bollardsBocaZebra: usaAutoral ? (autoral.stats.balizadoresBocaZebra ?? 0) : 0,
      bocasZebraConfirmadas: usaAutoral ? (autoral.stats.bocasZebraConfirmadas ?? 0) : 0,
      bocasZebraSemPar: usaAutoral ? (autoral.stats.bocasZebraSemPar ?? 0) : 0,
      bocasZebraMotivos: usaAutoral ? (autoral.stats.bocasZebraMotivos ?? null) : null,
      bollardsBocaSemZebra: usaAutoral ? (autoral.stats.balizadoresBocaSemZebra ?? 0) : 0,
      bocasSemZebra: usaAutoral ? (autoral.stats.bocasSemZebra ?? 0) : 0,
      bocasSemZebraCandidatas: usaAutoral ? (autoral.stats.bocasSemZebraCandidatas ?? 0) : 0,
      bocasSemZebraConfirmadas: usaAutoral ? (autoral.stats.bocasSemZebraConfirmadas ?? 0) : 0,
      bocasSemZebraSemPar: usaAutoral ? (autoral.stats.bocasSemZebraSemPar ?? 0) : 0,
      bocasSemZebraForaDoTeto: usaAutoral ? (autoral.stats.bocasSemZebraForaDoTeto ?? 0) : 0,
      bocasSemZebraMotivos: usaAutoral ? (autoral.stats.bocasSemZebraMotivos ?? null) : null,
      bocasSemZebraPertoCorredor: usaAutoral ? (autoral.stats.bocasSemZebraPertoCorredor ?? 0) : 0,
      bocasSemZebraDistFocoMax: usaAutoral ? (autoral.stats.bocasSemZebraDistFocoMax ?? null) : null,
      focoCorredorPontos: usaAutoral ? (autoral.stats.focoCorredorPontos ?? 0) : 0,
      travessiasDetectadas: usaAutoral ? (autoral.stats.travessiasDetectadas ?? 0) : 0,
      clouds: clouds.length, sea: true, sky: true, skyPipeline: 'tonemapping+colorspace',
      windows: windowCount, litWindows, windowsBudget: 3000,
      windowsRemaining: 3000 - windowCount, windowsPendingSectors: pendingWindowRoots.size,
      drawCallsEstimate: group.children.filter((child) => (child.isMesh || child.isPoints) && child.visible !== false).length
        + windowGroups * 2 }),
  };
}
