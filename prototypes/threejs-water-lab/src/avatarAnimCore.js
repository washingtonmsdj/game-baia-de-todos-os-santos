// Núcleo puro de animação procedural do avatar (nº 19B, prontidão).
// Sem three/asset/licença — devolve ângulos de joints (rad) e bob (m)
// a partir de velocidade/grounded/velocityY/miraBlend; quem aplica
// nas primitivas é o avatar articulado (integração pendente), e a
// mesma máquina de estados alimentaria um GLB skinned se a D3 um dia
// gatear a 19C. Determinístico dado o mesmo roteiro de dt/velocidade.
//
// Convenção de sinais (pivôs do avatar articulado devem segui-la):
// pitch positivo = membro/tronco para a FRENTE; joelho/cotovelo
// positivos = flexão; troncoYaw/inclinacaoLateral positivos para a
// esquerda do personagem. Fase em ciclos de marcha (1 ciclo = 2
// passos), avançando por distância, não por tempo.

export const PARAMETROS_ANIM_AVATAR = Object.freeze({
  velAndar: 3.8,          // m/s (urbanPlayer)
  velCorrer: 5.0,         // m/s (Shift)
  passoAndar: 0.75,       // m por ciclo andando
  passoCorrer: 0.95,      // m por ciclo correndo
  ampPernaAndar: 0.55,    // rad
  ampPernaCorrer: 0.8,    // rad
  ampBracoAndar: 0.4,     // rad, contra-fase das pernas
  ampBracoCorrer: 0.7,    // rad
  ampJoelho: 0.9,         // rad de flexão no balanço, × amplitude de marcha
  bobAndar: 0.03,         // m, 2× por ciclo
  bobCorrer: 0.05,        // m
  troncoCorrer: 0.18,     // rad de inclinação à frente correndo
  tauAmplitude: 0.12,     // s, parado↔andando sem pop (≤5% em ~0,36 s)
  tauAr: 0.1,             // s, entrada/saída da pose aérea
  tauMira: 0.12,          // s, pose de mira (o blend da câmera já suaviza)
  fatorMarchaMira: 0.6,   // passos curtos mirando
  respiracaoHz: 0.25,     // idle
  respiracaoAmp: 0.01,    // rad no tronco
  taxaRumoMirando: 12,    // rad/s, teto da virada com rumo forçado
  taxaRumoAndando: 10,    // rad/s
});

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const finito = (v, padrao) => (Number.isFinite(v) ? v : padrao);
const lerp = (a, b, t) => a + (b - a) * t;
const suave = (t) => { const x = clamp(t, 0, 1); return x * x * (3 - 2 * x); };
const ema = (atual, alvo, dt, tau) => {
  const t = Number.isFinite(tau) && tau > 0 ? tau : 0.001;
  return finito(atual, alvo) + (alvo - finito(atual, alvo)) * (1 - Math.exp(-dt / t));
};
// Leitura/escrita protegidas campo a campo, uma única vez por campo
// — mesma régua dos núcleos irmãos de câmera: getter hostil em
// opções/parâmetros/estado derrubava o passo inteiro, estado
// null/primitivo lançava na leitura e estado congelado na escrita.
const ler = (obj, campo) => {
  try { return obj?.[campo]; } catch { return undefined; }
};
const escrever = (obj, campo, valor) => {
  try { obj[campo] = valor; } catch { /* estado só-leitura: saída vale */ }
};

