// Qualidade adaptativa por FPS (Bay of All Saints, slice urbano).
// Núcleo puro, sem Three.js/DOM: recebe o intervalo entre renders
// (ms) e decide a escala de pixelRatio sobre o teto do manifesto.
// Só mexe em resolução de render — não desliga efeito nenhum nem
// finge ganho: quem aplica é o main (setPixelRatio + setSize) e o
// snapshot declara escala/nível/motivo para o smoke conferir.
//
// Regras (histerese para não oscilar):
// - aquecimento inicial sem decisão (boot/streaming não punem);
// - janela de avaliação com FPS médio (frame capado p/ um hitch
//   isolado não derrubar a qualidade sozinho; teto do cap é
//   relativo ao alvo — ver push);
// - so desce abaixo de 70% do alvo (1 degrau; abaixo de 55%, 2):
//   o gargalo medido e draw call/CPU, nao pixel (GTX 750, 2026-12-16),
//   entao baixar resolucao a 77% do alvo so borrava sem ganhar FPS;
// - piso 0.7: nunca renderiza abaixo de 70% (qualidade Steam);
// - só sobe com 2 janelas seguidas a >=97% do alvo e após o
//   resfriamento da última descida;
// - frame longo (>500 ms) conta capado na janela: pausa isolada
//   não derruba (janela exige 20 frames), mas FPS baixo sustentado
//   desce a escala em vez de ficar invisivel para sempre;
// - buraco sem amostras descarta a janela velha uma vez (alt-tab),
//   mas buraco repetido é FPS extremo sustentado e conta na janela.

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
//
// Escalável p/ todos os jogadores (diretriz Ordax 2026-12-18):
// a GTX 750 é piso, não teto — efeito com custo/qualidade
// variável escala por tier em vez de valor fixo de GPU fraca.
// Itens 1–4 da pesquisa Reddit céu/água (2026-12-18) entram
// aqui como força 0..1: dither fica 1 em todos (custo ~0 e o
// banding é pior justamente na resolução baixa); fog de altura,
// bandas de espuma de margem e SSS de crista gastam cheio no
// alta e reduzem a força (não somem) no media. Leva visual
// 2026-12-18 (print Ordax: padrão repetitivo de cima, sem
// reflexo dourado): glitterSol/espumaSuperficie/causticasRaso
// seguem a mesma régua — alta cheio, media reduz sem sumir.
export const TIERS_CEU = Object.freeze({
  alta: Object.freeze({ nivel: 'alta', oitavasNuvem: 4, tamanhoRuidoNuvem: 256, pmrem: true, tamanhoIBL: 256, mapaSombra: 2048, dither: 1, fogAltura: 1, espumaBandas: 1, sssCrista: 1, glitterSol: 1, espumaSuperficie: 1, causticasRaso: 1 }),
  'media-alta': Object.freeze({ nivel: 'media-alta', oitavasNuvem: 3, tamanhoRuidoNuvem: 128, pmrem: true, tamanhoIBL: 128, mapaSombra: 1024, dither: 1, fogAltura: 0.7, espumaBandas: 0.7, sssCrista: 0.85, glitterSol: 0.85, espumaSuperficie: 0.7, causticasRaso: 0.7 }),
  media: Object.freeze({ nivel: 'media', oitavasNuvem: 2, tamanhoRuidoNuvem: 128, pmrem: false, tamanhoIBL: 0, mapaSombra: 512, dither: 1, fogAltura: 0.4, espumaBandas: 0.4, sssCrista: 0.6, glitterSol: 0.6, espumaSuperficie: 0.4, causticasRaso: 0.45 }),
});

