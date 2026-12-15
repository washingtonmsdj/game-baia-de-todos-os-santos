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
export const QUALIDADES = ['automatica', 'baixa', 'media', 'alta'];
export const CLIMAS = ['dia', 'crepusculo', 'nevoa', 'chuva']; // visual opt-in (lane 3), sem fingir hora/clima real
export const LIMITES_FPS = [30, 60, 0]; // 0 = sem limite

export function defaultSettings({ maxFps = 30 } = {}) {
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
  };
}

const clamp = (valor, min, max, padrao) => {
  const numero = Number(valor);
  return Number.isFinite(numero) ? Math.min(max, Math.max(min, numero)) : padrao;
};

// Normaliza qualquer entrada (localStorage velho/adulterado, parcial)
// para um objeto completo dentro das faixas declaradas.
export function normalizeSettings(raw, defaults = defaultSettings()) {
  const base = { ...defaultSettings(), ...defaults };
  const entrada = raw && typeof raw === 'object' ? raw : {};
  return {
    qualidade: QUALIDADES.includes(entrada.qualidade) ? entrada.qualidade : base.qualidade,
    clima: CLIMAS.includes(entrada.clima) ? entrada.clima : base.clima,
    maxFps: LIMITES_FPS.includes(Number(entrada.maxFps)) ? Number(entrada.maxFps) : base.maxFps,
    fov: Math.round(clamp(entrada.fov, 60, 90, base.fov)),
    sensibilidade: Math.round(clamp(entrada.sensibilidade, 0.3, 2, base.sensibilidade) * 10) / 10,
    mudo: typeof entrada.mudo === 'boolean' ? entrada.mudo : base.mudo,
    mostrarHud: typeof entrada.mostrarHud === 'boolean' ? entrada.mostrarHud : base.mostrarHud,
    bobCorrida: typeof entrada.bobCorrida === 'boolean' ? entrada.bobCorrida : base.bobCorrida,
    leanStrafe: typeof entrada.leanStrafe === 'boolean' ? entrada.leanStrafe : base.leanStrafe,
    shakeColisao: typeof entrada.shakeColisao === 'boolean' ? entrada.shakeColisao : base.shakeColisao,
    fovDinamico: typeof entrada.fovDinamico === 'boolean' ? entrada.fovDinamico : base.fovDinamico,
  };
}

export function loadSettings(storage, defaults = defaultSettings()) {
  try {
    const texto = storage?.getItem?.(SETTINGS_KEY);
    return normalizeSettings(texto ? JSON.parse(texto) : null, defaults);
  } catch {
    return normalizeSettings(null, defaults);
  }
}

export function saveSettings(storage, settings) {
  try {
    storage?.setItem?.(SETTINGS_KEY, JSON.stringify(settings));
    return true;
  } catch {
    return false; // sem storage (privado/cheio): sessão segue, declarado no snapshot
  }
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
  };
}

const escapar = (valor) => String(valor ?? '')
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#39;');

const opcao = (valor, atual, rotulo) =>
  `<option value="${escapar(valor)}"${String(valor) === String(atual) ? ' selected' : ''}>${escapar(rotulo)}</option>`;

