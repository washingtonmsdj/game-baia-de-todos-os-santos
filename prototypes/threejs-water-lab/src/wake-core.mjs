// Núcleo puro (sem Three.js): wake analítico do barco + colar de casco
// + splash de nado (água item 6 ⭐, relatório agua-ceu-agua §2.8.3/4).
// Zero passe, zero draw call novo: o fragmento da água avalia o padrão
// de Kelvin a partir de uniformes (barco atual + histórico curto de
// carimbos da trilha + splash), com branch por distância — longe do
// barco o custo é 1 comparação. iWave/RT de simulação rejeitado no
// piso GTX 750 (passe + HalfFloat + janela móvel); o analítico entrega
// o percebido p/ 1 barco. O GLSL é GERADO das mesmas constantes e a
// função JS espelha a fórmula — CPU e GPU não divergem (mesmo padrão
// de ondas-core/campo-costa-core).
//
// Convenção do casco (agua-nado-barco-core): proa = (sin h, cos h) em
// XZ, bordo = (cos h, −sin h); casco 6,0 × 2,2 m (BoxGeometry do
// runtime / defaults de boatBuoyancy).
import { COORD_MAX_M } from './geometriaQuadCore.mjs';

export const WAKE = Object.freeze({
  // Ângulo de Kelvin: asin(1/3) = 19,47° — o V atrás do barco, válido
  // p/ qualquer velocidade em água profunda (é o aceite do item).
  anguloKelvinRad: Math.asin(1 / 3),
  historicoN: 16, // carimbos da trilha (anel, CPU trivial)
  vidaTrilhaS: 6, // trilha some em ~6 s (aceite)
  intervaloCarimboS: 0.35,
  distanciaCarimboM: 1.5,
  cascoComprimentoM: 6,
  cascoBocaM: 2.2,
  // Intensidade por velocidade: parado/lento = sem rastro (aceite);
  // cheia a partir de ~4,2 m/s (faixa de cruzeiro 5–9 m/s do aceite).
  velocidadeInicioMps: 0.9,
  velocidadeCheiaMps: 4.2,
  splashVidaS: 1.4,
  splashVelocidadeMps: 1.15, // anel expansivo do splash de entrada
});

const clamp01 = (v) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);
const smoothstep = (a, b, v) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const gauss = (v) => Math.exp(-v * v);

export function intensidadeWake(velocidadeMps) {
  if (!Number.isFinite(velocidadeMps)) return 0;
  return smoothstep(WAKE.velocidadeInicioMps, WAKE.velocidadeCheiaMps,
    Math.abs(velocidadeMps));
}

// Alcance do V atrás da popa: cresce com a velocidade (a 9 m/s a
// trilha de 6 s tem ~54 m; o V analítico acompanha). Velocidade
// não-finita/coagida é sem velocidade provada (mesma régua de
// intensidadeWake): '5' não vira alcance de cruzeiro em silêncio.
export function alcanceWakeM(velocidadeMps) {
  if (!Number.isFinite(velocidadeMps)) return 10;
  return 10 + 6 * Math.min(Math.abs(velocidadeMps), 9);
}

// Estado mutável do wake (dono: runtime). Histórico em anel de
// carimbos {x,z,tempo,intensidade}; splash único reutilizado.
export function criarEstadoWake() {
  return {
    carimbos: Array.from({ length: WAKE.historicoN },
      () => ({ x: 0, z: 0, tempo: -1e9, intensidade: 0 })),
    proximo: 0,
    ultimoCarimbo: null, // {x,z,tempo}
    barco: { x: 0, z: 0, heading: 0, velocidade: 0 },
    splash: { x: 0, z: 0, tempo: -1e9, intensidade: 0 },
  };
}

