// Menu de pausa + configurações (Bay of All Saints, slice urbano).
// Núcleo puro (normalizar/persistir/HTML escapado) + ligação DOM
// mínima, sem dependência de Three.js: testável com elemento falso.
// Quem aplica de verdade é o main (pixelRatio, teto de FPS, FOV,
// sensibilidade do PointerLockControls, mudo do áudio da água,
// visibilidade do HUD e os parâmetros de movimento da câmera —
// bob/lean/shake/FOV dinâmico da lane 1) via onSettings(settings).
// Rodada 5 da tela de início: o mesmo schema alimenta o painel de
// opções do menu inicial (telaInicio.js), uma fonte só.
// Configuração inválida/ausente cai para o padrão declarado — nunca
// inventa valor fora da faixa nem aprova terrain_review.

export const SETTINGS_KEY = 'boas-settings-v1';
// Vocabulario congelado (mesma regua de CLIMAS/MODOS): importador
// mutando a lista fazia a normalizacao aceitar qualidade/FPS
// inventados fora do schema declarado.
export const QUALIDADES = Object.freeze(['automatica', 'baixa', 'media', 'alta']);
import { CLIMAS, ROTULOS_CLIMA, climaValido, climaDaUrl } from './clima.js';
import { escaparHtml as escapar } from './erroCore.mjs';
import { abrirDialogoFoco, fecharDialogoFoco, prenderTabDialogo, elementoUtilizavel, ligarOuvinte, desligarOuvinte, ligarFecharCliqueFundo, definirAtributo, marcarDataset, lerDataset, objetoOpcoes, campoOpcoes, campoEvento, CAMPO_ILEGIVEL, atalhosTecla, escreverCampo, consultarElemento, elementoAtivo, focarElemento, gravarStorageConferido, parseJsonStorage } from './dialogoFoco.js';

// pt-BR: decimal com virgula no rotulo (1,0x), nao o ponto do toFixed.
// Mesma regua numeroValido das settings: Number(null/' '/false/[])
// e 0 finito e o rotulo caia no piso 0,3x em vez do padrao 1,0x —
// entrada ausente/corrompida nao e sensibilidade minima escolhida.
export const formatarSensibilidade = (v) => {
  const numero = numeroValido(v);
  const n = numero === null ? 1 : Math.min(2, Math.max(0.3, numero));
  return `${n.toFixed(1).replace('.', ',')}×`;
};
export { CLIMAS }; // reexport do SSOT (clima.js); visual opt-in, sem fingir hora/clima real

// Busca da sessao so vale string (location.search): o
// URLSearchParams tambem aceita registro/pares, e search objeto
// ({menu:'0'}, {clima:'chuva'}) ou array de pares inventava
// parametro que a URL nao declarou — autostart somente-leitura e
// travas de clima/camera sem flag nenhuma. Regua unica pausa/menu
// inicial: resto e sessao sem parametros.
export function paramsDaBuscaUrl(search) {
  return new URLSearchParams(typeof search === 'string' ? search : '');
}

// Trava de sessao declarada pela URL: ?clima=/?crepusculo=1 fixa o
// clima (climaDaUrl, SSOT) e ?vida=0 desliga a vida visual. Menu
// inicial e pausa derivam daqui quando quem cria nao passa a trava
// explicita — sem isso o seletor ficava habilitado numa sessao
// travada: trocar salvava a preferencia sem efeito nenhum (#5).
export function travaClimaVidaDaUrl(search) {
  const params = paramsDaBuscaUrl(search);
  return { climaTravado: climaDaUrl(params), vidaLigada: params.get('vida') !== '0' };
}
export const LIMITES_FPS = Object.freeze([30, 60, 0]); // 0 = sem limite

// Fronteira de opcoes da pausa (padroes/HTML/criacao): regua
// unica objetoOpcoes/campoOpcoes do dialogoFoco.js (SSOT telas).
export function defaultSettings(opcoesBrutas = {}) {
  const maxFps = campoOpcoes(objetoOpcoes(opcoesBrutas), 'maxFps', 30);
  return {
    qualidade: 'automatica',
    clima: 'dia',
    maxFps: LIMITES_FPS.includes(maxFps) ? maxFps : 30,
    fov: 68,
    sensibilidade: 1,
    mudo: false,
    mostrarHud: true,
    // Movimento de câmera (lane 1), todos ligados por padrão:
    bobCorrida: true,   // bob correndo + dip ao pousar (1ª pessoa)
    leanStrafe: true,   // inclinação lateral + dip entrar/sair do carro
    shakeColisao: true, // shake proporcional ao bater o carro
    fovDinamico: true,  // FOV abre com velocidade e fecha ao frear
    mira: true,         // segurar botão direito mira (3ª pessoa, prep-19)
    trocaOmbro: true,   // tecla V troca o ombro da 3ª pessoa
    avatarSegueCameraParado: false, // parado, girar o mouse gira o avatar (19B)
  };
}