// Parâmetros inválidos (velAndar 0, rampa invertida, amplitude
// absurda) geravam juntas NaN ou ângulos de 1e308 no avatar: faixa
// + padrão declarado, igual ao cameraChaseCore/cameraMiraCore.
function parametrosValidos(parametros = {}) {
  const bruto = {};
  for (const chave of Object.keys(PARAMETROS_ANIM_AVATAR)) {
    const valor = ler(parametros, chave);
    bruto[chave] = valor === undefined
      ? PARAMETROS_ANIM_AVATAR[chave] : valor;
  }
  const faixa = (chave, lo, hi) =>
    clamp(finito(bruto[chave], PARAMETROS_ANIM_AVATAR[chave]), lo, hi);
  const P = {
    velAndar: faixa('velAndar', 0.1, 30), velCorrer: faixa('velCorrer', 0.1, 30),
    passoAndar: faixa('passoAndar', 0.05, 5),
    passoCorrer: faixa('passoCorrer', 0.05, 5),
    ampPernaAndar: faixa('ampPernaAndar', 0, 3),
    ampPernaCorrer: faixa('ampPernaCorrer', 0, 3),
    ampBracoAndar: faixa('ampBracoAndar', 0, 3),
    ampBracoCorrer: faixa('ampBracoCorrer', 0, 3),
    ampJoelho: faixa('ampJoelho', 0, 3),
    bobAndar: faixa('bobAndar', 0, 0.5), bobCorrer: faixa('bobCorrer', 0, 0.5),
    troncoCorrer: faixa('troncoCorrer', 0, 1.5),
    tauAmplitude: faixa('tauAmplitude', 0.01, 10),
    tauAr: faixa('tauAr', 0.01, 10), tauMira: faixa('tauMira', 0.01, 10),
    fatorMarchaMira: faixa('fatorMarchaMira', 0, 2),
    respiracaoHz: faixa('respiracaoHz', 0, 5),
    respiracaoAmp: faixa('respiracaoAmp', 0, 0.5),
    taxaRumoMirando: faixa('taxaRumoMirando', 0, 60),
    taxaRumoAndando: faixa('taxaRumoAndando', 0, 60),
  };
  if (P.velCorrer <= P.velAndar) P.velCorrer = P.velAndar + 0.1;
  return P;
}

export function criarEstadoAnimacaoAvatar() {
  return { fase: 0, tempo: 0, amplitude: 0, ar: 0, mira: 0, pouso: 0, groundedAnterior: true };
}

// Rumo sempre em [-π, π): yaw acumulado/absurdo (1e308 de câmera
// quebrada/save) adotado cru envenenava o heading para sempre —
// 1e308 + passo = 1e308, o avatar nunca voltava a girar e o
// snapshot mentia 0°. Mesma régua do yaw do top-down.
export function normalizarRumo(rumo) {
  if (!Number.isFinite(rumo)) return 0;
  if (rumo >= -Math.PI && rumo < Math.PI) return rumo;
  const volta = Math.PI * 2;
  return ((rumo + Math.PI) % volta + volta) % volta - Math.PI;
}

// Rumo forçado (mira ou andando em 3ª pessoa): arco mais curto com
// teto de taxa, sem a âncora de 8 cm da cápsula atual.
export function atualizarRumo(rumoAtual, yawForcado, dt, taxaMax = PARAMETROS_ANIM_AVATAR.taxaRumoMirando) {
  // NaN de entrada não pode envenenar o rumo para sempre.
  if (!Number.isFinite(yawForcado)) return normalizarRumo(finito(rumoAtual, 0));
  rumoAtual = normalizarRumo(finito(rumoAtual, yawForcado));
  const passo = clamp(finito(dt, 0), 0, 0.25);
  const diff = Math.atan2(Math.sin(normalizarRumo(yawForcado) - rumoAtual),
    Math.cos(normalizarRumo(yawForcado) - rumoAtual));
  const teto = Math.max(0, finito(taxaMax, 0)) * passo;
  return normalizarRumo(rumoAtual + clamp(diff, -teto, teto));
}