// XZ só vale no teto SSOT de coordenada (50 km, mesma régua do
// setter em water.js e do núcleo nado/barco): finito absurdo
// (1e308) registrava barco/splash fora do mundo — o snapshot
// publicava centro/raio absurdos, o setter rejeitava sem mexer e o
// wake velho ficava congelado no shader; splash absurdo sozinho
// ainda ligava ativo com raio gigante (gate do fragmento cobrindo
// a cidade inteira p/ um splash que o setter mata no slot).
// Carimbo ganha a folga do meio-casco: nasce deslocado da popa e
// barco encostado na borda do teto não perde o snapshot inteiro.
const coordWakeOk = (v, folga = 0) => Number.isFinite(v)
  && Math.abs(v) <= COORD_MAX_M + folga;
// Fotografia protegida, campo a campo e uma única vez: getter
// hostil lançava no registro/snapshot (frame do runtime) e getter
// mutante de barco.x validava em 0 e carimbava/ultimoCarimbo em
// 1e308 — o ponto conferido não era o ponto publicado. Ilegível
// vale ausente; quem usa é só a fotografia validada.
const lerWake = (obj, campo) => {
  try { return obj?.[campo]; } catch { return undefined; }
};
// Array.isArray cru lança em proxy revogado e length cru lança em
// getter hostil: carimbos revogado/hostil derrubava o snapshot no
// frame (contra o vazio declarado dele) e o registro nem reparava
// o anel. Mesma régua protegida do espelho CPU (amostrarWake).
const ehArrayWake = (v) => {
  try { return Array.isArray(v); } catch { return false; }
};
const fotografarPontoWake = (p, folga = 0) => {
  if (!p || typeof p !== 'object') return null;
  const foto = {
    x: lerWake(p, 'x'), z: lerWake(p, 'z'),
    tempo: lerWake(p, 'tempo'), intensidade: lerWake(p, 'intensidade'),
  };
  return coordWakeOk(foto.x, folga) && coordWakeOk(foto.z, folga)
    && Number.isFinite(foto.tempo) && Number.isFinite(foto.intensidade)
    ? foto : null;
};
const pontoWakeValido = (p, folga = 0) => fotografarPontoWake(p, folga) !== null;

// Lista conferida por índice: every() pula buraco de array esparso,
// e o buraco aprovava p/ lançar na desestruturação do espelho CPU
// (historico esparso) ou virar historico esparso no snapshot.
// Índice ilegível (getter hostil no array) vale item ausente.
const listaDensaValida = (lista, itemValido) => {
  // length fotografado e capado no anel: mutante que troca o 16
  // conferido por length gigante não trava o reparo no laço.
  const total = lerWake(lista, 'length');
  if (!Number.isInteger(total) || total < 0
    || total > WAKE.historicoN) return false;
  for (let i = 0; i < total; i += 1) {
    if (!itemValido(lerWake(lista, i))) return false;
  }
  return true;
};

// Estado interno malformado no REGISTRO (fronteira irmã do snapshot,
// que já cai no vazio declarado): carimbos ausente/esparso lançava
// no update do runtime, proximo absurdo (1e9/NaN/'3') explodia o
// anel p/ length bilionário ou matava a trilha p/ sempre (snapshot
// vazio eterno) e ultimoCarimbo quebrado travava o carimbo novo.
// Repara p/ o anel vazio/índice são e segue registrando — o barco
// atual é fato novo, não depende do histórico corrompido. Estado
// que nem aceita escrita (congelado) reprova sem lançar.
function repararEstadoWake(estado) {
  if (!estado || typeof estado !== 'object') return false;
  try {
    const carimbos = lerWake(estado, 'carimbos');
    if (!ehArrayWake(carimbos)
      || lerWake(carimbos, 'length') !== WAKE.historicoN
      || !listaDensaValida(carimbos,
        (c) => pontoWakeValido(c, WAKE.cascoComprimentoM / 2))) {
      estado.carimbos = criarEstadoWake().carimbos;
      estado.proximo = 0;
      estado.ultimoCarimbo = null;
    } else if (Object.isFrozen(carimbos)) {
      estado.carimbos = [...carimbos];
    }
    const proximo = lerWake(estado, 'proximo');
    if (!Number.isInteger(proximo)
      || proximo < 0 || proximo >= WAKE.historicoN) {
      estado.proximo = 0;
    }
    const ultimo = lerWake(estado, 'ultimoCarimbo');
    if (ultimo != null
      && !(coordWakeOk(lerWake(ultimo, 'x'))
        && coordWakeOk(lerWake(ultimo, 'z'))
        && Number.isFinite(lerWake(ultimo, 'tempo')))) {
      estado.ultimoCarimbo = null;
    }
    return true;
  } catch {
    return false;
  }
}