// Numero de verdade ou string numerica do DOM (select/range). Null,
// '' e boolean NAO sao numero: Number(null)===0 transformava maxFps
// corrompido em 'sem limite' e fov null no piso, em vez do padrao.
export const numeroValido = (valor) => {
  if (typeof valor === 'number') return Number.isFinite(valor) ? valor : null;
  if (typeof valor === 'string' && valor.trim() !== '') {
    const numero = Number(valor);
    return Number.isFinite(numero) ? numero : null;
  }
  return null;
};
const clamp = (valor, min, max, padrao) => {
  const numero = numeroValido(valor);
  return numero !== null ? Math.min(max, Math.max(min, numero)) : padrao;
};

// Normaliza qualquer entrada (localStorage velho/adulterado, parcial)
// para um objeto completo dentro das faixas declaradas.
function normalizarComBase(raw, base) {
  // objetoOpcoes (SSOT telas): proxy revogado lancava no
  // Array.isArray cru em vez de valer a base declarada.
  const entrada = objetoOpcoes(raw);
  // Cada campo e lido uma vez so: qualidade/clima/maxFps eram lidos
  // na validacao E no retorno, e um getter mutante (valido na
  // primeira leitura, inventado na segunda) vazava qualidade/clima
  // fora do vocabulario e maxFps fora dos limites p/ a saida que
  // promete o schema. Getter que lanca vale campo ausente (base),
  // sem derrubar os demais — mesma regra do snapshot do boot.
  const campo = (chave) => {
    try { return entrada[chave]; } catch { return undefined; }
  };
  const qualidade = campo('qualidade');
  const clima = campo('clima');
  const maxFps = numeroValido(campo('maxFps'));
  const booleano = (chave) => {
    const valor = campo(chave);
    return typeof valor === 'boolean' ? valor : base[chave];
  };
  return {
    qualidade: QUALIDADES.includes(qualidade) ? qualidade : base.qualidade,
    clima: climaValido(clima) ? clima : base.clima,
    maxFps: LIMITES_FPS.includes(maxFps) ? maxFps : base.maxFps,
    fov: Math.round(clamp(campo('fov'), 60, 90, base.fov)),
    sensibilidade: Math.round(clamp(campo('sensibilidade'), 0.3, 2, base.sensibilidade) * 10) / 10,
    mudo: booleano('mudo'),
    mostrarHud: booleano('mostrarHud'),
    bobCorrida: booleano('bobCorrida'),
    leanStrafe: booleano('leanStrafe'),
    shakeColisao: booleano('shakeColisao'),
    fovDinamico: booleano('fovDinamico'),
    mira: booleano('mira'),
    trocaOmbro: booleano('trocaOmbro'),
    avatarSegueCameraParado: booleano('avatarSegueCameraParado'),
  };
}

export function normalizeSettings(raw, defaults = defaultSettings()) {
  // Defaults tambem passam pela regua: default invalido (ex.:
  // qualidade inventada vinda do manifesto) nao vaza p/ a saida.
  const base = normalizarComBase(defaults, defaultSettings());
  return normalizarComBase(raw, base);
}

export function loadSettings(storage, defaults = defaultSettings()) {
  try {
    const texto = storage?.getItem?.(SETTINGS_KEY);
    return normalizeSettings(parseJsonStorage(texto), defaults);
  } catch {
    return normalizeSettings(null, defaults);
  }
}

// Regua unica "da p/ gravar" (pausa + menu inicial): setItem
// presente mas nao-funcao ('false'/1/objeto) e truthy e o
// Boolean(storage?.setItem) inicial nascia prometendo "ficam
// salvas neste navegador" num storage que nunca grava — a
// promessa so caia na primeira mudanca, quando o save falhava.
// Acesso que lanca (getter de setItem, storage hostil/quebrado)
// tambem nao grava: sem a guarda, a propria leitura da regua
// derrubava a criacao da pausa/menu inicial em vez de declarar
// persisted=false e seguir so em memoria.
export const storagePodeGravar = (storage) => {
  try { return typeof storage?.setItem === 'function'; }
  catch { return false; }
};

export function saveSettings(storage, settings) {
  if (!storagePodeGravar(storage)) return false; // somente-leitura (autostart) ou sem storage
  // Persiste so a forma normalizada: quem grava nao cria estado
  // fora do schema que a leitura depois teria de perdoar. Escrita
  // conferida por releitura (SSOT dialogoFoco): setItem que
  // engole sem lancar nao declara salvo o que nao esta no disco.
  return gravarStorageConferido(storage, SETTINGS_KEY,
    JSON.stringify(normalizeSettings(settings)));
}

