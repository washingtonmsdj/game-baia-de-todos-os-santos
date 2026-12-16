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

export const ESCALAS_QUALIDADE = [1, 0.85, 0.7];
export const NIVEIS_QUALIDADE = ['alta', 'media-alta', 'media'];

const finitoPositivo = (valor, padrao) => {
  const numero = Number(valor);
  return Number.isFinite(numero) && numero > 0 ? numero : padrao;
};

export function createAdaptiveQuality({
  targetFps = 30,
  warmupMs = 3000,
  windowMs = 2000,
  cooldownMs = 6000,
} = {}) {
  let alvo = finitoPositivo(targetFps, 30);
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
    };
  }

  return {
    snapshot,
    escala,
    nivel,
    // Liga/desliga sem perder a escala aprendida na sessão: voltar
    // para automática não repete o tombo inicial num PC fraco.
    setEnabled(valor) {
      if (ativo === Boolean(valor)) return snapshot(); // idempotente
      ativo = Boolean(valor);
      inicioMs = null;
      janelaInicioMs = null;
      janelasBoas = 0;
      ultimoMotivo = ativo ? 'automatica ligada, aquecendo' : 'qualidade manual';
      return snapshot();
    },
    setTargetFps(valor) {
      // 0 no menu = sem limite: alvo de qualidade vira 60 FPS.
      const novoAlvo = Number(valor) === 0 ? 60 : finitoPositivo(valor, alvo);
      if (novoAlvo !== alvo) { alvo = novoAlvo; janelasBoas = 0; janelaInicioMs = null; }
      return snapshot();
    },
    // frameMs = intervalo desde o render anterior; agoraMs =
    // relógio monotônico (performance.now). Retorna a decisão;
    // changed=true pede setPixelRatio no main.
    push(frameMs, agoraMs) {
      const decisao = (changed, motivo) => ({ changed, motivo, ...snapshot() });
      if (!ativo) return decisao(false, 'qualidade manual');
      const frame = Number(frameMs);
      const agora = Number(agoraMs);
      if (!Number.isFinite(frame) || !Number.isFinite(agora) || frame <= 0) {
        return decisao(false, 'amostra ignorada (invalida)');
      }
      if (inicioMs === null) { inicioMs = agora; limparJanela(agora); }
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
