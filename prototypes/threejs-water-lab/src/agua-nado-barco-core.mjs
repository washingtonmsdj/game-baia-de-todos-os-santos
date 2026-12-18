// Núcleo puro (sem Three.js): decisão pé/nado/mergulho, empuxo do barco e
// embarque/desembarque. Contrato: nível da água vem do dado (costa);
// query de superfície obrigatória; onda visual não é colisão.
// Consulta externa (sampler/isWaterAt/hullClear) que lança vale como
// sem prova — mesmo destino de amostra inválida/ausente, nunca exceção
// derrubando empuxo/passo/embarque/restore (setor malformado).
// Entrada idem: cada campo é fotografado uma única vez e protegido
// (getter hostil vale ausente, mutante não troca o conferido pelo
// usado) em todas as fronteiras do núcleo, restore incluído.
import { normalizarRumo } from './avatarAnimCore.js';
import { COORD_MAX_M } from './geometriaQuadCore.mjs';
const consulta = (fn, ...args) => {
  try { return fn(...args); } catch { return undefined; }
};
// Leitura protegida campo a campo: getter hostil vale ausente,
// nunca exceção — mesma régua da consulta que lança.
const campo = (obj, chave) => {
  try { return obj?.[chave]; } catch { return undefined; }
};
// Eco de diagnóstico (motivo/tipo/contexto do restore) com teto de
// texto de 160, mesma régua dos snapshots irmãos: contexto/motivo/
// hit de 1 MB do save/consulta saíam crus no retorno e inchavam
// log/snapshot; não-texto vale o padrão declarado, nunca o cru.
const textoEco = (v, padrao = null) => (typeof v === 'string'
  ? v.slice(0, 160) : padrao);
