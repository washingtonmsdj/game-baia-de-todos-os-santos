// Bay of All Saints — correntes de água (núcleo puro, engine-neutro).
// Sem Three/Rapier: dado de produção descreve zonas, runtime só amostra.
// Contrato: vetor em m/s no plano XZ do runtime (X,Z,-Y), maré modula
// intensidade/direção; fora de zona = zero (sem corrente inventada).

import { ehLista } from './geometriaQuadCore.mjs';

export const CURRENT_SCHEMA = 'boas/water-currents-v1';
const TAU = Math.PI * 2;
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const smooth = (t) => { t = clamp01(t); return t * t * (3 - 2 * t); };

// Tetos de sanidade do dado (candidato: retângulo 520×680 m, feather
// 60 m, maré de 6 h — tudo com folga). Sem eles, geometria finita
// absurda passava no gate que o runtime usa p/ aceitar
// world.water_currents: círculo de raio 1e308 / retângulo ±1e308
// punham corrente cheia a quilômetros de qualquer margem (deriva de
// barco/nadador e vetor visual assado na cidade inteira), feather
// 1e308 apagava a zona por dentro (falloff ~0 no centro) e maré de
// período 1e308/0,001 s virava fator/nível sem sentido físico.
// Coordenada usa o mesmo teto da coastline (cidade + baía).
export const CORRENTE_LIMITES = Object.freeze({
  // Contagem de zonas: o sampler roda por frame e o vetor base é
  // assado por texel do campo-costa — zones esparsa/proxy com
  // length de dezenas de milhões travava boot/frame/bake no laço
  // (sonda: >10 s sem retornar). Candidato tem 1 zona; 256 é folga
  // de sobra p/ canais da baía inteira.
  zonasMax: 256,
  // Identidade da zona (snapshot zonaMare da maré visual): id real
  // tem dezenas de caracteres; sem teto, id corrompido de 1 MB
  // passava no validador e ecoava inteiro no snapshot serializado.
  // Mesmo teto de texto do diagnóstico (160) dos ecos irmãos.
  idZonaMax: 160,
  coordMaxM: 50000,
  extensaoZonaMaxM: 5000,
  featherMaxM: 1000,
  velocidadeMaxMS: 3, // teto jogável do validateCurrents (SSOT)
  periodoMareMinS: 60,
  periodoMareMaxS: 604800, // 7 dias
  faseMareMaxRad: Math.PI * 4,
});
const coordOk = (v) => Number.isFinite(v)
  && Math.abs(v) <= CORRENTE_LIMITES.coordMaxM;
// Teto único de iteração sobre zones (validador, sampler e, via
// CORRENTE_LIMITES, maré/bake visuais): length declarado absurdo
// nunca vira laço absurdo; o validador reprova acima do teto e os
// consumidores diretos param nele (defesa em profundidade).
const totalZonas = (total) => (Number.isInteger(total) && total > 0
  ? Math.min(total, CORRENTE_LIMITES.zonasMax) : 0);
// Leitura protegida campo a campo, uma única vez: getter hostil vale
// ilegível (sentinela, distinto de ausente) e reprova/ignora nomeado,
// sem derrubar validador/sampler/maré nem apagar o campo são ao lado;
// getter mutante não valida um valor e usa outro.
const ILEGIVEL = Symbol('ilegivel');
const ler = (obj, chave) => {
  try { return obj?.[chave]; } catch { return ILEGIVEL; }
};
// ehLista (SSOT geometriaQuadCore): Array.isArray cru lança em proxy
// revogado — zones/zona/bounds/direction/tide revogados derrubavam
// validador, sampler e maré com TypeError em vez de valerem
// malformados ignorados/reprovados nomeados. length idem: lido
// protegido e fotografado, nunca cru no laço/conferência.
const lerPar = (v) => (ehLista(v)
  ? [ler(v, 0), ler(v, 1)] : null);
const parCoordOk = (v) => {
  const par = lerPar(v);
  return par !== null && coordOk(par[0]) && coordOk(par[1]);
};

