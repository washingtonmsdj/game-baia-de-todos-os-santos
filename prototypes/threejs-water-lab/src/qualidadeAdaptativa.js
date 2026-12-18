// Qualidade adaptativa por FPS (Bay of All Saints, slice urbano).
// Núcleo puro, sem Three.js/DOM: recebe o intervalo entre renders
// (ms) e decide a escala de pixelRatio sobre o teto do manifesto.
// Só mexe em resolução de render — não desliga efeito nenhum nem
// finge ganho: quem aplica é o main (setPixelRatio + setSize) e o
// snapshot declara escala/nível/motivo para o smoke conferir.
//
// Regras (histerese para não oscilar):
// - aquecimento inicial sem decisão (boot/streaming não punem);
// - janela de avaliação com FPS médio (frame capado em 100 ms para
//   um hitch isolado não derrubar a qualidade sozinho);
// - so desce abaixo de 70% do alvo (1 degrau; abaixo de 55%, 2):
//   o gargalo medido e draw call/CPU, nao pixel (GTX 750, 2026-12-16),
//   entao baixar resolucao a 77% do alvo so borrava sem ganhar FPS;
// - piso 0.7: nunca renderiza abaixo de 70% (qualidade Steam);
// - só sobe com 2 janelas seguidas a >=97% do alvo e após o
//   resfriamento da última descida;
// - frame longo (>500 ms) conta capado em 100 ms na janela: pausa
//   isolada não derruba (janela exige 20 frames), mas FPS baixo
//   sustentado desce a escala em vez de ficar invisivel para sempre.

// Congeladas como TIERS_CEU: régua SSOT mutável por qualquer
// importador dessincronizava escala x nível x tier em silêncio.
export const ESCALAS_QUALIDADE = Object.freeze([1, 0.85, 0.7]);
export const NIVEIS_QUALIDADE = Object.freeze(['alta', 'media-alta', 'media']);

// Tiers do céu (item 8, lanes/agua-ceu-ceu.md): mesma régua de
// nível da escala de resolução — fonte única, sem tabela paralela
// no main/ceu-three. Quem aplica é o céu (aplicarTierCeu) e o
// integrador (mapaSombra, item 6). Piso GTX 750: nível media
// desliga o PMREM (calibração sem IBL já existe no ceu-core) e
// corta oitavas/tamanho do ruído de nuvem; nada aqui desliga
// nuvem/fog — só custo de geração e de mapa.
export const TIERS_CEU = Object.freeze({
  alta: Object.freeze({ nivel: 'alta', oitavasNuvem: 4, tamanhoRuidoNuvem: 256, pmrem: true, tamanhoIBL: 256, mapaSombra: 2048 }),
  'media-alta': Object.freeze({ nivel: 'media-alta', oitavasNuvem: 3, tamanhoRuidoNuvem: 128, pmrem: true, tamanhoIBL: 128, mapaSombra: 1024 }),
  media: Object.freeze({ nivel: 'media', oitavasNuvem: 2, tamanhoRuidoNuvem: 128, pmrem: false, tamanhoIBL: 0, mapaSombra: 512 }),
});

// Aceita nome do nível ou índice; desconhecido cai p/ alta
// declarado (nunca tier inventado silencioso: nivel volta junto).
export function tierCeu(nivelOuIndice = 'alta') {
  const nome = typeof nivelOuIndice === 'number'
    ? NIVEIS_QUALIDADE[Math.min(NIVEIS_QUALIDADE.length - 1, Math.max(0, Math.round(nivelOuIndice)))]
    : nivelOuIndice;
  // Só chave própria: 'constructor' herdado virava tier fantasma.
  return Object.hasOwn(TIERS_CEU, nome) ? TIERS_CEU[nome] : TIERS_CEU.alta;
}

// Mesmo teto de sanidade do contrato de produção
// (tools/runtime/production.py, MAX_FPS_MAX): manifesto com
// max_fps 9999/1e308 nascia mirando o inalcançável e, a 60 FPS
// sustentados, despencava p/ escala 0.7/tier media do céu (sem
// PMREM) como se o PC estivesse abaixo do alvo.
export const ALVO_FPS_MAX = 1000;
const finitoPositivo = (valor, padrao) => (
  typeof valor === 'number' && Number.isFinite(valor)
  && valor > 0 && valor <= ALVO_FPS_MAX ? valor : padrao
);