// Registra a posição atual do barco: atualiza o uniforme do padrão de
// Kelvin/colar sempre; carimba a trilha só andando (tempo OU distância
// mínimos), p/ a curva da trilha sobreviver à virada. Parado não
// carimba — a trilha velha desvanece sozinha em vidaTrilhaS.
export function registrarBarcoWake(estado, barco, tempo) {
  // Barco fotografado uma única vez: a pose validada é a pose
  // registrada/carimbada (getter mutante não troca no meio).
  const bx = lerWake(barco, 'x');
  const bz = lerWake(barco, 'z');
  const headingCru = lerWake(barco, 'heading');
  const speedCru = lerWake(barco, 'speed');
  const velocidadeCrua = Number.isFinite(speedCru) ? speedCru
    : lerWake(barco, 'velocidade');
  if (!coordWakeOk(bx) || !coordWakeOk(bz)
    || !Number.isFinite(tempo)
    || !repararEstadoWake(estado)) return false;
  const barcoFoto = {
    x: bx, z: bz,
    heading: Number.isFinite(headingCru) ? headingCru : 0,
    velocidade: Number.isFinite(velocidadeCrua) ? velocidadeCrua : 0,
  };
  try {
    estado.barco = barcoFoto;
  } catch {
    return false;
  }
  const intensidade = intensidadeWake(barcoFoto.velocidade);
  if (intensidade <= 0) return true;
  const ultimoCru = lerWake(estado, 'ultimoCarimbo');
  const ultimo = ultimoCru == null ? null : {
    x: lerWake(ultimoCru, 'x'), z: lerWake(ultimoCru, 'z'),
    tempo: lerWake(ultimoCru, 'tempo'),
  };
  const ultimoValido = ultimo !== null
    && coordWakeOk(ultimo.x) && coordWakeOk(ultimo.z)
    && Number.isFinite(ultimo.tempo);
  const longe = !ultimoValido
    || Math.hypot(bx - ultimo.x, bz - ultimo.z) >= WAKE.distanciaCarimboM;
  const velho = !ultimoValido || tempo - ultimo.tempo >= WAKE.intervaloCarimboS;
  if (!longe && !velho) return true;
  // Carimbo na extremidade que fica p/ trás do movimento (é lá que
  // a água turva nasce), não no centro: de ré (velocidade < 0, o
  // stepBoat vai até −2 m/s) quem lidera é a popa e a trilha nasce
  // do lado da proa.
  const s = Math.sin(barcoFoto.heading);
  const c = Math.cos(barcoFoto.heading);
  const meio = WAKE.cascoComprimentoM / 2;
  const sinal = barcoFoto.velocidade < 0 ? -1 : 1;
  // Anel/índice fotografados: proximo mutante não explode o anel
  // depois do reparo conferir o índice são.
  const carimbos = lerWake(estado, 'carimbos');
  const proximoCru = lerWake(estado, 'proximo');
  if (!ehArrayWake(carimbos)
    || lerWake(carimbos, 'length') !== WAKE.historicoN) {
    return false;
  }
  const proximo = Number.isInteger(proximoCru)
    && proximoCru >= 0 && proximoCru < WAKE.historicoN ? proximoCru : 0;
  try {
    carimbos[proximo] = {
      x: bx - s * meio * sinal, z: bz - c * meio * sinal,
      tempo, intensidade,
    };
    estado.proximo = (proximo + 1) % WAKE.historicoN;
    estado.ultimoCarimbo = { x: bx, z: bz, tempo };
  } catch {
    return false;
  }
  return true;
}