function falloff(zone, x, z) {
  // Feather presente mas absurdo/ilegível reprova a zona (fail-closed),
  // não cai no padrão inventando outra forma de falloff.
  const featherM = ler(zone, 'feather_m');
  if (featherM != null && !(Number.isFinite(featherM)
      && featherM > 0
      && featherM <= CORRENTE_LIMITES.featherMaxM)) return 0;
  const feather = Number.isFinite(featherM) && featherM > 0
    ? Math.max(0.001, featherM) : 8;
  const shape = ler(zone, 'shape');
  if (shape === 'circle') {
    const centro = lerPar(ler(zone, 'center'));
    const raio = ler(zone, 'radius_m');
    if (!centro || !coordOk(centro[0]) || !coordOk(centro[1])
        || !Number.isFinite(raio)
        || raio <= 0
        || raio > CORRENTE_LIMITES.extensaoZonaMaxM / 2) return 0;
    const d = Math.hypot(x - centro[0], z - centro[1]);
    if (d >= raio) return 0;
    return smooth((raio - d) / feather);
  }
  if (shape === 'rect') {
    const bounds = ler(zone, 'bounds');
    if (!ehLista(bounds) || ler(bounds, 'length') !== 4) return 0;
    const [minX, minZ, maxX, maxZ] = [0, 1, 2, 3].map((i) => ler(bounds, i));
    if (![minX, minZ, maxX, maxZ].every(coordOk)) return 0;
    if (maxX - minX > CORRENTE_LIMITES.extensaoZonaMaxM
        || maxZ - minZ > CORRENTE_LIMITES.extensaoZonaMaxM) return 0;
    if (x < minX || x > maxX || z < minZ || z > maxZ) return 0;
    const edge = Math.min(x - minX, maxX - x, z - minZ, maxZ - z);
    return smooth(edge / feather);
  }
  return 0;
}

// tide: {period_s, phase0, reverse} — reverse=true inverte na vazante
// (canal de maré); false só pulsa intensidade 0..1 (enseada).
// Régua única da maré (validador, sampler e maré visual): ausente é
// válida (sem maré); presente só vale objeto não-array com campos na
// faixa. Sem o tipo, tide:'false'/123/true lia period_s/phase0/
// reverse undefined, caía nos defaults e inventava pulso de corrente
// que o visual (que filtrava não-objeto) não acompanhava; array com
// reverse próprio passava até no validador.
export function mareValida(tide) {
  if (tide == null) return true;
  if (typeof tide !== 'object' || ehLista(tide)) return false;
  const period = ler(tide, 'period_s') ?? 21600; // ~6h semidiurna
  const phase0 = ler(tide, 'phase0') ?? 0;
  const reverse = ler(tide, 'reverse');
  return Number.isFinite(period)
    && period >= CORRENTE_LIMITES.periodoMareMinS
    && period <= CORRENTE_LIMITES.periodoMareMaxS
    && Number.isFinite(phase0)
    && Math.abs(phase0) <= CORRENTE_LIMITES.faseMareMaxRad
    && (reverse == null || typeof reverse === 'boolean');
}

// Maré malformada/tempo não-finito = fator 0 (sem corrente): nunca
// NaN, que envenenaria a deriva do barco/nadador no runtime.
export function tideFactor(tide, t_s) {
  if (tide == null) return 1;
  if (typeof tide !== 'object' || ehLista(tide)
      || !Number.isFinite(t_s)) return 0;
  // Fotografia única: o validado é o usado (mutante não troca a maré).
  const foto = {
    period_s: ler(tide, 'period_s'),
    phase0: ler(tide, 'phase0'),
    reverse: ler(tide, 'reverse'),
  };
  if (!mareValida(foto)) return 0;
  const period = foto.period_s ?? 21600;
  const phase0 = foto.phase0 ?? 0;
  const s = Math.sin(TAU * (t_s / Math.max(1, period)) + phase0);
  return foto.reverse === true ? s : 0.5 + 0.5 * s;
}

const parFinito = (par) => par !== null
  && Number.isFinite(par[0]) && Number.isFinite(par[1]);