// Fotografia do estado inteiro (campos extras preservados, como o
// spread fazia): cada chave enumerável lida uma única vez e
// protegida — getter hostil/mutante no estado do barco lançava no
// spread ou validava uma pose e publicava outra. Ilegível vale
// ausente declarado (chave omitida), nunca exceção; undefined
// explícito do chamador segue presente, como no spread.
// Teto de contagem (mesma régua das listas do tema): o passo roda
// por frame e estado corrompido com milhões de chaves travava a
// fotografia por segundos a cada frame (sonda: 2M de chaves,
// 8,3 s num passo). O estado vivo tem 7 campos; acima do teto vale
// malformado e só os campos conhecidos do barco são fotografados
// (extras descartados declarados, pose sã segue dirigindo) — nunca
// truncar a lista em silêncio fingindo estado inteiro. Atribuição
// via defineProperty: '__proto__' enumerável (JSON) virava o
// protótipo da foto e injetava speed/pose herdados que o estado
// não declarou; como chave própria, é só extra preservado.
export const ESTADO_BARCO_CHAVES_MAX = 256;
const CAMPOS_BARCO = ['x', 'z', 'heading', 'speed', 'y', 'pitch', 'roll'];
const fotoEstado = (obj) => {
  const foto = {};
  let chaves = [];
  try { chaves = Reflect.ownKeys(obj ?? {}); } catch { chaves = []; }
  const acimaDoTeto = chaves.length > ESTADO_BARCO_CHAVES_MAX;
  for (const chave of acimaDoTeto ? CAMPOS_BARCO : chaves) {
    let enumeravel = false;
    try {
      enumeravel = Object.prototype.propertyIsEnumerable.call(obj, chave);
    } catch { enumeravel = false; }
    if (!enumeravel) continue;
    try {
      Object.defineProperty(foto, chave, {
        value: obj[chave], enumerable: true, writable: true,
        configurable: true,
      });
    } catch { /* ausente declarado */ }
  }
  return foto;
};
// Teto de sanidade de altura (mesma régua de coordenada da água,
// 50 km): altura finita absurda (1e308 do dado/sampler) passava no
// Number.isFinite — superfície absurda classificava MERGULHO e punha
// o alvo de nado a 1e308 m, e amostra de onda absurda nos 4 cantos
// somava p/ y=Infinity com pitch/roll NaN no barco.
const ALTURA_MAX_M = 50000;
// Exportada p/ a câmera submersa reusar a mesma régua (SSOT): olho/
// superfície absurdos não provam mergulho lá também.
export const alturaOk = (v) => Number.isFinite(v) && Math.abs(v) <= ALTURA_MAX_M;
// XZ só vale no teto SSOT de coordenada (50 km): finito absurdo
// (1e308 do save/spawn/estado mutado) passava no isFinite — barco
// dirigia/embarcava/desembarcava fora do mundo e restore água/barco
// posicionava em 1e308 com prova de consulta externa qualquer.
const coordOk = (v) => Number.isFinite(v) && Math.abs(v) <= COORD_MAX_M;
export function classifyPlayer(entrada) {
  // Fotografia protegida, uma leitura por campo (mesma régua do
  // restore): getter hostil na entrada lançava em vez do A PÉ sem
  // prova, e mutante classificava por um pé e media outro.
  const feetY = campo(entrada, 'feetY');
  const groundY = campo(entrada, 'groundY');
  const surfaceY = campo(entrada, 'surfaceY');
  const overWater = campo(entrada, 'overWater');
  const diveKey = campo(entrada, 'diveKey') ?? false;
  // Superfície/pés não-finitos ou coagidos (ex.: 1e999 no dado) não
  // provam profundidade: sem prova, A PÉ — Infinity classificava
  // MERGULHO e o alvo de nado abaixo virava Infinity/NaN na cápsula.
  // Chão não-finito/coagido também não prova suporte (null = sem chão
  // medido segue legítimo); só chão finito segura o jogador a pé.
  if (overWater !== true || !alturaOk(feetY) || !alturaOk(surfaceY)) return 'A PÉ';
  // Suporte só segura quem está sobre ele: deck/passarela baixo
  // (dentro do teto surfaceY+0,75 do runtime) sobre nadador fundo
  // classificava A PÉ e o corpo afundava sem alvo de nado. Pés a
  // >0,35 m abaixo do chão amostrado = chão é teto, não suporte.
  if (alturaOk(groundY) && groundY >= surfaceY - 0.05
    && feetY >= groundY - 0.35) return 'A PÉ';
  const depth = surfaceY - feetY;
  if (depth > 1.35 || diveKey === true && depth > 0.45) return 'MERGULHO';
  if (depth > 0.45) return 'NADANDO';
  return 'A PÉ'; // água rasa no tornozelo continua caminhável
}
export function swimTargetY(surfaceY, mode) {
  // Superfície inválida cai no plano 0 (mesma semântica do empuxo sem
  // canto válido): alvo sempre finito, nunca Infinity/NaN.
  const superficie = alturaOk(surfaceY) ? surfaceY : 0;
  return mode === 'MERGULHO' ? superficie - 1.4 : superficie - 0.55; // pés; câmera ~+1,72
}
// Convenção única de heading (SSOT com coastCore.hullPolygon e
// disembarkCandidates): proa=(sin,cos), lx=bordo, lz=longitudinal
// (proa+). Mundo: wx=x+lx*cos+lz*sin, wz=z-lx*sin+lz*cos — a mesma
// rotação Y do Three. pitch/roll saem prontos p/ Euler YXZ do
// runtime: Rx positivo abaixa a proa (+z local), Rz positivo levanta
// o bordo +x; logo pitch=atan2(popa-proa) e roll=atan2(bordo+ - bordo-).
export function boatBuoyancy(entrada) {
  // Fotografia protegida, uma leitura por campo: getter hostil
  // derrubava o empuxo e mutante amostava onda de outra pose.
  const x = campo(entrada, 'x');
  const z = campo(entrada, 'z');
  const heading = campo(entrada, 'heading') ?? 0;
  const length = campo(entrada, 'length') ?? 6;
  const beam = campo(entrada, 'beam') ?? 2.2;
  const sampleHeight = campo(entrada, 'sampleHeight');
  const time = campo(entrada, 'time') ?? 0;
  // Sem posição provada não amostra onda fora do mundo: superfície
  // plana declarada, como nenhum canto válido.
  if (!coordOk(x) || !coordOk(z))
    return {y:0,pitch:0,roll:0,corners:[0,0,0,0]};
  // Dimensão/heading não-finitos (ex.: 1e999 no dado) caem no casco
  // padrão; amostra quebrada não envenena y/pitch/roll com NaN — o
  // jogador a bordo lê boat.y direto p/ a cápsula. Canto inválido vale
  // a média dos cantos válidos; nenhum válido = superfície plana em 0.
  // Tetos generosos (casco 6×2,2): dimensão absurda finita (1e308)
  // amostava onda a quilômetros dos cantos e anulava pitch/roll.
  const comp=Number.isFinite(length)&&length>0&&length<=50?length:6;
  const boca=Number.isFinite(beam)&&beam>0&&beam<=20?beam:2.2;
  // Heading finito absurdo (1e308 do save/spawn) normaliza p/ [-π,π)
  // pela régua SSOT do avatar/veículo: cru, o passo somava leme em
  // 1e308 e o barco nunca mais girava.
  const rumo=normalizarRumo(heading);
  const c=Math.cos(rumo), s=Math.sin(rumo), crus=[];
  for (const [lz,lx] of [[comp/2,boca/2],[comp/2,-boca/2],[-comp/2,boca/2],[-comp/2,-boca/2]]) {
    const wx=x+lx*c+lz*s, wz=z-lx*s+lz*c;
    crus.push(typeof sampleHeight==='function'?consulta(sampleHeight,wx,wz,time):NaN);
  }
  const validos=crus.filter(alturaOk);
  const media=validos.length?validos.reduce((a,b)=>a+b,0)/validos.length:0;
  const pts=crus.map((v)=>alturaOk(v)?v:media);
  const y=pts.reduce((a,b)=>a+b,0)/4;
  const pitch=Math.atan2((pts[2]+pts[3])/2-(pts[0]+pts[1])/2,comp);
  const roll=Math.atan2((pts[0]+pts[2])/2-(pts[1]+pts[3])/2,boca);
  return {y,pitch,roll,corners:pts};
}
export function stepBoat(state,input,dt,sampleHeight,time=0) {
  const foto = fotoEstado(state);
  if (!Number.isFinite(dt) || dt<=0) return {...foto}; // dt inválido não envenena o estado com NaN
  if (!coordOk(foto.x) || !coordOk(foto.z)) return {...foto}; // sem posição provada não inventa teleporte
  // Teto de passo igual aos núcleos irmãos (câmera/veículo): dt gigante
  // (aba oculta/engasgo) não teleporta o casco quilômetros num passo só.
  const passo=Math.min(dt,0.25);
  const eixo=(v)=>Number.isFinite(v)?Math.max(-1,Math.min(1,v)):0;
  // Velocidade só vale no domínio que o próprio passo produz
  // ([-2,9] m/s, clamp abaixo): finita absurda (1e308/-1e308 de
  // estado mutado) saturava p/ cruzeiro máximo/ré cheia num passo
  // sem acelerador, em vez de valer o parado declarado do
  // não-finito. Borda exata segue velocidade legítima.
  const speedAtual=Number.isFinite(foto.speed)
    &&foto.speed>=-2&&foto.speed<=9?foto.speed:0;
  const accel=eixo(campo(input, 'throttle'))*2.2, turn=eixo(campo(input, 'rudder'))*0.55;
  const speed=Math.max(-2,Math.min(9,speedAtual+accel*passo-speedAtual*0.35*passo));
  const heading=normalizarRumo(normalizarRumo(foto.heading)+turn*passo*Math.min(1,Math.abs(speed)/3+0.15));
  const x=foto.x+Math.sin(heading)*speed*passo, z=foto.z+Math.cos(heading)*speed*passo;
  // Destino além do teto não commita (mesma régua do veículo): senão
  // o passo seguinte nasce inválido já fora do mundo. Para no lugar,
  // velocidade zerada, empuxo da posição vigente.
  if (!coordOk(x) || !coordOk(z)) {
    const atual=boatBuoyancy({x:foto.x,z:foto.z,heading:foto.heading,sampleHeight,time});
    return {...foto,heading:normalizarRumo(foto.heading),speed:0,
      y:atual.y+0.18,pitch:atual.pitch,roll:atual.roll};
  }
  const b=boatBuoyancy({x,z,heading,sampleHeight,time});
  return {...foto,x,z,heading,speed,y:b.y+0.18,pitch:b.pitch,roll:b.roll};
}