// Aceita nome do nível ou índice; desconhecido cai p/ alta
// declarado (nunca tier inventado silencioso: nivel volta junto).
export function tierCeu(nivelOuIndice = 'alta') {
  // Só nome em texto ou índice numérico: objeto com toString hostil
  // lançava no hasOwn e objeto coagido ({toString:()=>'media'})
  // escolhia tier sem ser nível declarado.
  const nome = typeof nivelOuIndice === 'number'
    ? NIVEIS_QUALIDADE[Math.min(NIVEIS_QUALIDADE.length - 1, Math.max(0, Math.round(nivelOuIndice)))]
    : (typeof nivelOuIndice === 'string' ? nivelOuIndice : null);
  // Só chave própria: 'constructor' herdado virava tier fantasma.
  return Object.hasOwn(TIERS_CEU, nome) ? TIERS_CEU[nome] : TIERS_CEU.alta;
}

// Mesmo teto de sanidade do contrato de produção
// (tools/runtime/production.py, MAX_FPS_MAX): manifesto com
// max_fps 9999/1e308 nascia mirando o inalcançável e, a 60 FPS
// sustentados, despencava p/ escala 0.7/tier media do céu (sem
// PMREM) como se o PC estivesse abaixo do alvo.
export const ALVO_FPS_MAX = 1000;
// Piso de frame derivado do teto acima (SSOT): intervalo/p95
// abaixo de 1 ms é FPS instantâneo acima do teto de sanidade —
// produtor (push daqui, perfSnapshot) nunca emite, então
// consumidor (orçamento/gate D) que aceita 0 aprova medição
// impossível pelo teto "max" do p95.
export const FRAME_MS_MIN = 1000 / ALVO_FPS_MAX;
// Piso simétrico: alvo abaixo de 1 FPS não é meta de qualidade
// (menu só declara 30/60/sem limite; manifesto são pode declarar
// alvo baixo de PC fraco, mas <1 é manifesto quebrado) — sem o
// piso, max_fps 0,001 nascia mirando o trivial e, a 1 FPS
// sustentado, a escala nunca descia e o tier do céu ficava em
// alta (PMREM + mapa 2048) justamente no PC que não aguenta.
export const ALVO_FPS_MIN = 1;
const finitoPositivo = (valor, padrao) => (
  typeof valor === 'number' && Number.isFinite(valor)
  && valor >= ALVO_FPS_MIN && valor <= ALVO_FPS_MAX ? valor : padrao
);