// Zona que o sampler de fato pode amostrar (sem id/maré: id é
// identidade do dado e maré malformada tem semântica própria de
// fator 0). Fonte única p/ sampleCurrent e p/ a escolha da zona
// dominante da maré visual: zona com shape/bounds/direção/feather
// inválidos é ignorada pelo gameplay e pelo vetor assado, então
// também não pode roubar fator/nível da maré de uma zona válida.
export function zonaCorrenteAmostravel(zone) {
  if (!zone || typeof zone !== 'object' || ehLista(zone)) return false;
  const direcao = lerPar(ler(zone, 'direction'));
  const velocidade = ler(zone, 'speed_m_s');
  if (!parFinito(direcao)
    || !Number.isFinite(velocidade) || velocidade < 0
    || velocidade > CORRENTE_LIMITES.velocidadeMaxMS) return false;
  const escala = Math.max(Math.abs(direcao[0]), Math.abs(direcao[1]));
  if (!(escala > 0)
    || escala * Math.hypot(direcao[0] / escala,
      direcao[1] / escala) < 1e-6) return false;
  const featherM = ler(zone, 'feather_m');
  if (featherM != null && !(Number.isFinite(featherM)
      && featherM > 0
      && featherM <= CORRENTE_LIMITES.featherMaxM)) return false;
  const shape = ler(zone, 'shape');
  if (shape === 'circle') {
    const raio = ler(zone, 'radius_m');
    return parCoordOk(ler(zone, 'center'))
      && Number.isFinite(raio) && raio > 0
      && raio <= CORRENTE_LIMITES.extensaoZonaMaxM / 2;
  }
  if (shape === 'rect') {
    const bounds = ler(zone, 'bounds');
    if (!ehLista(bounds) || ler(bounds, 'length') !== 4) return false;
    const [minX, minZ, maxX, maxZ] = [0, 1, 2, 3].map((i) => ler(bounds, i));
    if (![minX, minZ, maxX, maxZ].every(coordOk)) return false;
    return minX < maxX && minZ < maxZ
      && maxX - minX <= CORRENTE_LIMITES.extensaoZonaMaxM
      && maxZ - minZ <= CORRENTE_LIMITES.extensaoZonaMaxM;
  }
  return false;
}

