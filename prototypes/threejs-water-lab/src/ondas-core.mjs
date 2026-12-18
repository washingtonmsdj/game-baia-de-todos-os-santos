// Núcleo puro das ondas da baía (água itens 1–2 ⭐, lanes/agua-ceu-agua.md
// §2.1): soma de Gerstner com dispersão física, tangentes exatas (com chop),
// Jacobiano horizontal p/ espuma de crista e amostragem CPU sincronizada com
// a crista visual. Agnóstico de engine: water.js gera o GLSL a partir destas
// mesmas constantes (fonte única CPU=GPU), sem duplicar números no shader.
//
// Dispersão: ω = √(g·k)·fatorBaía. Antes as velocidades eram arbitrárias e
// invertiam a física (onda curta quase parada, longa lenta = "gelatina"):
// fase speed/k dava 3,9/1,5/0,57/0,19 m/s p/ L=18→2,1 m; o físico
// c=√(g/k) dá 5,3/3,7/2,6/1,8 m/s. Baía abrigada ≠ oceano aberto: fator
// 0,7 (faixa 0,6–0,8 do relatório) desacelera o conjunto sem inverter a
// ordem — onda longa continua mais rápida que a curta.
//
// Divisão vértice × fragmento: a malha tem ~8 m/vértice e não resolve
// L<16 m na geometria; as ondas de 4,4/2,1 m (e duas menores novas) saem
// do vertex shader — onde aliasavam — e vivem só como slope no fragmento,
// com fade por footprint do pixel. Altura consultável (barco/nado) é só a
// das ondas de vértice: é a superfície que a geometria de fato desenha.

import { COORD_MAX_M, lerCampo, ehLista }
  from './geometriaQuadCore.mjs';

export const GRAVIDADE = 9.81;
export const FATOR_BAIA = 0.7;

const onda = (dirX, dirZ, amp, comprimento, chop) => {
  const norma = Math.hypot(dirX, dirZ);
  const k = (Math.PI * 2) / comprimento;
  const omega = Math.sqrt(GRAVIDADE * k) * FATOR_BAIA;
  return Object.freeze({
    dirX: dirX / norma,
    dirZ: dirZ / norma,
    amp,
    comprimento,
    chop,
    k,
    omega,
    velocidadeFase: omega / k, // c = √(g/k)·fatorBaía, m/s
  });
};

// Ondas de geometria (vertex shader + altura/normal CPU). Direções,
// amplitudes e chop são os históricos de water.js — só a velocidade mudou
// (dispersão) e as curtas migraram p/ o fragmento.
export const ONDAS_VERTICE = Object.freeze([
  onda(1.0, 0.18, 0.42, 18.0, 0.38),
  onda(0.45, 0.90, 0.22, 9.0, 0.30),
]);

// Ondas só de normal (fragmento): as históricas de 4,4/2,1 m + duas
// menores p/ fechar o espectro até ~0,6 m. chop não se aplica (sem
// deslocamento de geometria); slope máximo de cada uma ≈ amp·k.
export const ONDAS_FRAGMENTO = Object.freeze([
  onda(-0.72, 0.35, 0.12, 4.4, 0),
  onda(0.22, -0.98, 0.055, 2.1, 0),
  onda(0.64, -0.77, 0.028, 1.15, 0),
  onda(-0.31, -0.95, 0.014, 0.62, 0),
]);

export const AMPLITUDE_VERTICE_TOTAL = ONDAS_VERTICE
  .reduce((soma, o) => soma + o.amp, 0);