// Settings -> parâmetros do cameraModos (lane 1). Agrupamentos
// declarados: bob cobre o dip de pouso, lean cobre o dip de
// entrar/sair do veículo e FOV dinâmico cobre kick + freio.
export function parametrosCameraDeSettings(settings) {
  const s = normalizeSettings(settings);
  return {
    bobCorrida: s.bobCorrida, dipPouso: s.bobCorrida,
    leanStrafe: s.leanStrafe, dipVeiculo: s.leanStrafe,
    shakeColisao: s.shakeColisao,
    fovKick: s.fovDinamico, fovFreio: s.fovDinamico,
    miraAtiva: s.mira, trocaOmbroAtiva: s.trocaOmbro,
    avatarSegueCameraParado: s.avatarSegueCameraParado,
  };
}

// Comparacao da opcao selecionada sem String() cru: valor/atual
// ilegivel (Object.create(null), toString que lanca) lancava no
// render da pausa; so primitivo ecoavel compara, resto nao casa.
const opcaoSelecionada = (valor, atual) => {
  const ecoavel = (v) => typeof v === 'string' || typeof v === 'number'
    || typeof v === 'boolean' || typeof v === 'bigint';
  return ecoavel(valor) && ecoavel(atual) && String(valor) === String(atual);
};

const opcao = (valor, atual, rotulo) =>
  `<option value="${escapar(valor)}"${opcaoSelecionada(valor, atual) ? ' selected' : ''}>${escapar(rotulo)}</option>`;

// Rodape honesto sobre persistencia (mesma regua da nota do menu
// inicial): somente-leitura (autostart) ou storage quebrado nao
// salva nada, e o rodape prometia "ficam salvas neste navegador"
// com persisted=false no snapshot. Fonte unica p/ htmlPausa e p/
// o input de range, que nao re-renderiza (destruiria o arrastar).
const textoRodapePausa = (persistidas) => persistidas
  ? 'Esc ou P abre/fecha · as configurações valem na hora e ficam salvas neste navegador.'
  : 'Esc ou P abre/fecha · as configurações valem na hora nesta sessão, mas não ficam salvas neste navegador.';