// Splash de entrada/braçada do nadador: anel expansivo procedural no
// shader (uniforme centro+tempo), sem sistema de partículas novo.
export function registrarSplashWake(estado, x, z, tempo, intensidade = 1) {
  if (!estado || typeof estado !== 'object'
    || !coordWakeOk(x) || !coordWakeOk(z)
    || !Number.isFinite(tempo)) return false;
  try {
    estado.splash = { x, z, tempo, intensidade: clamp01(intensidade) };
  } catch {
    return false;
  }
  return true;
}

// Snapshot p/ uniformes + gate de distância do fragmento: centro/raio
// cobrem barco + V + carimbos vivos + splash; fora do raio o shader
// nem avalia. ativo=0 (parado, sem trilha/splash vivos) = custo zero
// e visual anterior exato.
function snapshotWakeVazio() {
  const vazio = criarEstadoWake();
  return {
    ativo: false,
    barco: { ...vazio.barco, intensidade: 0, alcanceM: alcanceWakeM(0) },
    centro: { x: 0, z: 0, raioM: 0 }, carimbosVivos: 0, splashVivo: false,
    historico: vazio.carimbos.map((c) => [c.x, c.z, c.tempo, c.intensidade]),
    splash: [0, 0, vazio.splash.tempo, 0],
  };
}

export function snapshotWake(estado, tempo) {
  // Estado interno malformado não vira uniforme NaN nem lança no
  // frame: barco/carimbo/splash sem campo finito (ou anel fora dos
  // 16 carimbos que o shader espera) cai no snapshot vazio declarado,
  // mesma semântica de estado ausente/tempo inválido. Tudo é
  // fotografado uma única vez: getter hostil vale campo ausente e
  // getter mutante não valida um ponto e publica outro no uniforme.
  const barcoCru = lerWake(estado, 'barco');
  const barco = {
    x: lerWake(barcoCru, 'x'), z: lerWake(barcoCru, 'z'),
    heading: lerWake(barcoCru, 'heading'),
    velocidade: lerWake(barcoCru, 'velocidade'),
  };
  const carimbosCru = lerWake(estado, 'carimbos');
  const carimbos = ehArrayWake(carimbosCru)
    && lerWake(carimbosCru, 'length') === WAKE.historicoN
    ? Array.from({ length: WAKE.historicoN }, (_, i) => fotografarPontoWake(
      lerWake(carimbosCru, i), WAKE.cascoComprimentoM / 2))
    : null;
  const splash = fotografarPontoWake(lerWake(estado, 'splash'));
  if (!Number.isFinite(tempo)
    || !coordWakeOk(barco.x) || !coordWakeOk(barco.z)
    || ![barco.heading, barco.velocidade].every(Number.isFinite)
    || carimbos === null || carimbos.includes(null)
    || splash === null) {
    return snapshotWakeVazio();
  }
  // Velocidade do snapshot é a que vai ao uniforme float32: teto do
  // alcance (9 m/s) também aqui, senão 1e308 vira Infinity na GPU
  // mesmo com intensidade/alcance já capados no núcleo.
  const velocidade = Math.max(-9, Math.min(9, barco.velocidade));
  const intensidade = intensidadeWake(velocidade);
  const alcance = alcanceWakeM(velocidade);
  // Carimbo no futuro (relógio congelado/rebobinado via freeze) não
  // está vivo: idade negativa contava como viva e mantinha ativo/raio
  // fantasmas, embora amostrarWake/GLSL já ignorassem idade < 0 —
  // mesma régua do splash abaixo.
  const vivos = carimbos.filter((c) => {
    const idade = tempo - c.tempo;
    return clamp01(c.intensidade) > 0 && idade >= 0 && idade < WAKE.vidaTrilhaS;
  });
  const splashIdade = tempo - splash.tempo;
  const splashVivo = clamp01(splash.intensidade) > 0
    && splashIdade >= 0 && splashIdade < WAKE.splashVidaS;
  const ativo = intensidade > 0 || vivos.length > 0 || splashVivo;
  let raio = alcance + WAKE.cascoComprimentoM;
  for (const c of vivos) {
    raio = Math.max(raio,
      Math.hypot(c.x - barco.x, c.z - barco.z) + 6);
  }
  if (splashVivo) {
    raio = Math.max(raio,
      Math.hypot(splash.x - barco.x, splash.z - barco.z) + 4);
  }
  return {
    ativo,
    barco: { ...barco, velocidade, intensidade, alcanceM: alcance },
    centro: { x: barco.x, z: barco.z, raioM: ativo ? raio : 0 },
    carimbosVivos: vivos.length,
    splashVivo,
    // Arrays planos p/ o adaptador Three copiar nos uniformes.
    // Intensidade fora de 0..1 é clampada aqui, não no shader.
    historico: carimbos.map(
      (c) => [c.x, c.z, c.tempo, clamp01(c.intensidade)]),
    splash: [splash.x, splash.z, splash.tempo, clamp01(splash.intensidade)],
  };
}