// Amostra exata da soma de Gerstner no ponto NÃO deslocado (x,z):
// deslocamento horizontal/vertical, normal pelas tangentes exatas
// (∂P/∂x × ∂P/∂z, incluindo o chop — a normal antiga era slope de seno
// puro e ignorava a compressão horizontal) e Jacobiano horizontal
// J = det(∂(Px,Pz)/∂(x,z)); compressao = 1−J acende onde a crista dobra,
// que é onde a espuma nasce (não onde a superfície está só alta).
const finito = (v) => typeof v === 'number' && Number.isFinite(v);
// Finito não basta: tempo/coordenada absurdos (1e308) transbordam a
// fase (omega·tempo, k·dir·p) p/ Infinity e sin/cos devolvem NaN —
// altura/normal NaN p/ barco/nadador, contra o contrato abaixo.
// Tetos SSOT: coordenada das redes (50 km) e tempo são do runtime
// (setTimeFrozen aceita 0..1e6; aqui simétrico, fase é periódica).
const TEMPO_MAX_S = 1e6;
const entradaValida = (x, z, tempo) => finito(x) && finito(z) && finito(tempo)
  && Math.abs(x) <= COORD_MAX_M && Math.abs(z) <= COORD_MAX_M
  && Math.abs(tempo) <= TEMPO_MAX_S;
// Parâmetro de onda fora do domínio que o gerador produz idem:
// amp/k/omega absurdos transbordam tangente/Jacobiano p/ NaN.
// Fotografia campo a campo, uma única vez (régua SSOT lerCampo):
// getter hostil lançava o erro cru derrubando a onda sã
// ao lado, mutante validava amp são e o laço relia 1e308 (normal/
// Jacobiano NaN p/ barco/nadador) e lista revogada lançava no
// Array.isArray. Campo ilegível vale a sentinela e a onda sai da
// soma; o validado é o fotografado.
const fotografarOnda = (o) => ({
  dirX: lerCampo(o, 'dirX'), dirZ: lerCampo(o, 'dirZ'),
  amp: lerCampo(o, 'amp'), chop: lerCampo(o, 'chop'),
  k: lerCampo(o, 'k'), omega: lerCampo(o, 'omega'),
});
const ondaValida = (o) => [o.dirX, o.dirZ, o.amp, o.chop, o.k, o.omega].every(finito)
  && Math.abs(o.dirX) <= 2 && Math.abs(o.dirZ) <= 2
  && (o.dirX !== 0 || o.dirZ !== 0)
  && o.amp >= 0 && o.amp <= 10
  && o.chop >= 0 && o.chop <= 2
  && o.k > 0 && o.k <= 100
  && o.omega >= 0 && o.omega <= 100;
// Teto de contagem da amostragem CPU (barco/nado, por frame): o
// produtor tem 2 ondas de vértice e 4 de fragmento; 256 é folga de
// sobra p/ tiers altos futuros sem virar teto de qualidade. Sem ele,
// lista esparsa/proxy com length de milhões travava a amostragem por
// segundos e somava altura absurda (sonda: 5 milhões = 12,6 s,
// altura −1,9 milhão de metros). Acima do teto a leitura para nele
// e a onda sã dentro dele segue exata (régua das zonas de corrente).
export const ONDAS_MAX_AMOSTRA = 256;
const fotografarListaOndas = (ondas) => {
  if (!ehLista(ondas)) return null;
  const n = lerCampo(ondas, 'length');
  if (!Number.isInteger(n) || n < 0) return null;
  const total = Math.min(n, ONDAS_MAX_AMOSTRA);
  const copia = new Array(total);
  for (let i = 0; i < total; i += 1) copia[i] = lerCampo(ondas, i);
  return copia;
};