// HTML do menu a partir das configurações vigentes. audioLigado=false
// declara o mudo sem efeito nesta sessão em vez de fingir som.
// climaTravado: clima fixado pela URL nesta sessão (?clima=dia) — o
// seletor desabilita com motivo visível em vez de mudar/salvar em
// silêncio sem efeito (#5). vidaLigada=false (?vida=0): declara que
// não há clima visual nesta sessão (só o áudio da chuva responde).
export function htmlPausa(settings, opcoesBrutas = {}) {
  const opcoes = objetoOpcoes(opcoesBrutas);
  const audioBruto = campoOpcoes(opcoes, 'audioLigado', false);
  const travaBruta = campoOpcoes(opcoes, 'climaTravado', null);
  const vidaBruta = campoOpcoes(opcoes, 'vidaLigada', true);
  const persistidasBrutas = campoOpcoes(opcoes, 'persistidas', true);
  const s = normalizeSettings(settings);
  // Trava fora do vocabulario nao desabilita nem some com o selected.
  const climaTravado = climaValido(travaBruta) ? travaBruta : null;
  // Flags so booleanas de verdade (mesma regua dos modos da ajuda):
  // truthy coagido ('false', 1, objeto) prometia no rodape que as
  // configuracoes "ficam salvas" sem persistencia, e escondia os
  // avisos de audio/vida desligados nesta sessao. Ausente segue o
  // padrao declarado do parametro; presente malformado nao liga.
  const audioLigado = audioBruto === true;
  const vidaLigada = vidaBruta === true;
  const persistidas = persistidasBrutas === true;
  return `<div class="pause-card" role="dialog" aria-modal="true" aria-labelledby="pause-titulo">
    <h2 id="pause-titulo">Pausado</h2>
    <p class="pause-sub">Bay of All Saints · Rua Chile — o jogo está parado enquanto este menu estiver aberto.</p>
    <div class="pause-acoes">
      <button type="button" class="pause-primario" data-pause-action="continuar">Continuar · Esc</button>
      <button type="button" data-pause-action="reiniciar">Reiniciar · R</button>
      <button type="button" data-pause-action="ajuda">Ajuda · H</button>
    </div>
    <h3>Configurações</h3>
    <label class="pause-linha"><span>Qualidade de renderização</span>
      <select data-setting="qualidade" aria-label="Qualidade de renderização">
        ${opcao('automatica', s.qualidade, 'Automática (ajusta pelo FPS)')}${opcao('baixa', s.qualidade, 'Baixa (mais FPS)')}${opcao('media', s.qualidade, 'Média')}${opcao('alta', s.qualidade, 'Alta (padrão do manifesto)')}
      </select></label>
    <label class="pause-linha"><span>Limite de FPS</span>
      <select data-setting="maxFps" aria-label="Limite de FPS">
        ${opcao(30, s.maxFps, '30')}${opcao(60, s.maxFps, '60')}${opcao(0, s.maxFps, 'Sem limite')}
      </select></label>
    <label class="pause-linha"><span>Campo de visão (FOV) <output data-setting-output="fov">${s.fov}°</output></span>
      <input type="range" min="60" max="90" step="1" value="${s.fov}" data-setting="fov" aria-label="Campo de visão" aria-valuetext="${s.fov} graus"></label>
    <label class="pause-linha"><span>Sensibilidade do mouse <output data-setting-output="sensibilidade">${formatarSensibilidade(s.sensibilidade)}</output></span>
      <input type="range" min="0.3" max="2" step="0.1" value="${s.sensibilidade}" data-setting="sensibilidade" aria-label="Sensibilidade do mouse" aria-valuetext="${formatarSensibilidade(s.sensibilidade)}"></label>
    <label class="pause-linha"><span>Som ambiente da água</span>
      <span><input type="checkbox" data-setting="mudo"${s.mudo ? ' checked' : ''} aria-label="Silenciar som ambiente"> Silenciar${audioLigado ? '' : ' <em>(áudio desligado nesta sessão — ?audio=1)</em>'}</span></label>
    <label class="pause-linha"><span>HUD de estado do runtime</span>
      <span><input type="checkbox" data-setting="mostrarHud"${s.mostrarHud ? ' checked' : ''} aria-label="Mostrar HUD de estado"> Mostrar</span></label>
    <label class="pause-linha"><span>Clima (visual)</span>
      <span><select data-setting="clima" aria-label="Clima visual"${climaTravado ? ' disabled' : ''}>
        ${CLIMAS.map((c) => opcao(c, climaTravado ?? s.clima, ROTULOS_CLIMA[c])).join('')}
      </select>${climaTravado ? ` <em>(clima fixado pela URL nesta sessão — ?clima=${escapar(climaTravado)})</em>` : ''}${vidaLigada ? '' : ' <em>(sem vida visual nesta sessão — ?vida=0; só o áudio responde)</em>'}</span></label>
    <h3>Movimento da câmera</h3>
    <label class="pause-linha"><span>Bob ao correr e pousar (1ª pessoa)</span>
      <span><input type="checkbox" data-setting="bobCorrida"${s.bobCorrida ? ' checked' : ''} aria-label="Bob ao correr e pousar"> Ligado</span></label>
    <label class="pause-linha"><span>Inclinação lateral e entrar/sair do carro</span>
      <span><input type="checkbox" data-setting="leanStrafe"${s.leanStrafe ? ' checked' : ''} aria-label="Inclinação lateral da câmera"> Ligado</span></label>
    <label class="pause-linha"><span>Shake ao bater o carro</span>
      <span><input type="checkbox" data-setting="shakeColisao"${s.shakeColisao ? ' checked' : ''} aria-label="Shake ao bater o carro"> Ligado</span></label>
    <label class="pause-linha"><span>Mira (segurar botão direito, 3ª pessoa)</span>
      <span><input type="checkbox" data-setting="mira"${s.mira ? ' checked' : ''} aria-label="Mira com botão direito"> Ligado</span></label>
    <label class="pause-linha"><span>Troca de ombro (tecla V, 3ª pessoa)</span>
      <span><input type="checkbox" data-setting="trocaOmbro"${s.trocaOmbro ? ' checked' : ''} aria-label="Troca de ombro com tecla V"> Ligado</span></label>
    <label class="pause-linha"><span>Avatar segue a câmera parado (3ª pessoa)</span>
      <span><input type="checkbox" data-setting="avatarSegueCameraParado"${s.avatarSegueCameraParado ? ' checked' : ''} aria-label="Avatar segue a câmera parado"> Ligado</span></label>
    <label class="pause-linha"><span>FOV dinâmico (velocidade e freio)</span>
      <span><input type="checkbox" data-setting="fovDinamico"${s.fovDinamico ? ' checked' : ''} aria-label="FOV dinâmico"> Ligado</span></label>
    <div class="pause-acoes">
      <button type="button" data-pause-action="padroes">Restaurar padrões</button>
    </div>
    <p class="pause-rodape" data-pause-rodape>${textoRodapePausa(persistidas)}</p>
  </div>`;
}