export const EMBARK_RADIUS_M = 8;
// Embarque: raio XZ E segmento jogador->barco sem cruzar terra (amostra a
// cada ~0,5 m, extremos excluídos: quem está no deck/rampa não reprova
// pelo próprio ponto). Altura não é gate: a âncora do píer fica ~6,7 m
// acima do barco por desenho.
export function embarkCheck(playerX, playerZ, boat, opcoes) {
  // Fotografia protegida, uma leitura por campo: getter hostil no
  // barco/opções lançava e mutante validava perto e media longe.
  const radiusM = campo(opcoes, 'radiusM') ?? EMBARK_RADIUS_M;
  const isWaterAt = campo(opcoes, 'isWaterAt') ?? null;
  const boatX = campo(boat, 'x');
  const boatZ = campo(boat, 'z');
  // Raio não-finito/coagido (Infinity/'9999' do dado) não aprova
  // embarque de longe: cai no raio padrão, declarado no retorno.
  // Teto generoso idem: raio finito absurdo (1e308) aprovava embarque
  // a 100 km e amostava o segmento ~200 mil vezes por snapshot.
  const raio = Number.isFinite(radiusM) && radiusM > 0 && radiusM <= 50
    ? radiusM : EMBARK_RADIUS_M;
  if (![playerX, playerZ, boatX, boatZ].every(coordOk))
    return { ok: false, distanceM: null, radiusM: raio, canEmbark: false, blockedByLand: false };
  const distanceM = Math.hypot(playerX - boatX, playerZ - boatZ);
  let blockedByLand = false;
  // Segmento só é amostrado dentro do raio: o snapshot roda a cada
  // update e longe do barco eram ~2 amostras/m (2 km = 3999) p/
  // responder canEmbark=false que a distância já decidia. Fora do
  // raio blockedByLand=false = não avaliado (motivo é a distância).
  if (typeof isWaterAt === 'function' && distanceM > 0 && distanceM < raio) {
    const passos = Math.max(1, Math.ceil(distanceM / 0.5));
    for (let i = 1; i < passos; i++) {
      const t = i / passos;
      // Query que lança não prova água no segmento: bloqueia como terra.
      if (consulta(isWaterAt, playerX + (boatX - playerX) * t, playerZ + (boatZ - playerZ) * t) !== true) { blockedByLand = true; break; }
    }
  }
  return { ok: true, distanceM, radiusM: raio, canEmbark: distanceM < raio && !blockedByLand, blockedByLand };
}
// Candidatos de desembarque ao redor do casco (bordos, depois popa, proa
// por último), relativos ao heading — validação é do runtime (água/
// suporte/obstáculo), aqui só geometria.
export function disembarkCandidates(boat, opcoes = {}) {
  // Sem posição provada não há candidato: barco nulo lançava e x/z
  // infinitos geravam candidatos infinitos p/ o runtime validar (e
  // potencialmente posicionar). Fail-closed = lista vazia, o runtime
  // continua a bordo com motivo declarado. Dimensão/folga inválidas
  // caem no casco padrão (mesma régua do boatBuoyancy): comprimento
  // infinito punha popa/proa no infinito e folga negativa punha o
  // candidato dentro do casco.
  // Fotografia protegida, uma leitura por campo: getter hostil
  // lançava e mutante punha candidato em volta de outra pose.
  const boatX = campo(boat, 'x');
  const boatZ = campo(boat, 'z');
  const boatHeading = campo(boat, 'heading');
  if (!coordOk(boatX) || !coordOk(boatZ)) return [];
  const lengthM = campo(opcoes, 'lengthM') ?? 6;
  const beamM = campo(opcoes, 'beamM') ?? 2.2;
  const folgaM = campo(opcoes, 'folgaM') ?? 0.9;
  // Mesmos tetos do boatBuoyancy: folga/dimensão finita absurda
  // (1e308) punha candidato a 1e308 m p/ o runtime validar/posicionar.
  const comp = Number.isFinite(lengthM) && lengthM > 0 && lengthM <= 50 ? lengthM : 6;
  const boca = Number.isFinite(beamM) && beamM > 0 && beamM <= 20 ? beamM : 2.2;
  const folga = Number.isFinite(folgaM) && folgaM >= 0 && folgaM <= 10 ? folgaM : 0.9;
  const rumo = normalizarRumo(boatHeading);
  const s = Math.sin(rumo), c = Math.cos(rumo);
  const pt = (lx, lz, lado) => ({ x: boatX + lx * c + lz * s, z: boatZ - lx * s + lz * c, lado });
  const bordo = boca / 2 + folga;
  // Candidato além do teto (barco encostado na borda do mundo) não é
  // desembarque provado: filtra, os demais lados seguem candidatos.
  return [pt(bordo, 0, 'bordo'), pt(-bordo, 0, 'bordo'),
          pt(bordo, -2, 'bordo'), pt(-bordo, -2, 'bordo'),
          pt(bordo, 2, 'bordo'), pt(-bordo, 2, 'bordo'),
          pt(0, -(comp / 2 + folga), 'popa'), pt(0, comp / 2 + folga, 'proa')]
    .filter((p) => coordOk(p.x) && coordOk(p.z));
}

