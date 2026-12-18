// Bay of All Saints — correntes de água (núcleo puro, engine-neutro).
// Sem Three/Rapier: dado de produção descreve zonas, runtime só amostra.
// Contrato: vetor em m/s no plano XZ do runtime (X,Z,-Y), maré modula
// intensidade/direção; fora de zona = zero (sem corrente inventada).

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
const parCoordOk = (v) => Array.isArray(v) && v.length >= 2
  && coordOk(v[0]) && coordOk(v[1]);

function falloff(zone, x, z) {
  // Feather presente mas absurdo/ilegível reprova a zona (fail-closed),
  // não cai no padrão inventando outra forma de falloff.
  if (zone.feather_m != null && !(Number.isFinite(zone.feather_m)
      && zone.feather_m > 0
      && zone.feather_m <= CORRENTE_LIMITES.featherMaxM)) return 0;
  const feather = Number.isFinite(zone.feather_m) && zone.feather_m > 0
    ? Math.max(0.001, zone.feather_m) : 8;
  if (zone.shape === 'circle') {
    if (!parCoordOk(zone.center) || !Number.isFinite(zone.radius_m)
        || zone.radius_m <= 0
        || zone.radius_m > CORRENTE_LIMITES.extensaoZonaMaxM / 2) return 0;
    const d = Math.hypot(x - zone.center[0], z - zone.center[1]);
    if (d >= zone.radius_m) return 0;
    return smooth((zone.radius_m - d) / feather);
  }
  if (zone.shape === 'rect') {
    if (!Array.isArray(zone.bounds) || zone.bounds.length !== 4
        || !zone.bounds.every(coordOk)) return 0;
    const [minX, minZ, maxX, maxZ] = zone.bounds;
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
  if (typeof tide !== 'object' || Array.isArray(tide)) return false;
  const period = tide.period_s ?? 21600; // ~6h semidiurna
  const phase0 = tide.phase0 ?? 0;
  return Number.isFinite(period)
    && period >= CORRENTE_LIMITES.periodoMareMinS
    && period <= CORRENTE_LIMITES.periodoMareMaxS
    && Number.isFinite(phase0)
    && Math.abs(phase0) <= CORRENTE_LIMITES.faseMareMaxRad
    && (tide.reverse == null || typeof tide.reverse === 'boolean');
}

// Maré malformada/tempo não-finito = fator 0 (sem corrente): nunca
// NaN, que envenenaria a deriva do barco/nadador no runtime.
export function tideFactor(tide, t_s) {
  if (tide == null) return 1;
  if (!mareValida(tide) || !Number.isFinite(t_s)) return 0;
  const period = tide.period_s ?? 21600;
  const phase0 = tide.phase0 ?? 0;
  const s = Math.sin(TAU * (t_s / Math.max(1, period)) + phase0);
  return tide.reverse ? s : 0.5 + 0.5 * s;
}

const parFinito = (v) => Array.isArray(v) && v.length >= 2
  && Number.isFinite(v[0]) && Number.isFinite(v[1]);

// Zona que o sampler de fato pode amostrar (sem id/maré: id é
// identidade do dado e maré malformada tem semântica própria de
// fator 0). Fonte única p/ sampleCurrent e p/ a escolha da zona
// dominante da maré visual: zona com shape/bounds/direção/feather
// inválidos é ignorada pelo gameplay e pelo vetor assado, então
// também não pode roubar fator/nível da maré de uma zona válida.
export function zonaCorrenteAmostravel(zone) {
  if (!zone || typeof zone !== 'object' || Array.isArray(zone)) return false;
  if (!parFinito(zone.direction)
    || !Number.isFinite(zone.speed_m_s) || zone.speed_m_s < 0
    || zone.speed_m_s > CORRENTE_LIMITES.velocidadeMaxMS) return false;
  const escala = Math.max(Math.abs(zone.direction[0]),
    Math.abs(zone.direction[1]));
  if (!(escala > 0)
    || escala * Math.hypot(zone.direction[0] / escala,
      zone.direction[1] / escala) < 1e-6) return false;
  if (zone.feather_m != null && !(Number.isFinite(zone.feather_m)
      && zone.feather_m > 0
      && zone.feather_m <= CORRENTE_LIMITES.featherMaxM)) return false;
  if (zone.shape === 'circle') {
    return parCoordOk(zone.center)
      && Number.isFinite(zone.radius_m) && zone.radius_m > 0
      && zone.radius_m <= CORRENTE_LIMITES.extensaoZonaMaxM / 2;
  }
  if (zone.shape === 'rect') {
    if (!Array.isArray(zone.bounds) || zone.bounds.length !== 4) return false;
    for (let i = 0; i < 4; i += 1) {
      if (!coordOk(zone.bounds[i])) return false;
    }
    const [minX, minZ, maxX, maxZ] = zone.bounds;
    return minX < maxX && minZ < maxZ
      && maxX - minX <= CORRENTE_LIMITES.extensaoZonaMaxM
      && maxZ - minZ <= CORRENTE_LIMITES.extensaoZonaMaxM;
  }
  return false;
}

export function validateCurrents(doc) {
  const errors = [];
  if (!doc || doc.schema !== CURRENT_SCHEMA) errors.push('schema');
  // approved coagido ('false' truthy) promovia a candidata sem
  // gate humano; ausente segue dado antigo, presente só booleano.
  if (doc?.approved !== undefined && typeof doc.approved !== 'boolean') {
    errors.push('approved deve ser boolean');
  }
  if (doc?.zones != null && !Array.isArray(doc.zones)) errors.push('zones');
  const ids = new Set();
  for (const [i, z] of (Array.isArray(doc?.zones) ? doc.zones : []).entries()) {
    if (!z || typeof z !== 'object') { errors.push(`zones[${i}]`); continue; }
    // Identidade aparada e única (mesma régua dos marcos/minimapa):
    // duas zonas com o mesmo id — inclusive ' canal ' × 'canal' —
    // passavam no gate, somavam no sampler (podendo se anular) e o
    // zonaId da maré visual não identificava zona nenhuma; id só de
    // espaços idem. Lido uma vez: getter mutante não troca a identidade.
    const id = z.id;
    const idAparado = typeof id === 'string' ? id.trim() : '';
    if (!idAparado) errors.push(`zones[${i}].id`);
    else if (ids.has(idAparado)) errors.push(`zones[${i}].id duplicado`);
    else ids.add(idAparado);
    if (!['circle', 'rect'].includes(z.shape)) errors.push(`zones[${i}].shape`);
    if (z.shape === 'circle'
        && !(Number.isFinite(z.radius_m) && z.radius_m > 0
          && z.radius_m <= CORRENTE_LIMITES.extensaoZonaMaxM / 2
          && parCoordOk(z.center)))
      errors.push(`zones[${i}].circle`);
    if (z.shape === 'rect'
        && !(Array.isArray(z.bounds) && z.bounds.length === 4
          && z.bounds.every(coordOk)
          && z.bounds[0] < z.bounds[2] && z.bounds[1] < z.bounds[3]
          && z.bounds[2] - z.bounds[0] <= CORRENTE_LIMITES.extensaoZonaMaxM
          && z.bounds[3] - z.bounds[1] <= CORRENTE_LIMITES.extensaoZonaMaxM))
      errors.push(`zones[${i}].bounds`);
    if (!parFinito(z.direction) || Math.hypot(z.direction[0], z.direction[1]) < 1e-6)
      errors.push(`zones[${i}].direction`);
    if (!(Number.isFinite(z.speed_m_s) && z.speed_m_s >= 0
        && z.speed_m_s <= CORRENTE_LIMITES.velocidadeMaxMS))
      errors.push(`zones[${i}].speed_m_s fora 0..3 (jogável)`);
    if (z.feather_m != null && !(Number.isFinite(z.feather_m)
        && z.feather_m > 0 && z.feather_m <= CORRENTE_LIMITES.featherMaxM))
      errors.push(`zones[${i}].feather_m`);
    if (!mareValida(z.tide)) errors.push(`zones[${i}].tide`);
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
  for (const zone of Array.isArray(doc?.zones) ? doc.zones : []) {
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
    const escala = Math.max(Math.abs(zone.direction[0]),
      Math.abs(zone.direction[1]));
    if (!(escala > 0)) continue;
    const ux = zone.direction[0] / escala;
    const uz = zone.direction[1] / escala;
    const norma = Math.hypot(ux, uz);
    if (escala * norma < 1e-6) continue;
    const speed = zone.speed_m_s * w * tideFactor(zone.tide, t_s);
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
  const factor = Object.hasOwn(FATOR_DERIVA, mode) ? FATOR_DERIVA[mode] : 0;
  if (!Number.isFinite(current?.vx) || !Number.isFinite(current?.vz)
      || !Number.isFinite(dt_s) || dt_s <= 0)
    return { dx: 0, dz: 0, factor };
  const passo = Math.min(dt_s, 0.25);
  // Normalização escalada pelo maior componente: hypot cru de vetor
  // extremo transborda p/ Infinity e cap/Infinity zerava a deriva em
  // vez de saturar preservando o rumo.
  const escala = Math.max(Math.abs(current.vx), Math.abs(current.vz));
  let { vx, vz } = current;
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
// passe visual antes de promover a production.json.
export const CANDIDATE_CURRENTS = {
  schema: CURRENT_SCHEMA,
  approved: false,
  zones: [{
    id: 'canal-waterfront-candidato', shape: 'rect',
    bounds: [-700, -260, -180, 420], feather_m: 60,
    direction: [0.25, 1], speed_m_s: 0.55,
    tide: { period_s: 21600, phase0: 0, reverse: true },
  }],
};