// Espelho JS da fórmula do fragmento (mesmas constantes): devolve
// {espuma, turbidez} em [0,1] no ponto XZ. ruido ∈ [0,1] quebra a
// espuma (no shader vem do slope map assado; aqui neutro 0,5).
export function amostrarWake(x, z, snapshot, tempo, ruido = 0.5) {
  const zero = { espuma: 0, turbidez: 0 };
  // Snapshot malformado (manual/corrompido) é zero declarado, nunca
  // lançamento nem NaN: barco/centro sem campo finito, alcance <= 0
  // (dividia o envelope) ou carimbo/splash que não é vec4 finito.
  // Snapshot fotografado campo a campo, uma única vez (mesma régua
  // do registro/snapshot): getter hostil em ativo/barco/histórico
  // lançava o erro cru no espelho CPU, mutante validava um ponto e
  // amostava outro, e ativo 'false' (truthy) ligava a amostra.
  // Ilegível vale snapshot malformado (zero declarado); o conferido
  // é o amostrado.
  const fotografarVec4 = (v, folga = 0) => {
    let ehArray = false;
    try { ehArray = Array.isArray(v); } catch { ehArray = false; }
    if (!ehArray || !(lerWake(v, 'length') >= 4)) return null;
    const foto = [lerWake(v, 0), lerWake(v, 1), lerWake(v, 2), lerWake(v, 3)];
    return coordWakeOk(foto[0], folga) && coordWakeOk(foto[1], folga)
      && Number.isFinite(foto[2]) && Number.isFinite(foto[3]) ? foto : null;
  };
  const barcoCru = lerWake(snapshot, 'barco');
  const centroCru = lerWake(snapshot, 'centro');
  const barco = {
    x: lerWake(barcoCru, 'x'), z: lerWake(barcoCru, 'z'),
    heading: lerWake(barcoCru, 'heading'),
    velocidade: lerWake(barcoCru, 'velocidade'),
    intensidade: lerWake(barcoCru, 'intensidade'),
    alcanceM: lerWake(barcoCru, 'alcanceM'),
  };
  const centro = {
    x: lerWake(centroCru, 'x'), z: lerWake(centroCru, 'z'),
    raioM: lerWake(centroCru, 'raioM'),
  };
  const historicoCru = lerWake(snapshot, 'historico');
  let historico = null;
  try {
    const historicoN = Array.isArray(historicoCru)
      ? lerWake(historicoCru, 'length') : null;
    // Teto do produtor/shader (historicoN carimbos): histórico maior
    // contava na CPU carimbo que o uniforme de 16 slots nunca recebe
    // (espelho divergia da GPU) e lista gigante travava a amostra
    // fotografando item a item. Acima do teto vale malformado.
    if (Number.isSafeInteger(historicoN) && historicoN >= 0
      && historicoN <= WAKE.historicoN) {
      historico = Array.from(
        { length: historicoN },
        (_, i) => fotografarVec4(
          lerWake(historicoCru, i), WAKE.cascoComprimentoM / 2));
      if (historico.includes(null)) historico = null;
    }
  } catch { historico = null; }
  const splash = fotografarVec4(lerWake(snapshot, 'splash'));
  if (lerWake(snapshot, 'ativo') !== true
    || ![x, z, tempo].every(Number.isFinite)
    || !coordWakeOk(barco.x) || !coordWakeOk(barco.z)
    || !coordWakeOk(centro.x) || !coordWakeOk(centro.z)
    || ![barco.heading, barco.velocidade, barco.intensidade,
      centro.raioM].every(Number.isFinite)
    || !(barco.alcanceM > 0) || !Number.isFinite(barco.alcanceM)
    || centro.raioM < 0
    || historico === null || splash === null) {
    return zero;
  }
  // Escalares no domínio que o setter GPU publica (setWake clampa
  // velocidade ±9, alcance ≤64 e raio ≤50 km nos uniformes): o
  // espelho lia os crus e snapshot manual absurdo divergia da GPU
  // — alcance 1e308 dobrava a turbidez (envelope sem decaimento) e
  // velocidade 1e308 esticava o λ transversal p/ infinito. O
  // produtor (snapshotWake) já nasce dentro do domínio; caminho
  // válido inalterado.
  const velocidade = Math.max(-9, Math.min(9, barco.velocidade));
  const alcanceM = Math.min(barco.alcanceM, alcanceWakeM(9));
  const raioM = Math.min(centro.raioM, COORD_MAX_M);
  const dx = x - centro.x;
  const dz = z - centro.z;
  if (dx * dx + dz * dz > raioM ** 2) return zero;
  const quebra = 0.55 + 0.45 * clamp01(ruido);
  // Referencial do movimento, não da proa: de ré o V/colar/churn
  // viram p/ o lado da popa que lidera (intensidade já usa |v|;
  // sem o sinal, o rastro nascia à frente do barco andando p/ trás).
  const sinal = velocidade < 0 ? -1 : 1;
  const s = Math.sin(barco.heading) * sinal;
  const c = Math.cos(barco.heading) * sinal;
  const relX = x - barco.x;
  const relZ = z - barco.z;
  const longitudinal = relX * s + relZ * c; // + proa, − popa
  const lateral = relX * c - relZ * s;
  const meioComp = WAKE.cascoComprimentoM / 2;
  const meioBoca = WAKE.cascoBocaM / 2;
  const intensidade = clamp01(barco.intensidade);
  let espuma = 0;
  let turbidez = 0;

  if (intensidade > 0) {
    // V de Kelvin: ápice na proa, braços a 19,47° p/ trás. O padrão é
    // estacionário no referencial do barco (sem tempo na fase) — é a
    // física do Kelvin, não textura rolando.
    const atrasDaProa = meioComp - longitudinal;
    const atrasDaPopa = -longitudinal - meioComp;
    if (atrasDaProa > 0) {
      const bracoLateral = Math.tan(WAKE.anguloKelvinRad) * atrasDaProa;
      const largura = 0.35 + 0.045 * atrasDaProa;
      const envelope = Math.exp(-Math.max(atrasDaPopa, 0) / (alcanceM * 0.6))
        * (1 - smoothstep(alcanceM * 0.8, alcanceM, atrasDaPopa));
      // Ondas divergentes ao longo do braço (listras estacionárias).
      const listras = 0.75 + 0.25 * Math.sin(atrasDaProa * 2.1);
      const braco = gauss((Math.abs(lateral) - bracoLateral) / largura)
        * envelope * listras;
      espuma = Math.max(espuma, braco * intensidade);
      // Interior do V: água turva + ondas transversais atrás da popa
      // (λ visual comprimida: a física 2πv²/g é longa demais p/ baía).
      if (atrasDaPopa > 0) {
        const dentro = 1 - smoothstep(bracoLateral * 0.55, bracoLateral,
          Math.abs(lateral));
        const lambda = Math.max(3, 0.9 * Math.abs(velocidade));
        const transversal = 0.5 + 0.5 * Math.sin(
          (atrasDaPopa / lambda) * Math.PI * 2);
        turbidez = Math.max(turbidez, dentro * envelope * intensidade * 0.55);
        espuma = Math.max(espuma,
          dentro * transversal * envelope * intensidade * 0.38);
      }
    }
    // Colar de casco: anel elíptico na linha d'água do casco (some a
    // linha dura água×casco, que o campo assado não vê por ser
    // dinâmico), mais forte na proa; churn de espuma atrás da popa.
    const q = Math.hypot(lateral / (meioBoca + 0.28),
      longitudinal / (meioComp + 0.38));
    const colar = gauss((q - 1) / 0.15)
      * (0.62 + 0.38 * smoothstep(-meioComp, meioComp, longitudinal));
    const churn = gauss(Math.hypot(lateral, longitudinal + meioComp + 0.7) / 1.7);
    espuma = Math.max(espuma,
      Math.max(colar, churn * 0.9) * intensidade);
  }

  // Trilha turva dos carimbos: disco que cresce e desvanece em 6 s —
  // guarda a curva quando o barco vira (o V analítico é reto).
  for (const [cx, cz, t0, intenBruta] of historico) {
    const inten = clamp01(intenBruta);
    const idade = tempo - t0;
    if (inten <= 0 || idade < 0 || idade >= WAKE.vidaTrilhaS) continue;
    const raio = 1.25 + 0.55 * idade;
    const d = Math.hypot(x - cx, z - cz);
    const vida = (1 - idade / WAKE.vidaTrilhaS) ** 1.5;
    const disco = gauss(d / raio) * vida * inten;
    espuma = Math.max(espuma, disco * 0.75);
    turbidez = Math.max(turbidez, disco * 0.6);
  }

  // Splash do nadador: anel que expande e some em 1,4 s.
  const [sx, sz, st0, sIntBruta] = splash;
  const sInt = clamp01(sIntBruta);
  const sIdade = tempo - st0;
  if (sInt > 0 && sIdade >= 0 && sIdade < WAKE.splashVidaS) {
    const raio = 0.4 + WAKE.splashVelocidadeMps * sIdade;
    const anel = gauss((Math.hypot(x - sx, z - sz) - raio) / 0.22)
      * (1 - sIdade / WAKE.splashVidaS) * sInt;
    espuma = Math.max(espuma, anel);
  }

  return {
    espuma: clamp01(espuma * quebra),
    turbidez: clamp01(turbidez),
  };
}