// HTML do menu a partir das configurações vigentes. audioLigado=false
// declara o mudo sem efeito nesta sessão em vez de fingir som.
export function htmlPausa(settings, { audioLigado = false } = {}) {
  const s = normalizeSettings(settings);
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
      <input type="range" min="60" max="90" step="1" value="${s.fov}" data-setting="fov" aria-label="Campo de visão"></label>
    <label class="pause-linha"><span>Sensibilidade do mouse <output data-setting-output="sensibilidade">${s.sensibilidade.toFixed(1)}×</output></span>
      <input type="range" min="0.3" max="2" step="0.1" value="${s.sensibilidade}" data-setting="sensibilidade" aria-label="Sensibilidade do mouse"></label>
    <label class="pause-linha"><span>Som ambiente da água</span>
      <span><input type="checkbox" data-setting="mudo"${s.mudo ? ' checked' : ''} aria-label="Silenciar som ambiente"> Silenciar${audioLigado ? '' : ' <em>(áudio desligado nesta sessão — ?water=1&amp;audio=1)</em>'}</span></label>
    <label class="pause-linha"><span>HUD de estado do runtime</span>
      <span><input type="checkbox" data-setting="mostrarHud"${s.mostrarHud ? ' checked' : ''} aria-label="Mostrar HUD de estado"> Mostrar</span></label>
    <label class="pause-linha"><span>Clima (visual)</span>
      <select data-setting="clima" aria-label="Clima visual">
        ${opcao('dia', s.clima, 'Dia')}${opcao('crepusculo', s.clima, 'Crepúsculo')}${opcao('nevoa', s.clima, 'Névoa da manhã')}${opcao('chuva', s.clima, 'Chuva leve')}
      </select></label>
    <h3>Movimento da câmera</h3>
    <label class="pause-linha"><span>Bob ao correr e pousar (1ª pessoa)</span>
      <span><input type="checkbox" data-setting="bobCorrida"${s.bobCorrida ? ' checked' : ''} aria-label="Bob ao correr e pousar"> Ligado</span></label>
    <label class="pause-linha"><span>Inclinação lateral e entrar/sair do carro</span>
      <span><input type="checkbox" data-setting="leanStrafe"${s.leanStrafe ? ' checked' : ''} aria-label="Inclinação lateral da câmera"> Ligado</span></label>
    <label class="pause-linha"><span>Shake ao bater o carro</span>
      <span><input type="checkbox" data-setting="shakeColisao"${s.shakeColisao ? ' checked' : ''} aria-label="Shake ao bater o carro"> Ligado</span></label>
    <label class="pause-linha"><span>FOV dinâmico (velocidade e freio)</span>
      <span><input type="checkbox" data-setting="fovDinamico"${s.fovDinamico ? ' checked' : ''} aria-label="FOV dinâmico"> Ligado</span></label>
    <div class="pause-acoes">
      <button type="button" data-pause-action="padroes">Restaurar padrões</button>
    </div>
    <p class="pause-rodape">Esc ou P abre/fecha · as configurações valem na hora e ficam salvas neste navegador.</p>
  </div>`;
}

// Liga o menu a um elemento (#pause-menu). Esc/P alterna (se
// isBlocked() não vetar — ex.: ajuda aberta), clique no fundo ou em
// Continuar fecha. onToggle(open) avisa o main (pausar/soltar mouse);
// onSettings(settings) aplica; onRestart/onHelp executam as ações.
export function createPauseMenu(el, {
  button = null,
  defaults = defaultSettings(),
  storage = null,
  audioLigado = false,
  isBlocked = null,
  onToggle = null,
  onSettings = null,
  onRestart = null,
  onHelp = null,
} = {}) {
  if (!el) throw new Error('createPauseMenu: elemento #pause-menu ausente');
  const padroes = normalizeSettings(defaults, defaults);
  let settings = loadSettings(storage, padroes);
  let open = false;
  let persisted = true;

  function render() {
    el.innerHTML = htmlPausa(settings, { audioLigado });
    el.hidden = !open;
    if (el.dataset) el.dataset.open = open ? 'true' : 'false';
    if (button?.setAttribute) button.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
  function applySettings(next, { persist = true } = {}) {
    settings = normalizeSettings(next, padroes);
    if (persist) persisted = saveSettings(storage, settings);
    if (onSettings) onSettings({ ...settings });
    render();
    return { ...settings };
  }
  function setOpen(next) {
    const value = Boolean(next);
    if (value && isBlocked?.()) return open;
    if (value === open) { render(); return open; }
    open = value;
    render();
    if (onToggle) onToggle(open);
    return open;
  }
  const api = {
    open: () => setOpen(true),
    close: () => setOpen(false),
    toggle: () => setOpen(!open),
    isOpen: () => open,
    settings: () => ({ ...settings }),
    setSettings: (next) => applySettings({ ...settings, ...next }),
    resetSettings: () => applySettings({ ...padroes }),
    snapshot: () => ({ open, settings: { ...settings }, persisted }),
  };

  el.addEventListener?.('click', (event) => {
    if (event?.target === el) { api.close(); return; }
    const action = event?.target?.dataset?.pauseAction;
    if (action === 'continuar') api.close();
    else if (action === 'reiniciar') { api.close(); if (onRestart) onRestart(); }
    else if (action === 'ajuda') { api.close(); if (onHelp) onHelp(); }
    else if (action === 'padroes') api.resetSettings();
  });
  el.addEventListener?.('change', (event) => {
    const chave = event?.target?.dataset?.setting;
    if (!chave) return;
    const valor = event.target.type === 'checkbox' ? Boolean(event.target.checked) : event.target.value;
    api.setSettings({ [chave]: valor });
  });
  // Range responde arrastando (input), sem esperar soltar (change).
  el.addEventListener?.('input', (event) => {
    const chave = event?.target?.dataset?.setting;
    if (chave !== 'fov' && chave !== 'sensibilidade') return;
    settings = normalizeSettings({ ...settings, [chave]: event.target.value }, padroes);
    persisted = saveSettings(storage, settings);
    if (onSettings) onSettings({ ...settings });
    const output = el.querySelector?.(`[data-setting-output="${chave}"]`);
    if (output) output.textContent = chave === 'fov' ? `${settings.fov}°` : `${settings.sensibilidade.toFixed(1)}×`;
  });
  button?.addEventListener?.('click', () => api.toggle());
  if (typeof addEventListener === 'function') {
    addEventListener('keydown', (event) => {
      if (event?.repeat) return;
      // Com a ajuda aberta por cima, Esc fecha só a ajuda: o menu de
      // pausa (aberto ou não) não alterna no mesmo toque.
      if (isBlocked?.()) return;
      if (event?.code === 'Escape' || event?.code === 'KeyP') api.toggle();
    });
  }
  render();
  // Aplica o que veio do storage já no boot (FOV/sensibilidade/etc.).
  if (onSettings) onSettings({ ...settings });
  return api;
}