// Prova de destino de restore sobre água/barco (opt-out condicional do
// restoreStreamingCore): quem dispensa a cidade oficial é ESTA prova,
// nunca o contexto declarado sozinho. Fail-closed: sem isWaterAt, sem
// fundo medido ou profundidade < 0,8 m (mesmo piso do spawn do barco)
// reprova nomeado. Barco exige ainda casco livre (hullClear da costa)
// e destino dentro do casco (raio de meia-comprimento + folga).
export const RESTORE_AGUA_PROF_MIN_M = 0.8;
export function classificarDestinoRestoreAgua(entrada) {
  // Fotografia protegida, uma leitura por campo (mesma régua do
  // planejarRestoreAgua): getter hostil na entrada/posição lançava
  // em vez da reprovação nomeada, e getter mutante provava um
  // destino e gravava outro nas evidências.
  const posicao = campo(entrada, 'posicao');
  const contexto = campo(entrada, 'contexto');
  const isWaterAt = campo(entrada, 'isWaterAt') ?? null;
  const groundY = campo(entrada, 'groundY') ?? null;
  const waterLevel = campo(entrada, 'waterLevel') ?? null;
  const barco = campo(entrada, 'barco') ?? null;
  const hullClear = campo(entrada, 'hullClear') ?? null;
  const x = campo(posicao, 'x') ?? campo(posicao, 0);
  const z = campo(posicao, 'z') ?? campo(posicao, 2);
  const reprova = (motivo, evidencias = null) => ({
    ok: false,
    tipo: contexto === 'agua' || contexto === 'barco' ? contexto : null,
    motivo, evidencias,
  });
  if (contexto !== 'agua' && contexto !== 'barco') return reprova('contexto-nao-aquatico');
  if (![x, z].every(coordOk)) return reprova('posicao-invalida');
  if (typeof isWaterAt !== 'function' || consulta(isWaterAt, x, z) !== true) return reprova('fora-da-agua');
  if (!alturaOk(waterLevel) || !alturaOk(groundY)) return reprova('sem-fundo-medido');
  const profundidadeM = waterLevel - groundY;
  if (profundidadeM < RESTORE_AGUA_PROF_MIN_M)
    return reprova('profundidade-insuficiente', { profundidadeM });
  // A prova carrega o destino provado: sem isso, prova de água
  // funda num ponto autorizava o plano em qualquer outro XZ do
  // save (terra incluída) e prova de casco livre num rumo
  // autorizava barco em outro lugar/rumo. planejarRestoreAgua
  // confere a pose contra estas evidências (identidade, como o
  // fog/IBL do céu), nunca só ok/tipo.
  if (contexto === 'agua')
    return { ok: true, tipo: 'agua', motivo: 'agua-com-profundidade-medida',
      evidencias: { profundidadeM, waterLevel, destino: { x, z } } };
  // Pose do barco lida uma única vez: getter mutante provava o
  // casco num lugar/rumo e gravava outro nas evidências.
  const barcoX = campo(barco, 'x');
  const barcoZ = campo(barco, 'z');
  const barcoHeading = campo(barco, 'heading');
  if (![barcoX, barcoZ].every(coordOk)) return reprova('sem-barco-destino');
  const distanciaBarcoM = Math.hypot(x - barcoX, z - barcoZ);
  if (distanciaBarcoM > 3.5) return reprova('destino-fora-do-casco', { distanciaBarcoM });
  if (typeof hullClear !== 'function') return reprova('sem-colisao-da-costa');
  const rumoBarco = normalizarRumo(barcoHeading);
  const casco = consulta(hullClear, barcoX, barcoZ, rumoBarco);
  // Retorno da consulta também é fronteira: getter hostil em
  // ok/hit e hit Symbol/objeto hostil lançavam na leitura/
  // interpolação do motivo. Sem ok provado reprova nomeado; só
  // primitivo ecoável nomeia o hit, o resto é consulta-falhou.
  if (campo(casco, 'ok') !== true) {
    const hit = campo(casco, 'hit');
    const rotulo = typeof hit === 'string' ? textoEco(hit)
      : ['number', 'boolean', 'bigint'].includes(typeof hit)
        ? hit : 'consulta-falhou';
    return reprova(`casco-colide:${rotulo}`, { distanciaBarcoM });
  }
  return { ok: true, tipo: 'barco', motivo: 'barco-em-agua-com-casco-livre',
    evidencias: { profundidadeM, waterLevel, distanciaBarcoM,
      destino: { x, z }, barco: { x: barcoX, z: barcoZ, heading: rumoBarco } } };
}