export function createAdaptiveQuality(opcoes = {}) {
  // Opções não-objeto (null de save/config) lançavam TypeError na
  // desestruturação; fora do contrato vale o padrão inteiro
  // declarado (mesma régua dos criadores do céu/áudio).
  if (!opcoes || typeof opcoes !== 'object') opcoes = {};
  let {
    targetFps = 30,
    warmupMs = 3000,
    windowMs = 2000,
    cooldownMs = 6000,
  } = opcoes;
  // Opção inválida cai no padrão declarado: NaN em warmup/window/
  // cooldown desligava aquecimento, janela e resfriamento em
  // silêncio (comparação com NaN é sempre falsa) e a escala
  // despencava/saltava sem histerese nenhuma. Só número de
  // verdade: Number(null/false/'') === 0 zerava os três tempos
  // (sem aquecimento, queda imediata p/ o tier media do céu) e
  // Number('30') fingia alvo medido que ninguém declarou.
  // Teto de sanidade dos tempos (mesma família do ALVO_FPS_MAX):
  // finito absurdo (1e9/1e308 de config/manifesto) passava no
  // ">= 0" e prendia a decisão p/ sempre — aquecimento/janela que
  // nunca fecham (escala/tier do céu nunca descem no PC fraco) ou
  // resfriamento infinito (nunca sobe de volta). Acima do teto
  // generoso vale o padrão declarado, como opção inválida.
  const tempoValido = (valor, padrao, tetoMs) => (
    typeof valor === 'number' && Number.isFinite(valor)
    && valor >= 0 && valor <= tetoMs ? valor : padrao
  );
  warmupMs = tempoValido(warmupMs, 3000, 60000);
  windowMs = tempoValido(windowMs, 2000, 30000);
  cooldownMs = tempoValido(cooldownMs, 6000, 120000);
  // 0 = sem limite no menu/manifesto: alvo de qualidade 60, a
  // MESMA regra do setTargetFps — construtor com max_fps 0 nascia
  // mirando 30 até o primeiro aplicarConfiguracoes. Só o 0
  // numérico: max_fps null/false/'' do manifesto coagia p/ 0 e
  // inventava "sem limite" (alvo 60) em vez do padrão declarado.
  const normalizarAlvo = (valor, padrao) => (valor === 0 ? 60 : finitoPositivo(valor, padrao));
  let alvo = normalizarAlvo(targetFps, 30);
  let ativo = false;
  let indice = 0; // 0 = escala 1 (teto do manifesto)
  let inicioMs = null;
  let janelaInicioMs = null;
  let janelaFrames = 0;
  let janelaMs = 0;
  let janelasBoas = 0;
  let resfriarAteMs = 0;
  let mudancas = 0;
  let fpsJanela = 0;
  let ultimoPushMs = null;
  let ultimoMotivo = 'aguardando amostras';

  const escala = () => ESCALAS_QUALIDADE[indice];
  const nivel = () => NIVEIS_QUALIDADE[indice];

  function limparJanela(agoraMs) {
    janelaInicioMs = agoraMs;
    janelaFrames = 0;
    janelaMs = 0;
  }

  function snapshot() {
    return {
      ativo,
      escala: escala(),
      nivel: nivel(),
      alvoFps: alvo,
      fpsJanela: Math.round(fpsJanela * 10) / 10,
      mudancas,
      ultimoMotivo,
      tierCeu: tierCeu(nivel()),
    };
  }

  return {
    snapshot,
    escala,
    nivel,
    tierCeu: () => tierCeu(nivel()),
    // Liga/desliga sem perder a escala aprendida na sessão: voltar
    // para automática não repete o tombo inicial num PC fraco.
    setEnabled(valor) {
      // Booleano estrito (família URL/save): 'false' truthy ligava
      // a automática — e o tier do céu junto — contra a escolha
      // manual declarada.
      const ligado = valor === true;
      if (ativo === ligado) return snapshot(); // idempotente
      ativo = ligado;
      inicioMs = null;
      janelaInicioMs = null;
      ultimoPushMs = null;
      fpsJanela = 0; // snapshot não declara FPS de janela velha
      janelasBoas = 0;
      ultimoMotivo = ativo ? 'automatica ligada, aquecendo' : 'qualidade manual';
      return snapshot();
    },
    setTargetFps(valor) {
      const novoAlvo = normalizarAlvo(valor, alvo);
      if (novoAlvo !== alvo) {
        alvo = novoAlvo; janelasBoas = 0; janelaInicioMs = null; fpsJanela = 0;
      }
      return snapshot();
    },
    // frameMs = intervalo desde o render anterior; agoraMs =
    // relógio monotônico (performance.now). Retorna a decisão;
    // changed=true pede setPixelRatio no main.
    push(frameMs, agoraMs) {
      const decisao = (changed, motivo) => ({ changed, motivo, ...snapshot() });
      if (!ativo) return decisao(false, 'qualidade manual');
      // Só número de verdade: frame true/'16' e relógio '1000'
      // coagiam e fingiam amostra medida na janela do tier.
      const frame = typeof frameMs === 'number' ? frameMs : NaN;
      const agora = typeof agoraMs === 'number' ? agoraMs : NaN;
      if (!Number.isFinite(frame) || !Number.isFinite(agora) || frame <= 0) {
        return decisao(false, 'amostra ignorada (invalida)');
      }
      if (inicioMs === null) { inicioMs = agora; limparJanela(agora); }
      // Relógio andando para trás (troca de fonte de tempo): sem
      // reiniciar, agora-inicio fica negativo, o aquecimento nunca
      // acaba e a qualidade nunca decide. Reinicia declarado,
      // mantendo a escala aprendida.
      if (agora < inicioMs || (janelaInicioMs !== null && agora < janelaInicioMs)) {
        inicioMs = agora; limparJanela(agora); janelasBoas = 0;
        ultimoPushMs = agora;
        ultimoMotivo = 'relogio reiniciado, aquecendo';
        return decisao(false, ultimoMotivo);
      }
      // Buraco longo sem push (aba oculta/alt-tab: o main nem chama
      // sem foco): a janela coletada antes é velha e fechava no 1º
      // frame da volta, decidindo escala/tier por FPS de outra era.
      // Descarta a janela (escala aprendida fica, sem repetir o
      // aquecimento inteiro); limiar alto p/ FPS extremo legítimo
      // ainda conseguir fechar janela de 20 frames.
      const buracoMs = ultimoPushMs === null ? 0 : agora - ultimoPushMs;
      ultimoPushMs = agora;
      if (buracoMs > Math.max(10000, windowMs * 4) && agora - inicioMs >= warmupMs) {
        limparJanela(agora);
        janelasBoas = 0;
        fpsJanela = 0;
        ultimoMotivo = 'janela velha descartada (buraco sem amostras)';
        return decisao(false, ultimoMotivo);
      }
      if (agora - inicioMs < warmupMs) {
        limparJanela(agora);
        ultimoMotivo = 'aquecendo (boot/streaming)';
        return decisao(false, ultimoMotivo);
      }
      if (janelaInicioMs === null) limparJanela(agora);
      janelaFrames += 1;
      janelaMs += Math.min(frame, 100);
      if (agora - janelaInicioMs < windowMs || janelaFrames < 20) {
        return decisao(false, 'coletando janela');
      }
      fpsJanela = janelaFrames / (janelaMs / 1000);
      limparJanela(agora);
      const razao = fpsJanela / alvo;
      if (razao < 0.7 && indice < ESCALAS_QUALIDADE.length - 1) {
        const degraus = razao < 0.55 ? 2 : 1;
        indice = Math.min(ESCALAS_QUALIDADE.length - 1, indice + degraus);
        mudancas += 1;
        janelasBoas = 0;
        resfriarAteMs = agora + cooldownMs;
        ultimoMotivo = `fps ${fpsJanela.toFixed(1)} abaixo de 70% do alvo ${alvo}: escala ${escala()}`;
        return decisao(true, ultimoMotivo);
      }
      if (razao >= 0.97 && indice > 0) {
        // Janela boa durante o resfriamento nao conta: subir exige
        // confirmacao fresca depois dele (anti-oscilacao).
        janelasBoas = agora < resfriarAteMs ? 0 : janelasBoas + 1;
        if (janelasBoas >= 2 && agora >= resfriarAteMs) {
          indice -= 1;
          mudancas += 1;
          janelasBoas = 0;
          ultimoMotivo = `fps ${fpsJanela.toFixed(1)} sustentado no alvo ${alvo}: escala ${escala()}`;
          return decisao(true, ultimoMotivo);
        }
        ultimoMotivo = agora < resfriarAteMs
          ? 'fps bom, aguardando resfriamento para subir'
          : 'fps bom, confirmando antes de subir';
        return decisao(false, ultimoMotivo);
      }
      janelasBoas = 0;
      ultimoMotivo = indice >= ESCALAS_QUALIDADE.length - 1 && razao < 0.7
        ? 'ja na escala minima; fps segue abaixo do alvo'
        : 'fps dentro da faixa, mantem escala';
      return decisao(false, ultimoMotivo);
    },
  };
}