// Literal float GLSL: inteiro cru (3) não compila em operação com float
// (erro real no PC, 2026-12-18) — mesma régua dos demais glslFloat.
const f = (v) => Number(v.toFixed(6)).toFixed(6).replace(/0+$/, '').replace(/\.$/, '.0');

// GLSL gerado das constantes acima. Uniformes (dono: water.js):
// uWakeBarco vec4(x,z,sinH,cosH), uWakeParams vec4(velocidade,
// intensidade, alcanceM, ativo), uWakeCentro vec4(x,z,raioM,0),
// uWakeHistorico[16] vec4(x,z,tempo,intensidade),
// uWakeSplash vec4(x,z,tempo,intensidade).
// Devolve vec2(espuma, turbidez); fora do raio retorna 0 sem avaliar
// o loop de carimbos (branch coerente por distância ao barco).
export function wakeGLSL() {
  return /* glsl */`
uniform vec4 uWakeBarco;
uniform vec4 uWakeParams;
uniform vec4 uWakeCentro;
uniform vec4 uWakeHistorico[${WAKE.historicoN}];
uniform vec4 uWakeSplash;

vec2 wakeAgua(vec2 xz, float tempo, float ruido) {
  if (uWakeParams.w < 0.5) return vec2(0.0);
  vec2 dc = xz - uWakeCentro.xy;
  if (dot(dc, dc) > uWakeCentro.z * uWakeCentro.z) return vec2(0.0);
  float quebra = 0.55 + 0.45 * clamp(ruido, 0.0, 1.0);
  // De ré (velocidade assinada < 0) o referencial vira p/ a popa
  // que lidera — mesmo sinal do amostrarWake (CPU=GPU).
  vec2 proa = uWakeBarco.zw * (uWakeParams.x < 0.0 ? -1.0 : 1.0);
  vec2 bordo = vec2(proa.y, -proa.x);
  vec2 rel = xz - uWakeBarco.xy;
  float longitudinal = dot(rel, proa);
  float lateral = dot(rel, bordo);
  float intensidade = uWakeParams.y;
  float espuma = 0.0;
  float turbidez = 0.0;
  if (intensidade > 0.0) {
    float atrasDaProa = ${f(WAKE.cascoComprimentoM / 2)} - longitudinal;
    float atrasDaPopa = -longitudinal - ${f(WAKE.cascoComprimentoM / 2)};
    if (atrasDaProa > 0.0) {
      float bracoLateral = ${f(Math.tan(WAKE.anguloKelvinRad))} * atrasDaProa;
      float largura = 0.35 + 0.045 * atrasDaProa;
      float alcance = uWakeParams.z;
      float envelope = exp(-max(atrasDaPopa, 0.0) / (alcance * 0.6))
        * (1.0 - smoothstep(alcance * 0.8, alcance, atrasDaPopa));
      float listras = 0.75 + 0.25 * sin(atrasDaProa * 2.1);
      float db = (abs(lateral) - bracoLateral) / largura;
      espuma = max(espuma, exp(-db * db) * envelope * listras * intensidade);
      if (atrasDaPopa > 0.0) {
        float dentro = 1.0 - smoothstep(bracoLateral * 0.55, bracoLateral,
          abs(lateral));
        float lambda = max(3.0, 0.9 * abs(uWakeParams.x));
        float transversal = 0.5 + 0.5 * sin(
          (atrasDaPopa / lambda) * ${f(Math.PI * 2)});
        turbidez = max(turbidez, dentro * envelope * intensidade * 0.55);
        espuma = max(espuma,
          dentro * transversal * envelope * intensidade * 0.38);
      }
    }
    float q = length(vec2(lateral / ${f(WAKE.cascoBocaM / 2 + 0.28)},
      longitudinal / ${f(WAKE.cascoComprimentoM / 2 + 0.38)}));
    float dq = (q - 1.0) / 0.15;
    float colar = exp(-dq * dq)
      * (0.62 + 0.38 * smoothstep(-${f(WAKE.cascoComprimentoM / 2)},
          ${f(WAKE.cascoComprimentoM / 2)}, longitudinal));
    float dchurn = length(vec2(lateral,
      longitudinal + ${f(WAKE.cascoComprimentoM / 2 + 0.7)})) / 1.7;
    float churn = exp(-dchurn * dchurn);
    espuma = max(espuma, max(colar, churn * 0.9) * intensidade);
  }
  for (int i = 0; i < ${WAKE.historicoN}; i++) {
    vec4 carimbo = uWakeHistorico[i];
    float idade = tempo - carimbo.z;
    if (carimbo.w <= 0.0 || idade < 0.0 || idade >= ${f(WAKE.vidaTrilhaS)}) continue;
    float raio = 1.25 + 0.55 * idade;
    float d = length(xz - carimbo.xy) / raio;
    float vida = pow(1.0 - idade / ${f(WAKE.vidaTrilhaS)}, 1.5);
    float disco = exp(-d * d) * vida * carimbo.w;
    espuma = max(espuma, disco * 0.75);
    turbidez = max(turbidez, disco * 0.6);
  }
  float sIdade = tempo - uWakeSplash.z;
  if (uWakeSplash.w > 0.0 && sIdade >= 0.0 && sIdade < ${f(WAKE.splashVidaS)}) {
    float raio = 0.4 + ${f(WAKE.splashVelocidadeMps)} * sIdade;
    float d = (length(xz - uWakeSplash.xy) - raio) / 0.22;
    espuma = max(espuma,
      exp(-d * d) * (1.0 - sIdade / ${f(WAKE.splashVidaS)}) * uWakeSplash.w);
  }
  return vec2(clamp(espuma * quebra, 0.0, 1.0), clamp(turbidez, 0.0, 1.0));
}
`;
}