// Liga o menu a um elemento (#pause-menu). Esc/P alterna (se
// isBlocked() não vetar — ex.: ajuda aberta), clique no fundo ou em
// Continuar fecha. onToggle(open) avisa o main (pausar/soltar mouse);
// onSettings(settings) aplica; onRestart/onHelp executam as ações.
export function createPauseMenu(el, opcoesBrutas = {}) {
  el = elementoUtilizavel(el);
  if (!el) throw new Error('createPauseMenu: elemento #pause-menu ausente');
  // Fronteira de opcoes (mesma regua do boot/menu inicial):
  // null/primitivo nao derruba a criacao, e callback so vale funcao
  // de verdade — isBlocked/onToggle/onSettings 'false' (truthy)
  // lancavam TypeError ao abrir/criar, com o estado ja mudado.
  // Callback real que lanca segue lancando (contrato abaixo).
  const opcoes = objetoOpcoes(opcoesBrutas);
  const button = elementoUtilizavel(campoOpcoes(opcoes, 'button', null));
  const defaults = campoOpcoes(opcoes, 'defaults', defaultSettings());
  const storage = campoOpcoes(opcoes, 'storage', null);
  const audioLigado = campoOpcoes(opcoes, 'audioLigado', false);
  const climaTravadoExplicito = campoOpcoes(opcoes, 'climaTravado', undefined);
  const vidaLigadaExplicita = campoOpcoes(opcoes, 'vidaLigada', undefined);
  const search = campoOpcoes(opcoes, 'search', undefined);
  const funcaoOuNull = (chave) => {
    const valor = campoOpcoes(opcoes, chave, null);
    return typeof valor === 'function' ? valor : null;
  };
  const isBlocked = funcaoOuNull('isBlocked');
  const onToggle = funcaoOuNull('onToggle');
  const onSettings = funcaoOuNull('onSettings');
  const onRestart = funcaoOuNull('onRestart');
  const onHelp = funcaoOuNull('onHelp');
  // Sem trava explicita, vale a da URL da sessao (travaClimaVidaDaUrl);
  // explicita invalida nao trava. Quem cria sem passar nada (main)
  // nao reabre o seletor numa sessao ?clima=/?vida=0.
  const travaUrl = travaClimaVidaDaUrl(search ?? globalThis.location?.search ?? '');
  const climaTravado = climaTravadoExplicito === undefined
    ? travaUrl.climaTravado
    : (climaValido(climaTravadoExplicito) ? climaTravadoExplicito : null);
  const vidaLigada = vidaLigadaExplicita === undefined
    ? travaUrl.vidaLigada : vidaLigadaExplicita === true;
  const padroes = normalizeSettings(defaults, defaults);
  let settings = loadSettings(storage, padroes);
  let open = false;
  let focoAnterior = null;
  let persisted = storagePodeGravar(storage);
  let disposed = false;
  // Campo ausente no disco e default de quem le (manifesto/menu),
  // nao preferencia: gravar o schema inteiro a cada applySettings
  // congelava os defaults vigentes (maxFps do manifesto,
  // sensibilidade, mudo...) ja no aviso imediato do ligarOpcoes do
  // menu inicial, sem o jogador mexer em nada — manifesto novo
  // depois era ignorado p/ sempre. Persiste so campo alterado +
  // campo que ja estava salvo; aviso sem mudanca nao escreve.
  // Reset explicito segue gravando os padroes inteiros.
  let chavesPersistidas = (() => {
    try {
      const bruto = parseJsonStorage(storage?.getItem?.(SETTINGS_KEY));
      if (!bruto || typeof bruto !== 'object' || Array.isArray(bruto)) return new Set();
      return new Set(Object.keys(settings).filter((chave) => Object.hasOwn(bruto, chave)));
    } catch { return new Set(); }
  })();
  function persistirSettings(alteradas, tudo = false) {
    if (!tudo && !alteradas.length) return persisted;
    const conjunto = tudo ? new Set(Object.keys(settings))
      : new Set([...chavesPersistidas, ...alteradas]);
    // Outra aba/sessao gravando depois da criacao desta pausa nao
    // pode ser apagada/revertida pela mexida daqui: o conjunto e os
    // valores vigentes sao foto da criacao, entao campo que a
    // outra aba salvou sumia do disco (sonda: mudo=true la, fov
    // aqui -> disco so com fov) e campo ja salvo nas duas voltava
    // ao valor velho desta aba. Campo presente no disco, valido
    // exato no schema e nao alterado nesta mexida e preservado do
    // disco e adotado no vigente (snapshot/render/onSettings
    // concordam com o disco); alterado aqui vence, como o clique
    // mais recente. Reset explicito (tudo) segue sobrescrevendo.
    // Presente invalido nao acompanha nem congela default: a
    // escrita grava a forma limpa, como ja valia p/ o lixo.
    let atual = null;
    try {
      const bruto = parseJsonStorage(storage?.getItem?.(SETTINGS_KEY));
      if (bruto && typeof bruto === 'object' && !Array.isArray(bruto)) atual = bruto;
    } catch { /* ilegivel: sem fusao, segue p/ a tentativa abaixo */ }
    const gravadas = {};
    if (!tudo && atual) {
      const doDisco = normalizeSettings(atual, settings);
      for (const chave of Object.keys(settings)) {
        if (!Object.hasOwn(atual, chave)
          || !Object.is(doDisco[chave], atual[chave])) continue;
        conjunto.add(chave);
        if (alteradas.includes(chave)) continue;
        gravadas[chave] = atual[chave];
        if (!Object.is(settings[chave], atual[chave])) {
          settings = { ...settings, [chave]: atual[chave] };
        }
      }
    }
    const chaves = Object.keys(settings).filter((chave) => conjunto.has(chave));
    for (const chave of chaves) {
      if (!Object.hasOwn(gravadas, chave)) gravadas[chave] = settings[chave];
    }
    chavesPersistidas = new Set(chaves);
    if (!storagePodeGravar(storage)) return false;
    // Ja salvo nao reescreve (mesma regua do menu inicial/camera):
    // voltar ao valor que ja esta no disco apos uma escrita que
    // falhou por quota reescrevia o identico, falhava de novo e o
    // rodape declarava nao salvo com o valor no disco. Leitura
    // ilegivel nao prova nada: segue p/ a tentativa de escrita.
    if (atual && chaves.every((chave) => Object.hasOwn(atual, chave)
      && Object.is(atual[chave], gravadas[chave]))) return true;
    return gravarStorageConferido(storage, SETTINGS_KEY,
      JSON.stringify(gravadas));
  }

  function render() {
    // Reescrever o innerHTML a cada mudanca destruia o controle
    // focado (teclado voltava p/ o body apos mexer num checkbox/
    // select). Captura o foco dentro do menu e devolve ao controle
    // equivalente depois do render.
    const ativo = elementoAtivo(el);
    // contains ilegivel/que lanca vale fora declarado, sem
    // derrubar o render; ausente segue a regra anterior.
    const contem = campoEvento(el, 'contains');
    let dentro = false;
    if (ativo && typeof contem !== 'function') dentro = true;
    else if (ativo) { try { dentro = Boolean(contem.call(el, ativo)); } catch { dentro = false; } }
    const settingAtivo = dentro ? lerDataset(ativo, 'setting') : null;
    const focoSetting = /^[a-zA-Z]+$/.test(settingAtivo ?? '')
      ? settingAtivo : null;
    const actionAtivo = dentro ? lerDataset(ativo, 'pauseAction') : null;
    const focoAction = /^[a-z]+$/.test(actionAtivo ?? '')
      ? actionAtivo : null;
    escreverCampo(el, 'innerHTML', htmlPausa(settings, { audioLigado, climaTravado, vidaLigada, persistidas: persisted }));
    escreverCampo(el, 'hidden', !open);
    marcarDataset(el, 'open', open ? 'true' : 'false');
    definirAtributo(button, 'aria-expanded', open ? 'true' : 'false');
    if (open && (focoSetting || focoAction)) {
      const alvo = consultarElemento(el, focoSetting
        ? `[data-setting="${focoSetting}"]` : `[data-pause-action="${focoAction}"]`);
      // Sem preventScroll: o render recria o cartao rolavel
      // (.pause-card overflow:auto, scrollTop volta a 0) e devolver
      // o foco a um controle do fim (ex.: FOV dinamico) sem rolar
      // deixava o foco fora da vista — mesma regra do dialogoFoco.js.
      focarElemento(alvo);
    }
  }
  // Fronteira de entrada da pausa (setSettings/handlers): o spread
  // cru {...settings, ...next} lia cada campo sem protecao — getter
  // hostil numa chave derrubava a mudanca inteira e apagava o campo
  // sao ao lado, e getter mutante era relido na normalizacao. So as
  // chaves do schema entram, cada uma lida uma vez e protegida;
  // ilegivel vale o vigente, explicito (null/undefined) segue p/ a
  // normalizacao reprovar p/ o padrao, como antes. Nao-objeto vale
  // sem mudanca, como o spread de primitivo ja valia.
  function mesclarSettings(next) {
    const mesclado = { ...settings };
    const presentes = [];
    // Nao-objeto plano (array/primitivo/proxy revogado) vale sem
    // mudanca: o Array.isArray cru lancava no revogado.
    const entrada = objetoOpcoes(next);
    if (entrada !== next) return { mesclado, presentes };
    for (const chave of Object.keys(settings)) {
      let presente;
      try { presente = chave in entrada; } catch { continue; }
      if (!presente) continue;
      try { mesclado[chave] = entrada[chave]; presentes.push(chave); }
      catch { /* ilegivel: vigente */ }
    }
    return { mesclado, presentes };
  }
  function applySettings(next, { restaurarPadroes = false, presentes = null } = {}) {
    if (disposed) return { ...settings };
    // Clima travado pela URL não é preferência: tentar trocar (mesmo
    // via setSettings programático) não salva valor divergente (#5).
    // Restaurar padrões é a exceção declarada: é o clique explícito
    // p/ apagar a preferência salva — sem ela, numa sessão travada
    // (?clima=dia do canônico) o reset mantinha o clima antigo no
    // disco e ele voltava na próxima sessão sem trava, contra o
    // botão. A sessão segue no clima da URL (main vence com
    // climaUrl; o seletor continua desabilitado no travado).
    if (climaTravado && !restaurarPadroes && next && 'clima' in next) {
      next = { ...next, clima: settings.clima };
    }
    const anterior = settings;
    settings = normalizeSettings(next, padroes);
    const alteradas = restaurarPadroes ? []
      : (presentes ?? Object.keys(settings))
        .filter((chave) => settings[chave] !== anterior[chave]);
    persisted = persistirSettings(alteradas, restaurarPadroes);
    // Render antes de avisar: onSettings que lanca (subsistema do
    // main ainda nao pronto) deixava o DOM com o valor velho e o
    // snapshot/persistido com o novo — menu mentindo o vigente.
    render();
    if (onSettings) onSettings({ ...settings });
    return { ...settings };
  }
  function setOpen(next) {
    if (disposed) return open;
    const value = Boolean(next);
    if (value && isBlocked?.()) return open;
    if (value === open) { render(); return open; }
    open = value;
    render();
    // Dialogo modal: abrir leva o foco p/ Continuar, fechar devolve
    // a quem abriu (dialogoFoco.js, regra unica pausa/ajuda).
    if (open) focoAnterior = abrirDialogoFoco(el, '[data-pause-action="continuar"]');
    else { fecharDialogoFoco(focoAnterior, button); focoAnterior = null; }
    if (onToggle) onToggle(open);
    return open;
  }
  const api = {
    open: () => setOpen(true),
    close: () => setOpen(false),
    toggle: () => setOpen(!open),
    isOpen: () => open,
    settings: () => ({ ...settings }),
    setSettings: (next) => {
      const { mesclado, presentes } = mesclarSettings(next);
      return applySettings(mesclado, { presentes });
    },
    resetSettings: () => applySettings({ ...padroes }, { restaurarPadroes: true }),
    snapshot: () => ({ open, settings: { ...settings }, persisted, climaTravado, vidaLigada, disposed }),
    // HMR/recriacao: sem dispose, o keydown global da instancia velha
    // seguia alternando um menu invisivel e pausando o jogo. Idempotente.
    dispose() {
      if (disposed) return api.snapshot();
      disposed = true;
      desligarOuvinte(el, 'click', aoClicar);
      desligarCliqueFundo();
      desligarOuvinte(el, 'change', aoMudar);
      desligarOuvinte(el, 'input', aoInput);
      desligarOuvinte(button, 'click', aoBotao);
      if (aoTecla) desligarOuvinte(globalThis, 'keydown', aoTecla);
      return api.snapshot();
    },
  };

  // Render + aplicar o storage ANTES de ligar listeners: se o
  // onSettings inicial lancar (subsistema do main nao pronto), a
  // criacao falha sem deixar menu zumbi — com os listeners ja
  // ligados, Esc/P/botao abriam uma pausa cuja instancia nunca
  // nasceu (sem api p/ dispose) sobre a tela de erro do boot.
  render();
  if (onSettings) onSettings({ ...settings });

  // Dispose terminal tambem p/ handler ja enfileirado/capturado:
  // removeEventListener nao cancela evento em voo, e reiniciar/ajuda
  // chamavam o main (e o input salvava settings) apos o descarte.
  // Alvo/campo do evento fotografado uma vez e protegido (mesma
  // fronteira do setSettings): getter hostil em target/type/value/
  // checked derrubava o handler em vez de valer sem acao/mudanca, e
  // checked coagido ('false' truthy) ligava o mudo sem marcar.
  // Regua unica campoEvento/CAMPO_ILEGIVEL do dialogoFoco.js
  // (SSOT pausa/ajuda/menu inicial), sem copia local.
  const alvoEvento = (event) => {
    const alvo = campoEvento(event, 'target');
    return alvo === CAMPO_ILEGIVEL ? null : alvo ?? null;
  };
  const campoAlvo = campoEvento;
  const ILEGIVEL = CAMPO_ILEGIVEL;
  const aoClicar = (event) => {
    if (disposed) return;
    const alvo = alvoEvento(event);
    const action = lerDataset(alvo, 'pauseAction');
    if (action === 'continuar') api.close();
    else if (action === 'reiniciar') { api.close(); if (onRestart) onRestart(); }
    else if (action === 'ajuda') { api.close(); if (onHelp) onHelp(); }
    else if (action === 'padroes') api.resetSettings();
  };
  ligarOuvinte(el, 'click', aoClicar);
  // Fundo so fecha com o gesto inteiro nele (dialogoFoco.js):
  // arrastar selecao/scrollbar/slider do cartao e soltar fora
  // nao fecha a pausa no meio do ajuste.
  const desligarCliqueFundo = ligarFecharCliqueFundo(el, () => {
    if (!disposed) api.close();
  });
  const aoMudar = (event) => {
    if (disposed) return;
    const alvo = alvoEvento(event);
    const chave = lerDataset(alvo, 'setting');
    if (!chave) return;
    const tipo = campoAlvo(alvo, 'type');
    if (tipo === ILEGIVEL) return; // ilegivel: sem mudanca declarada
    const bruto = tipo === 'checkbox'
      ? campoAlvo(alvo, 'checked') : campoAlvo(alvo, 'value');
    if (bruto === ILEGIVEL) return;
    api.setSettings({ [chave]: tipo === 'checkbox' ? bruto === true : bruto });
  };
  ligarOuvinte(el, 'change', aoMudar);
  // Range responde arrastando (input), sem esperar soltar (change).
  const aoInput = (event) => {
    if (disposed) return;
    const alvo = alvoEvento(event);
    const chave = lerDataset(alvo, 'setting');
    if (chave !== 'fov' && chave !== 'sensibilidade') return;
    const valor = campoAlvo(alvo, 'value');
    if (valor === ILEGIVEL) return;
    const anterior = settings[chave];
    settings = normalizeSettings({ ...settings, [chave]: valor }, padroes);
    persisted = persistirSettings(settings[chave] !== anterior ? [chave] : []);
    // Idem applySettings: rotulo vigente antes do aviso que pode lancar.
    const output = consultarElemento(el, `[data-setting-output="${chave}"]`);
    const textoValor = chave === 'fov' ? `${settings.fov}°` : formatarSensibilidade(settings.sensibilidade);
    escreverCampo(output, 'textContent', textoValor);
    // Leitor de tela anuncia o value cru do range (0.3 com ponto,
    // 68 sem unidade); aria-valuetext segue o rotulo visivel pt-BR.
    definirAtributo(alvo, 'aria-valuetext',
      chave === 'fov' ? `${settings.fov} graus` : textoValor);
    // Sem re-render no arrastar, o rodape acompanha a persistencia
    // real do save que acabou de tentar (storage cheio/privado
    // vira "nao ficam salvas" ja no primeiro input, nao no proximo
    // render).
    const rodape = consultarElemento(el, '[data-pause-rodape]');
    escreverCampo(rodape, 'textContent', textoRodapePausa(persisted));
    if (onSettings) onSettings({ ...settings });
  };
  ligarOuvinte(el, 'input', aoInput);
  const aoBotao = () => { if (!disposed) api.toggle(); };
  ligarOuvinte(button, 'click', aoBotao);
  let aoTecla = null;
  if (typeof addEventListener === 'function') {
    aoTecla = (event) => {
      if (disposed) return;
      // Campos do evento fotografados uma vez e protegidos, flag so
      // booleana de verdade: getter hostil em repeat/code/target
      // derrubava o handler global, e repeat/modificador coagido
      // ('false' truthy) engolia o Esc que fecha a pausa.
      if (campoAlvo(event, 'repeat') === true || campoAlvo(event, 'ctrlKey') === true
        || campoAlvo(event, 'metaKey') === true || campoAlvo(event, 'altKey') === true) return;
      // Atalho pela letra ou pela posicao (atalhosTecla, SSOT
      // das telas): so-code ignorava teclado virtual/layout onde
      // o P mora noutra posicao.
      const atalho = atalhosTecla(event);
      // P digitado num controle do menu e do controle, nao alterna a
      // pausa (Esc segue fechando: e o contrato declarado do menu).
      const alvo = alvoEvento(event);
      if (atalho.p && (campoAlvo(alvo, 'isContentEditable') === true
        || ['INPUT', 'SELECT', 'TEXTAREA'].includes(campoAlvo(alvo, 'tagName')))) return;
      // Com a ajuda aberta por cima (H com a pausa aberta empilha os
      // dois modais), quem prende o Tab e fecha no Esc e a ajuda: a
      // pausa embaixo nao pode roubar o foco p/ os controles dela
      // atras do overlay nem alternar no mesmo toque.
      if (isBlocked?.()) return;
      if (open && prenderTabDialogo(el, event)) return;
      if (atalho.escape || atalho.p) api.toggle();
    };
    addEventListener('keydown', aoTecla);
  }
  return api;
}