export function createAdaptiveQuality(opcoes = {}) {
  // Opções não-objeto (null de save/config) lançavam TypeError na
  // desestruturação; fora do contrato vale o padrão inteiro
  // declarado (mesma régua dos criadores do céu/áudio).
  if (!opcoes || typeof opcoes !== 'object') opcoes = {};
  // Getter hostil derrubava a criação na desestruturação, apagando
  // também os campos sãos ao lado: cada campo é lido uma única vez
  // e protegido — ilegível vale o padrão declarado dele (mesma
  // régua das opções do áudio/pausa).
  const campo = (chave, padrao) => {
    try {
      const valor = opcoes[chave];
      return valor === undefined ? padrao : valor;
    } catch { return padrao; }
  };
  let targetFps = campo('targetFps', 30);
  let warmupMs = campo('warmupMs', 3000);
  let windowMs = campo('windowMs', 2000);
  let cooldownMs = campo('cooldownMs', 6000);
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
  let buracosSeguidos = 0;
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
      buracosSeguidos = 0;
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
      // Piso de frame na mesma régua do ALVO_FPS_MAX: abaixo de
      // 1 ms o FPS instantâneo passa do teto de sanidade (1000) —
      // dt minúsculo de granularidade do relógio/double rAF não é
      // FPS medido. Sem o piso, frames de 1e-308 ms com o relógio
      // avançando normal fechavam janela com fpsJanela Infinity
      // (null no JSON do snapshot) e contavam janela boa p/ subir
      // escala/tier do céu sem FPS nenhum por trás.
      if (!Number.isFinite(frame) || !Number.isFinite(agora)
        || frame < FRAME_MS_MIN) {
        return decisao(false, 'amostra ignorada (invalida)');
      }
      if (inicioMs === null) { inicioMs = agora; limparJanela(agora); }
      // Relógio andando para trás (troca de fonte de tempo): sem
      // reiniciar, agora-inicio fica negativo, o aquecimento nunca
      // acaba e a qualidade nunca decide. Reinicia declarado,
      // mantendo a escala aprendida.
      if (agora < inicioMs || (janelaInicioMs !== null && agora < janelaInicioMs)) {
        inicioMs = agora; limparJanela(agora); janelasBoas = 0;
        // O prazo de resfriamento era da era antiga do relógio:
        // mantê-lo prendia a subida p/ sempre (agora nunca alcança
        // o carimbo velho) e a escala ficava em media/sem PMREM
        // mesmo com FPS bom sustentado. Aquecimento + 2 janelas
        // boas no relógio novo já são a confirmação fresca.
        resfriarAteMs = 0;
        fpsJanela = 0; // snapshot não declara FPS da era antiga
        buracosSeguidos = 0;
        ultimoPushMs = agora;
        ultimoMotivo = 'relogio reiniciado, aquecendo';
        return decisao(false, ultimoMotivo);
      }
      // Buraco longo sem push (aba oculta/alt-tab: o main nem chama
      // sem foco): a janela coletada antes é velha e fechava no 1º
      // frame da volta, decidindo escala/tier por FPS de outra era.
      // Descarta a janela (escala aprendida fica, sem repetir o
      // aquecimento inteiro). Limiar é a própria janela (piso
      // 1 s): buraco maior que ela já é outra era — com o limiar
      // antigo de 10 s, alt-tab curto de 9 s escapava e o 1º push
      // da volta fechava a janela velha derrubando escala 1 -> 0,7
      // (tier media, sem PMREM) por FPS de antes da pausa, com
      // recuperação só após resfriamento + 2 janelas boas. Hitch
      // isolado até o tamanho da janela segue contando capado.
      // Buraco repetido, porém, não é volta de alt-tab: frame a
      // cada 11 s é FPS extremo sustentado e descartar todo push
      // prendia a escala em alta p/ sempre. Do 2º buraco seguido
      // em diante a
      // amostra conta na janela (frame capado, como o
      // frame longo) e a descida acontece; push em ritmo normal
      // zera a sequência e a próxima volta isolada descarta de novo.
      const buracoMs = ultimoPushMs === null ? 0 : agora - ultimoPushMs;
      ultimoPushMs = agora;
      if (buracoMs > Math.max(1000, windowMs) && agora - inicioMs >= warmupMs) {
        buracosSeguidos += 1;
        if (buracosSeguidos === 1) {
          limparJanela(agora);
          janelasBoas = 0;
          fpsJanela = 0;
          ultimoMotivo = 'janela velha descartada (buraco sem amostras)';
          return decisao(false, ultimoMotivo);
        }
      } else {
        buracosSeguidos = 0;
      }
      if (agora - inicioMs < warmupMs) {
        limparJanela(agora);
        ultimoMotivo = 'aquecendo (boot/streaming)';
        return decisao(false, ultimoMotivo);
      }
      if (janelaInicioMs === null) limparJanela(agora);
      janelaFrames += 1;
      // Cap do frame relativo ao alvo: cap fixo de 100 ms criava
      // piso de 10 FPS na janela — manifesto de PC fraco com alvo
      // baixo (<=14 FPS) e FPS real de 5 nunca descia escala/tier
      // (fpsJanela capado 10 ficava >=70% do alvo), preso em alta
      // (PMREM + mapa 2048) justamente no PC que não aguenta.
      // Teto = frame de metade do alvo (piso da janela = 50% do
      // alvo, abaixo dos 55% da descida de 2 degraus), nunca
      // abaixo dos 100 ms de sempre: alvo >=20 inalterado, hitch
      // isolado segue sem derrubar sozinho em qualquer alvo.
      janelaMs += Math.min(frame, Math.max(100, 2000 / alvo));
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
        // Prazo restante maior que o próprio resfriamento só existe
        // se o relógio trocou de era fora do push (desliga/religa
        // zera inicioMs e a volta p/ trás não é detectada): prazo
        // de outra era vale expirado, senão a subida trava igual.
        if (resfriarAteMs - agora > cooldownMs) resfriarAteMs = agora;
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