export function validateCurrents(doc) {
  const errors = [];
  if (!doc || ler(doc, 'schema') !== CURRENT_SCHEMA) errors.push('schema');
  // approved coagido ('false' truthy) promovia a candidata sem
  // gate humano; ausente segue dado antigo, presente só booleano.
  const approved = ler(doc, 'approved');
  if (approved !== undefined && typeof approved !== 'boolean') {
    errors.push('approved deve ser boolean');
  }
  const zones = ler(doc, 'zones');
  if (zones != null && !ehLista(zones)) errors.push('zones');
  const ids = new Set();
  const lista = ehLista(zones) ? zones : [];
  const total = ler(lista, 'length');
  if (ehLista(zones) && (!Number.isInteger(total) || total < 0)
      && !errors.includes('zones')) errors.push('zones');
  if (Number.isInteger(total) && total > CORRENTE_LIMITES.zonasMax) {
    errors.push(`zones acima do teto de ${CORRENTE_LIMITES.zonasMax}`);
  }
  for (let i = 0; i < totalZonas(total); i += 1) {
    const z = ler(lista, i);
    if (!z || typeof z !== 'object') { errors.push(`zones[${i}]`); continue; }
    // Identidade aparada e única (mesma régua dos marcos/minimapa):
    // duas zonas com o mesmo id — inclusive ' canal ' × 'canal' —
    // passavam no gate, somavam no sampler (podendo se anular) e o
    // zonaId da maré visual não identificava zona nenhuma; id só de
    // espaços idem. Lido uma vez: getter mutante não troca a identidade.
    const id = ler(z, 'id');
    const idAparado = typeof id === 'string' ? id.trim() : '';
    if (!idAparado || idAparado.length > CORRENTE_LIMITES.idZonaMax) {
      errors.push(`zones[${i}].id`);
    }
    else if (ids.has(idAparado)) errors.push(`zones[${i}].id duplicado`);
    else ids.add(idAparado);
    const shape = ler(z, 'shape');
    if (!['circle', 'rect'].includes(shape)) errors.push(`zones[${i}].shape`);
    const raio = ler(z, 'radius_m');
    if (shape === 'circle'
        && !(Number.isFinite(raio) && raio > 0
          && raio <= CORRENTE_LIMITES.extensaoZonaMaxM / 2
          && parCoordOk(ler(z, 'center'))))
      errors.push(`zones[${i}].circle`);
    const boundsBrutos = ler(z, 'bounds');
    const bounds = ehLista(boundsBrutos) && ler(boundsBrutos, 'length') === 4
      ? [0, 1, 2, 3].map((j) => ler(boundsBrutos, j)) : null;
    if (shape === 'rect'
        && !(bounds && bounds.every(coordOk)
          && bounds[0] < bounds[2] && bounds[1] < bounds[3]
          && bounds[2] - bounds[0] <= CORRENTE_LIMITES.extensaoZonaMaxM
          && bounds[3] - bounds[1] <= CORRENTE_LIMITES.extensaoZonaMaxM))
      errors.push(`zones[${i}].bounds`);
    const direcao = lerPar(ler(z, 'direction'));
    if (!parFinito(direcao)
        || Math.hypot(direcao[0], direcao[1]) < 1e-6)
      errors.push(`zones[${i}].direction`);
    const velocidade = ler(z, 'speed_m_s');
    if (!(Number.isFinite(velocidade) && velocidade >= 0
        && velocidade <= CORRENTE_LIMITES.velocidadeMaxMS))
      errors.push(`zones[${i}].speed_m_s fora 0..3 (jogável)`);
    const featherM = ler(z, 'feather_m');
    if (featherM != null && !(Number.isFinite(featherM)
        && featherM > 0 && featherM <= CORRENTE_LIMITES.featherMaxM))
      errors.push(`zones[${i}].feather_m`);
    if (!mareValida(ler(z, 'tide'))) errors.push(`zones[${i}].tide`);
  }
  return { ok: errors.length === 0, errors };
}

// Teto de segurança da corrente somada/aplicada (SSOT): zonas podem
// declarar até 3 m/s, mas sobreposição — ou corrente manual/corrompida
// entregue à deriva — nunca empurra barco/nadador acima disto.
export const CORRENTE_CAP_SEGURANCA_MS = 2.5;

// Amostra somando zonas (sobreposição mistura, teto de segurança 2.5 m/s).
// Defesa em profundidade: mesmo sem validateCurrents antes, zona
// malformada é ignorada e o resultado nunca é NaN/Infinity.
export function sampleCurrent(doc, x, z, t_s = 0) {
  let vx = 0, vz = 0;
  if (!Number.isFinite(x) || !Number.isFinite(z)) return { vx, vz, speed: 0 };
  const zones = ler(doc, 'zones');
  const lista = ehLista(zones) ? zones : [];
  const total = ler(lista, 'length');
  for (let i = 0; i < totalZonas(total); i += 1) {
    const zone = ler(lista, i);
    // Zona fora do contrato amostrável é malformada, não corrente
    // saturada/revertida: velocidade fora de 0..3, direção nula e
    // geometria/feather inválidos não contribuem — gameplay e vetor
    // visual assado concordam com o gate do dado.
    if (!zonaCorrenteAmostravel(zone)) continue;
    const w = falloff(zone, x, z);
    if (!w || !Number.isFinite(w)) continue;
    // Normalização escalada pelo maior componente: direção finita
    // extrema ([1.5e308, 1.5e308]) passa no validador, mas o hypot
    // cru transborda p/ Infinity e componente/Infinity zerava a
    // corrente inteira (gameplay e vetor visual assado) de dado
    // aceito pelo gate. Escala é só magnitude: o rumo não muda.
    const direcao = lerPar(ler(zone, 'direction'));
    if (!parFinito(direcao)) continue;
    const escala = Math.max(Math.abs(direcao[0]), Math.abs(direcao[1]));
    if (!(escala > 0)) continue;
    const ux = direcao[0] / escala;
    const uz = direcao[1] / escala;
    const norma = Math.hypot(ux, uz);
    if (escala * norma < 1e-6) continue;
    const velocidade = ler(zone, 'speed_m_s');
    if (!Number.isFinite(velocidade)) continue;
    const speed = velocidade * w * tideFactor(ler(zone, 'tide'), t_s);
    if (!Number.isFinite(speed)) continue;
    vx += (ux / norma) * speed;
    vz += (uz / norma) * speed;
  }
  const mag = Math.hypot(vx, vz);
  if (mag > CORRENTE_CAP_SEGURANCA_MS) {
    vx *= CORRENTE_CAP_SEGURANCA_MS / mag;
    vz *= CORRENTE_CAP_SEGURANCA_MS / mag;
  }
  if (!Number.isFinite(vx) || !Number.isFinite(vz)) return { vx: 0, vz: 0, speed: 0 };
  return { vx, vz, speed: Math.hypot(vx, vz) };
}