// Quem manda no rumo: mirando sempre o yaw da câmera; andando em 3ª
// pessoa também (strafe estilo GTA); parado sem mirar mantém o rumo,
// salvo avatarSegueCameraParado (decisão de leitura, flag barata).
export function decidirYawForcado(opcoes = {}) {
  const miraBlend = ler(opcoes, 'miraBlend') ?? 0;
  const yawCamera = ler(opcoes, 'yawCamera') ?? 0;
  const velocidade = ler(opcoes, 'velocidade') ?? 0;
  const avatarSegueCameraParado = ler(opcoes, 'avatarSegueCameraParado') ?? false;
  // 'false' (URL/save) é truthy: só booleano de verdade segue parado,
  // e número coagido não finge mira/marcha. Yaw coagido idem: true
  // virava rumo de 1 rad no adaptador (true + π) e '1'/objeto/NaN
  // resetavam a âncora todo quadro — avatar deslizava sem virar
  // para o deslocamento. Sem yaw de verdade, null: manda a âncora.
  if (!Number.isFinite(yawCamera)) return null;
  if ((Number.isFinite(miraBlend) && miraBlend > 0.5)
    || (Number.isFinite(velocidade) && velocidade > 0.5)
    || avatarSegueCameraParado === true) return yawCamera;
  return null;
}