export function amostrarOndas(x, z, tempo, ondas = ONDAS_VERTICE) {
  // Entrada quebrada não envenena barco/nadador com NaN: superfície
  // plana declarada (normal p/ cima, sem compressão).
  const lista = fotografarListaOndas(ondas);
  if (!entradaValida(x, z, tempo) || !ehLista(lista)) {
    return {
      deslocX: 0, deslocZ: 0, altura: 0,
      normal: { x: 0, y: 1, z: 0 }, jacobiano: 1, compressao: 0,
    };
  }
  let deslocX = 0;
  let deslocZ = 0;
  let altura = 0;
  // Tangentes ∂P/∂x e ∂P/∂z (P = ponto deslocado da superfície).
  let txX = 1; let txY = 0; let txZ = 0;
  let tzX = 0; let tzY = 0; let tzZ = 1;
  for (const item of lista) {
    const o = fotografarOnda(item);
    if (!ondaValida(o)) continue;
    const fase = o.k * (o.dirX * x + o.dirZ * z) + tempo * o.omega;
    const s = Math.sin(fase);
    const c = Math.cos(fase);
    const qa = o.chop * o.amp;
    deslocX += o.dirX * qa * c;
    deslocZ += o.dirZ * qa * c;
    altura += o.amp * s;
    const ak = o.amp * o.k;
    const qak = o.chop * ak;
    txX -= qak * o.dirX * o.dirX * s;
    txY += ak * o.dirX * c;
    txZ -= qak * o.dirX * o.dirZ * s;
    tzX -= qak * o.dirX * o.dirZ * s;
    tzY += ak * o.dirZ * c;
    tzZ -= qak * o.dirZ * o.dirZ * s;
  }
  // normal = normalize(cross(∂P/∂z, ∂P/∂x)) — p/ plano chato dá (0,1,0).
  const nx = tzY * txZ - tzZ * txY;
  const ny = tzZ * txX - tzX * txZ;
  const nz = tzX * txY - tzY * txX;
  const norma = Math.hypot(nx, ny, nz) || 1;
  const jacobiano = txX * tzZ - txZ * tzX;
  return {
    deslocX,
    deslocZ,
    altura,
    normal: { x: nx / norma, y: ny / norma, z: nz / norma },
    jacobiano,
    compressao: 1 - jacobiano,
  };
}

// Superfície consultável sincronizada com a crista visual: com chop, o
// ponto da geometria que está sobre (x,z) nasceu deslocado de até ~0,2 m;
// amostrar no XZ cru dessincroniza barco/nadador da crista. Ponto fixo:
// amostra, subtrai o deslocamento horizontal, reamostra (3 iterações —
// converge a <0,1 mm com estes chops; custo CPU só p/ barco/jogador).
export function amostrarSuperficie(x, z, tempo, nivel = 0) {
  const nivelOk = finito(nivel) && Math.abs(nivel) <= COORD_MAX_M ? nivel : 0;
  // Entrada quebrada vale a superfície plana de amostrarOndas, sem
  // iterar: x/z não-número (Symbol/BigInt de save/config) lançava na
  // subtração do ponto fixo e string coagia p/ coordenada inventada.
  if (!entradaValida(x, z, tempo)) {
    return { ...amostrarOndas(x, z, tempo), altura: nivelOk };
  }
  let amostra = amostrarOndas(x, z, tempo);
  for (let i = 0; i < 3; i += 1) {
    amostra = amostrarOndas(x - amostra.deslocX, z - amostra.deslocZ, tempo);
  }
  return { ...amostra, altura: nivelOk + amostra.altura };
}

// Slope (∂h/∂x, ∂h/∂z) das ondas curtas de fragmento, com fade por
// footprint: quando o pixel cobre ≥ L/2 a onda aliasa e aposenta; a
// variância aposentada vira rugosidade no shader (slope-map.mjs).
// Espelho CPU do GLSL gerado abaixo — mesma fórmula, p/ teste.
export function slopeOndasFragmento(x, z, tempo, footprintM = 0) {
  let slopeX = 0;
  let slopeZ = 0;
  let varianciaAposentada = 0;
  // Footprint inválido (derivada quebrada) aposenta tudo p/ rugosidade
  // em vez de NaN no especular; posição/tempo inválidos idem.
  const footprint = entradaValida(x, z, tempo) && finito(footprintM)
    ? Math.max(0, footprintM) : Infinity;
  for (const o of ONDAS_FRAGMENTO) {
    const fade = 1 - smoothstep(o.comprimento * 0.25, o.comprimento * 0.5, footprint);
    // Fase só com fade: entrada quebrada aposenta tudo (footprint
    // Infinity), mas a conta crua lançava/coagia x/z/tempo não-número.
    const slope = fade > 0
      ? o.amp * o.k * Math.cos(o.k * (o.dirX * x + o.dirZ * z) + tempo * o.omega) * fade
      : 0;
    slopeX += slope * o.dirX;
    slopeZ += slope * o.dirZ;
    // Variância média do slope da onda = (amp·k)²/2; a fração que o fade
    // retirou (1−fade²) não some: alarga o lóbulo especular.
    varianciaAposentada += (o.amp * o.k) ** 2 * 0.5 * (1 - fade * fade);
  }
  return { slopeX, slopeZ, varianciaAposentada };
}