// Contexto de save a partir do estado vivo (SSOT do rotulo: quem
// grava nao inventa string; aboard manda, nado/mergulho = 'agua').
export function contextoSaveAgua(entrada) {
  // Fotografia protegida: getter hostil lançava em vez do 'ape'
  // sem prova; ilegível vale ausente, como o campo omitido.
  const aboard = campo(entrada, 'aboard') ?? false;
  const mode = campo(entrada, 'mode') ?? 'A PÉ';
  // Booleano estrito (família URL/save): aboard:'false' truthy
  // gravava contexto 'barco' de quem declarou não estar a bordo.
  if (aboard === true) return 'barco';
  return mode === 'NADANDO' || mode === 'MERGULHO' ? 'agua' : 'ape';
}
// Plano puro de restore aquatico: so posiciona com prova ok do
// classificarDestinoRestoreAgua; sem prova, fallback declarado e
// nenhuma mutacao (quem executa e o runtime, apos este plano).
export function planejarRestoreAgua(save, prova) {
  // Fotografia protegida, campo a campo e uma única vez: getter
  // mutante provava pose/rumo num destino e o plano relia
  // save.posicao/barcoPosicao/barcoHeadingRad p/ posicionar em
  // outro (identidade prova↔pose furada); getter hostil lançava
  // em vez do fallback a pé declarado. Ilegível vale ausente.
  const ler = campo;
  const contexto = ler(save, 'contexto');
  if (contexto !== 'agua' && contexto !== 'barco')
    return { ok: false, contexto: null, motivo: 'contexto-nao-aquatico', contextoRestaurado: 'ape-fallback' };
  const provaOk = ler(prova, 'ok');
  const provaTipo = ler(prova, 'tipo');
  const provaMotivo = textoEco(ler(prova, 'motivo'));
  const evidencias = ler(prova, 'evidencias');
  // Prova só vale com ok booleano de verdade (mesma régua do
  // casco?.ok acima): ok:'false'/1/[] truthy posicionava o
  // restore aquático sem prova nenhuma, contra o fail-closed.
  if (provaOk !== true || provaTipo !== contexto)
    return { ok: false, contexto, motivo: provaMotivo ?? 'destino-nao-provado', contextoRestaurado: 'ape-fallback' };
  // A prova cobre XZ/fundo/casco, não o Y nem o heading do save:
  // pose não-finita reprova aqui em vez de posicionar em NaN. O Y
  // finito mas incoerente com o nível provado também reprova: o
  // teto genérico do save (y -50..500) deixava nadador/barco
  // restaurarem a 500 m ou sob o fundo. Faixas generosas sobre o
  // estado vivo (nado/mergulho com Q: nível-2,6..nível; empuxo do
  // barco: nível±onda) — fora delas é corrupção, fallback a pé.
  const poseCrua = ler(save, contexto === 'agua' ? 'posicao' : 'barcoPosicao');
  // Elementos fotografados por índice: every() pula buraco de array
  // esparso e pose [,y,z]/[x,y,] restaurava em undefined; elemento
  // mutante/ilegível idem não troca a pose depois da conferência.
  let pose = null;
  try {
    if (Array.isArray(poseCrua) && poseCrua.length >= 3)
      pose = [poseCrua[0], poseCrua[1], poseCrua[2]];
  } catch { pose = null; }
  const headingSave = contexto === 'barco' ? ler(save, 'barcoHeadingRad') : null;
  const nivel = ler(evidencias, 'waterLevel');
  const yCoerente = alturaOk(nivel) && pose !== null
    && (contexto === 'agua'
      ? pose[1] >= nivel - 5 && pose[1] <= nivel + 2
      : pose[1] >= nivel - 2 && pose[1] <= nivel + 2);
  const poseFinita = pose !== null
    && coordOk(pose[0]) && alturaOk(pose[1])
    && coordOk(pose[2]);
  if (!poseFinita
      || !yCoerente
      || (contexto === 'barco' && headingSave != null && !Number.isFinite(headingSave)))
    return { ok: false, contexto, motivo: 'save-aquatico-invalido', contextoRestaurado: 'ape-fallback' };
  // Identidade prova↔pose: a prova só vale p/ o destino que ela
  // mediu. Água: XZ do save = destino provado. Barco: pose e rumo
  // normalizado do save = barco provado no hullClear. Prova sem
  // evidência de destino (manual/antiga) não posiciona.
  const destinoCru = ler(evidencias, 'destino') ?? null;
  const barcoCru = ler(evidencias, 'barco') ?? null;
  const destinoProvado = destinoCru === null ? null
    : { x: ler(destinoCru, 'x'), z: ler(destinoCru, 'z') };
  const barcoProvado = barcoCru === null ? null
    : { x: ler(barcoCru, 'x'), z: ler(barcoCru, 'z'),
      heading: ler(barcoCru, 'heading') };
  const rumoSave = normalizarRumo(headingSave ?? 0);
  const mesmaPose = contexto === 'agua'
    ? destinoProvado?.x === pose[0] && destinoProvado?.z === pose[2]
    : barcoProvado?.x === pose[0] && barcoProvado?.z === pose[2]
      && barcoProvado?.heading === rumoSave;
  if (!mesmaPose)
    return { ok: false, contexto, motivo: 'prova-de-outro-destino', contextoRestaurado: 'ape-fallback' };
  if (contexto === 'agua') {
    const [x, y, z] = pose;
    const modo = nivel - y > 1.35 ? 'MERGULHO' : 'NADANDO';
    return { ok: true, contexto, contextoRestaurado: 'agua', modo,
      jogadorPosicao: [x, y, z], motivo: provaMotivo };
  }
  const [bx, by, bz] = pose;
  return { ok: true, contexto, contextoRestaurado: 'barco', modo: 'BARCO',
    barco: { x: bx, y: by, z: bz, heading: rumoSave, speed: 0 },
    jogadorPosicao: [bx, by + 0.53, bz], motivo: provaMotivo };
}