// Um passo. `velocidade` é o módulo horizontal (m/s) — o integrador
// lê do player ou deriva do delta de posição. Na água
// (modoAgua NADANDO/MERGULHO/BARCO, vocabulário do runtime da água)
// a marcha desliga e o corpo fica vertical,
// como a cápsula atual; veículo nem chama (avatar invisível).
export function passoAnimacaoAvatar(estado, opcoes = {}) {
  const dt = ler(opcoes, 'dt');
  const velocidade = ler(opcoes, 'velocidade') ?? 0;
  let grounded = ler(opcoes, 'grounded') ?? true;
  const velocityY = ler(opcoes, 'velocityY') ?? 0;
  const miraBlend = ler(opcoes, 'miraBlend') ?? 0;
  const modoAgua = ler(opcoes, 'modoAgua') ?? null;
  const P = parametrosValidos(ler(opcoes, 'parametros') ?? {});
  // Estado envenenado não pode envenenar a pose para sempre: fase NaN
  // parado nunca avançava (só anda quem soma fase) e 0 × NaN punha
  // todas as juntas em NaN; fase/tempo absurdos transbordavam o seno.
  // Saneia na entrada do passo, nos domínios que o próprio núcleo
  // produz (wrap de 1000, blends 0..1) — caminho válido inalterado.
  const cicloSaneado = (v) => (Number.isFinite(v)
    ? ((v % 1000) + 1000) % 1000 : 0);
  const local = {
    fase: cicloSaneado(ler(estado, 'fase')),
    tempo: cicloSaneado(ler(estado, 'tempo')),
    amplitude: clamp(finito(ler(estado, 'amplitude'), 0), 0, 1),
    ar: clamp(finito(ler(estado, 'ar'), 0), 0, 1),
    mira: clamp(finito(ler(estado, 'mira'), 0), 0, 1),
    pouso: clamp(finito(ler(estado, 'pouso'), 0), 0, 1),
    // Neutro declarado é groundedAnterior: true (criarEstado): campo
    // ausente/ilegível/coagido ('false') valia false e o 1º quadro
    // grounded disparava pouso espúrio (joelho 0,40 rad, dip −5 cm)
    // sem queda nenhuma. Só false de verdade prova o ar anterior.
    groundedAnterior: ler(estado, 'groundedAnterior') !== false,
  };
  const passo = clamp(finito(dt, 0), 0, 0.25);
  const vel = clamp(Math.abs(finito(velocidade, 0)), 0, 12);
  const vy = clamp(finito(velocityY, 0), -30, 30);
  // Só o vocabulário do runtime da água desliga a marcha: modo
  // coagido/typo ('false', 'nadando', objeto) caía em "água" aqui
  // enquanto câmera/som tratavam a pé — avatar deslizava sem marchar.
  const naAgua = modoAgua === 'NADANDO' || modoAgua === 'MERGULHO'
    || modoAgua === 'BARCO';
  grounded = grounded === true; // 'false' coagido marchava/pousava no ar

  if (passo > 0) {
    // Wrap: sessão longa não perde precisão do seno (respiração/fase).
    local.tempo = (finito(local.tempo, 0) + passo) % 1000;
    // Pouso: flexão rápida de joelhos (≤0,15 s), sem duplicar o dip
    // que já existe no bob da câmera.
    if (grounded && !local.groundedAnterior) local.pouso = 1;
    local.groundedAnterior = grounded;
    local.pouso = Math.max(0, local.pouso - passo / 0.15);

    const fatorCorrida = suave((vel - P.velAndar) / (P.velCorrer - P.velAndar));
    const comprimentoBruto = lerp(P.passoAndar, P.passoCorrer, fatorCorrida);
    const comprimentoPasso = Number.isFinite(comprimentoBruto) && comprimentoBruto > 0.05
      ? comprimentoBruto : PARAMETROS_ANIM_AVATAR.passoAndar;
    if (grounded && !naAgua && vel > 0.05) {
      local.fase = (finito(local.fase, 0) + (vel * passo) / comprimentoPasso) % 1000;
    }

    const ampAlvo = grounded && !naAgua ? suave(vel / P.velAndar) : 0;
    local.amplitude = ema(local.amplitude, ampAlvo, passo, P.tauAmplitude);
    if (ampAlvo === 0 && local.amplitude < 0.003) local.amplitude = 0;
    local.ar = ema(local.ar, grounded || naAgua ? 0 : 1, passo, P.tauAr);
    local.mira = ema(local.mira, clamp(finito(miraBlend, 0), 0, 1), passo, P.tauMira);
  }

  const fatorCorrida = suave((vel - P.velAndar) / (P.velCorrer - P.velAndar));
  const amp = local.amplitude * lerp(1, P.fatorMarchaMira, local.mira);
  const ampPerna = lerp(P.ampPernaAndar, P.ampPernaCorrer, fatorCorrida) * amp;
  const ampBraco = lerp(P.ampBracoAndar, P.ampBracoCorrer, fatorCorrida) * amp;
  const ciclo = local.fase * Math.PI * 2;
  const seno = Math.sin(ciclo);

  // Marcha: pernas em anti-fase, joelho dobra no balanço (quando a
  // perna vem para a frente), braços em contra-fase, bob 2×/ciclo.
  let quadrilE = ampPerna * seno;
  let quadrilD = -ampPerna * seno;
  let joelhoE = P.ampJoelho * amp * Math.max(0, Math.sin(ciclo - Math.PI / 2)) ** 1.5;
  let joelhoD = P.ampJoelho * amp * Math.max(0, Math.sin(ciclo + Math.PI / 2)) ** 1.5;
  let ombroE = -ampBraco * seno;
  let ombroD = ampBraco * seno;
  let cotoveloE = 0.25 + 0.35 * amp + 0.2 * amp * Math.max(0, -seno);
  let cotoveloD = 0.25 + 0.35 * amp + 0.2 * amp * Math.max(0, seno);
  let quadrilY = -Math.abs(Math.cos(ciclo)) * lerp(P.bobAndar, P.bobCorrer, fatorCorrida) * amp;
  let troncoPitch = P.troncoCorrer * fatorCorrida * local.amplitude
    + P.respiracaoAmp * Math.sin(local.tempo * P.respiracaoHz * Math.PI * 2)
      * (1 - local.amplitude);
  let troncoYaw = 0.08 * amp * seno;
  let cabecaPitch = -0.5 * troncoPitch; // cabeça compensa metade do tronco
  let inclinacaoLateral = 0.04 * amp * Math.cos(ciclo);

  // Ar: subindo recolhe pernas e abre braços; caindo estende as
  // pernas preparando o pouso. Transição por velocityY suave.
  if (local.ar > 0) {
    const subindo = suave((vy + 1) / 3); // vy>2 cheio, vy<−1 queda cheia
    const a = local.ar;
    quadrilE = lerp(quadrilE, lerp(-0.25, 0.7, subindo), a);
    quadrilD = lerp(quadrilD, lerp(0.15, 0.45, subindo), a);
    joelhoE = lerp(joelhoE, lerp(0.15, 1.1, subindo), a);
    joelhoD = lerp(joelhoD, lerp(0.3, 0.8, subindo), a);
    ombroE = lerp(ombroE, lerp(0.4, -0.9, subindo), a);
    ombroD = lerp(ombroD, lerp(0.4, -0.9, subindo), a);
    cotoveloE = lerp(cotoveloE, 0.4, a);
    cotoveloD = lerp(cotoveloD, 0.4, a);
    troncoPitch = lerp(troncoPitch, lerp(0.12, -0.08, subindo), a);
    quadrilY = lerp(quadrilY, 0, a);
  }

  // Mira: braços à frente na altura do peito (pose de "segurando
  // algo", sem objeto), tronco alinhado ao rumo forçado, base aberta.
  if (local.mira > 0) {
    const m = local.mira;
    ombroE = lerp(ombroE, 1.3, m);
    ombroD = lerp(ombroD, 1.3, m);
    cotoveloE = lerp(cotoveloE, 0.35, m);
    cotoveloD = lerp(cotoveloD, 0.35, m);
    troncoYaw = lerp(troncoYaw, 0, m);
    troncoPitch = lerp(troncoPitch, 0.06, m);
    inclinacaoLateral = lerp(inclinacaoLateral, 0, m);
  }

  // Pouso: dip curto de joelhos/quadril.
  if (local.pouso > 0) {
    joelhoE += 0.45 * local.pouso;
    joelhoD += 0.45 * local.pouso;
    quadrilY -= 0.06 * local.pouso;
  }

  const estadoNome = local.ar > 0.5 ? 'ar'
    : local.mira > 0.5 ? 'mira'
    : vel > (P.velAndar + P.velCorrer) / 2 && local.amplitude > 0.5 ? 'correr'
    : local.amplitude > 0.15 ? 'andar' : 'idle';

  for (const campo of ['fase', 'tempo', 'amplitude', 'ar', 'mira',
    'pouso', 'groundedAnterior']) escrever(estado, campo, local[campo]);
  return {
    fase: local.fase, estado: estadoNome, velocidade: vel,
    amplitude: local.amplitude, mira: local.mira, ar: local.ar,
    quadrilY, troncoPitch, troncoYaw, cabecaPitch, inclinacaoLateral,
    ombroE, ombroD, cotoveloE, cotoveloD,
    quadrilE, quadrilD, joelhoE, joelhoD,
  };
}

export function snapshotAnimacaoAvatar(pose, rumoGraus = 0, meshes = 0) {
  // Snapshot é o que HUD/log serializam: estado fora do vocabulário
  // do núcleo (objeto/typo), meshes coagido/negativo e velocidade/
  // fase absurdas vazavam crus — mesma régua de saneamento do passo.
  const estado = ler(pose, 'estado');
  const fase = ler(pose, 'fase');
  return {
    rumoGraus: Math.round(normalizarRumo(
      finito(rumoGraus, 0) * Math.PI / 180) * 1800 / Math.PI) / 10,
    velocidade: Math.round(clamp(finito(ler(pose, 'velocidade'), 0), 0, 12) * 100) / 100,
    estado: ['ar', 'mira', 'correr', 'andar', 'idle'].includes(estado)
      ? estado : 'idle',
    fase: Math.round((Number.isFinite(fase)
      ? ((fase % 1000) + 1000) % 1000 : 0) * 1000) / 1000,
    meshes: Number.isSafeInteger(meshes) && meshes >= 0 && meshes <= 1e9
      ? meshes : 0,
  };
}