// Deriva aplicada por modo: nadando sente 100%, mergulho 70% (coluna),
// barco 85% (casco), a pé/raso 0 — corrente não empurra quem está no chão.
// Corrente/dt inválidos = deriva zero (não envenena posição com NaN).
// Corrente finita acima do teto de segurança satura no teto (mesma
// régua da soma de zonas): sem isto, vetor manual/corrompido de
// 1e308 m/s teleportava barco/nadador mesmo com o dt já capado.
// Modo só por chave própria: 'constructor'/'__proto__' herdados do
// Object dariam fator função/objeto e dx/dz NaN. Teto de passo igual
// ao stepBoat (0,25 s): no mesmo update(dt) a propulsão já capa, mas
// a deriva sem teto teleportava barco/nadador quilômetros num dt
// gigante (aba oculta/engasgo) — 2,5 m/s × 3600 s = 7.650 m no barco.
const FATOR_DERIVA = { swim: 1, dive: 0.7, boat: 0.85 };
export function driftForMode(mode, current, dt_s) {
  const factor = typeof mode === 'string' && Object.hasOwn(FATOR_DERIVA, mode)
    ? FATOR_DERIVA[mode] : 0;
  let vx = ler(current, 'vx');
  let vz = ler(current, 'vz');
  if (!Number.isFinite(vx) || !Number.isFinite(vz)
      || !Number.isFinite(dt_s) || dt_s <= 0)
    return { dx: 0, dz: 0, factor };
  const passo = Math.min(dt_s, 0.25);
  // Normalização escalada pelo maior componente: hypot cru de vetor
  // extremo transborda p/ Infinity e cap/Infinity zerava a deriva em
  // vez de saturar preservando o rumo.
  const escala = Math.max(Math.abs(vx), Math.abs(vz));
  if (escala > 0) {
    const ux = vx / escala;
    const uz = vz / escala;
    const norma = Math.hypot(ux, uz);
    if (escala * norma > CORRENTE_CAP_SEGURANCA_MS) {
      vx = (ux / norma) * CORRENTE_CAP_SEGURANCA_MS;
      vz = (uz / norma) * CORRENTE_CAP_SEGURANCA_MS;
    }
  }
  return { dx: vx * factor * passo, dz: vz * factor * passo, factor };
}

// Dado inicial candidato (NÃO aprovado): canal da baía em frente ao
// waterfront, direção ao longo da costa; validar com spawn/píer B56 e
// passe visual antes de promover a production.json. Congelado fundo
// (mesma régua dos candidatos irmãos): importador mutando approved/
// zona/bounds/direção/maré promovia a candidata e mudava a corrente
// de todo consumidor em silêncio, com o validador ainda verde.
export const CANDIDATE_CURRENTS = Object.freeze({
  schema: CURRENT_SCHEMA,
  approved: false,
  zones: Object.freeze([Object.freeze({
    id: 'canal-waterfront-candidato', shape: 'rect',
    bounds: Object.freeze([-700, -260, -180, 420]), feather_m: 60,
    direction: Object.freeze([0.25, 1]), speed_m_s: 0.55,
    tide: Object.freeze({ period_s: 21600, phase0: 0, reverse: true }),
  })]),
});