export function smoothstep(min, max, v) {
  if (![min, max, v].every(finito)) return v === Infinity ? 1 : 0;
  // Bordas degeneradas viram degrau (GLSL smoothstep exige min<max).
  if (max <= min) return v >= max ? 1 : 0;
  const t = Math.min(1, Math.max(0, (v - min) / (max - min)));
  return t * t * (3 - 2 * t);
}

const f = (n) => {
  const s = n.toFixed(7);
  return s.includes('.') ? s : `${s}.0`;
};

// GLSL do vertex shader gerado das constantes acima (fonte única).
// Espera `vec3 p` (posição com uWaterLevel já somado) e `uniform float
// uTime`; declara `vec3 localNormal`, `float compressao` e
// `float alturaRel` (altura sobre o nível, p/ vCrest).
export function ondasVerticeGLSL() {
  const linhas = [
    // Fase sempre no XZ NÃO deslocado (igual à CPU): avaliar na
    // posição já deslocada pela onda anterior divergia CPU×GPU.
    'vec2 baseXZ = p.xz;',
    'vec3 dPdx = vec3(1.0, 0.0, 0.0);',
    'vec3 dPdz = vec3(0.0, 0.0, 1.0);',
    'float alturaRel = 0.0;',
  ];
  for (const o of ONDAS_VERTICE) {
    linhas.push(`{
  vec2 dir = vec2(${f(o.dirX)}, ${f(o.dirZ)});
  float fase = ${f(o.k)} * dot(dir, baseXZ) + uTime * ${f(o.omega)};
  float s = sin(fase); float c = cos(fase);
  p.xz += dir * (${f(o.chop * o.amp)} * c);
  alturaRel += ${f(o.amp)} * s;
  float ak = ${f(o.amp * o.k)}; float qak = ${f(o.chop * o.amp * o.k)};
  dPdx += vec3(-qak * dir.x * dir.x * s, ak * dir.x * c, -qak * dir.x * dir.y * s);
  dPdz += vec3(-qak * dir.x * dir.y * s, ak * dir.y * c, -qak * dir.y * dir.y * s);
}`);
  }
  linhas.push(
    'p.y += alturaRel;',
    'vec3 localNormal = normalize(cross(dPdz, dPdx));',
    'float compressao = 1.0 - (dPdx.x * dPdz.z - dPdx.z * dPdz.x);',
  );
  return linhas.join('\n');
}

// GLSL do fragmento: slope das ondas curtas + variância aposentada pelo
// fade de footprint (espelho de slopeOndasFragmento).
export function ondasFragmentoGLSL() {
  const linhas = [
    'vec2 slopeOndasCurtas(vec2 xz, float t, float footprintM, out float varianciaAposentada) {',
    '  vec2 slope = vec2(0.0);',
    '  varianciaAposentada = 0.0;',
  ];
  for (const o of ONDAS_FRAGMENTO) {
    linhas.push(`  {
    vec2 dir = vec2(${f(o.dirX)}, ${f(o.dirZ)});
    float fade = 1.0 - smoothstep(${f(o.comprimento * 0.25)}, ${f(o.comprimento * 0.5)}, footprintM);
    float fase = ${f(o.k)} * dot(dir, xz) + t * ${f(o.omega)};
    slope += dir * (${f(o.amp * o.k)} * cos(fase) * fade);
    varianciaAposentada += ${f((o.amp * o.k) ** 2 * 0.5)} * (1.0 - fade * fade);
  }`);
  }
  linhas.push('  return slope;', '}');
  return linhas.join('\n');
}
