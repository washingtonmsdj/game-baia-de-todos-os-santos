// Smoke da tela de inicio (lane 7). Vite + Chrome headless em portas
// proprias; ?menu=1 forca o menu mesmo com webdriver. Mede tempo ate
// o menu no DOM, screenshot do menu (1280x720 e 800x600, sem
// sobreposicao painel/viewport), espera o boot atras do menu, clica
// Jogar, confere entrada no jogo e screenshot. Depois confere
// ?autostart=1 sem menu. Resultado incremental em
// artifacts/tela-inicio/smoke.json.
// Uso: node scripts/smoke-tela-inicio.mjs [--porta 5297] [--cdp 9397] [--timeout-ms 240000]
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const opt = (nome, padrao) => { const i = args.indexOf(nome); return i >= 0 ? args[i + 1] : padrao; };
const PORTA = Number(opt('--porta', 5297));
const CDP = Number(opt('--cdp', 9397));
const TIMEOUT = Number(opt('--timeout-ms', 240000));
const LAB = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(LAB, 'artifacts', 'tela-inicio');
const SAIDA = join(DIR, 'smoke.json');
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const resultado = { quando: new Date().toISOString(), console: [], excecoes: [], ok: false, erro: null };
const filhos = [];
function gravar() { mkdirSync(DIR, { recursive: true }); writeFileSync(SAIDA, JSON.stringify(resultado, null, 2)); }
async function esperarHttp(url, ms) {
  const fim = Date.now() + ms;
  while (Date.now() < fim) { try { const r = await fetch(url); if (r.ok) return r; } catch {} await dormir(500); }
  throw new Error(`timeout esperando ${url}`);
}
function acharChrome() {
  return [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    join(process.env.LOCALAPPDATA ?? '', 'Google\\Chrome\\Application\\chrome.exe'),
  ].find((c) => existsSync(c));
}

async function main() {
  const vite = spawn(process.execPath, [join(LAB, 'node_modules', 'vite', 'bin', 'vite.js'),
    '--port', String(PORTA), '--strictPort', '--host', '127.0.0.1'], { cwd: LAB, stdio: 'ignore' });
  filhos.push(vite);
  await esperarHttp(`http://127.0.0.1:${PORTA}/`, 60000);
  const chromeExe = acharChrome();
  if (!chromeExe) throw new Error('chrome.exe nao encontrado');
  const perfil = join(process.env.TEMP ?? LAB, `bay-smoke-menu-${CDP}`);
  const chrome = spawn(chromeExe, ['--headless=new', `--remote-debugging-port=${CDP}`,
    `--user-data-dir=${perfil}`, '--no-first-run', '--window-size=1280,720', 'about:blank'], { stdio: 'ignore' });
  filhos.push(chrome);
  const lista = await (await esperarHttp(`http://127.0.0.1:${CDP}/json/list`, 30000)).json();
  const pagina = lista.find((t) => t.type === 'page');
  const ws = new WebSocket(pagina.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pendentes = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pendentes.has(m.id)) { pendentes.get(m.id)(m); pendentes.delete(m.id); return; }
    if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) {
      resultado.console.push({ tipo: m.params.type, texto: (m.params.args ?? []).map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 300) });
    }
    if (m.method === 'Runtime.exceptionThrown') {
      resultado.excecoes.push(String(m.params.exceptionDetails?.exception?.description ?? m.params.exceptionDetails?.text ?? '').slice(0, 300));
    }
  };
  const cdp = (method, params = {}) => new Promise((r) => { const i = ++id; pendentes.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const avaliar = async (expression) => {
    const r = await cdp('Runtime.evaluate', { expression, returnByValue: true });
    // Rodada 10: excecao na pagina nao vira undefined mudo (smoke r10
    // morreu em JSON.parse(undefined) sob saturacao sem dizer a causa).
    if (r.result?.exceptionDetails) {
      resultado.ultimaExcecaoAvaliar = String(
        r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text ?? '').slice(0, 300);
      return undefined;
    }
    return r.result?.result?.value;
  };
  const foto = async (nome) => {
    mkdirSync(DIR, { recursive: true });
    const r = await cdp('Page.captureScreenshot', { format: 'png' });
    const dados = r.result?.data;
    if (dados) writeFileSync(join(DIR, nome), Buffer.from(dados, 'base64'));
    return Boolean(dados);
  };
  await cdp('Runtime.enable'); await cdp('Page.enable');
  // Rodada 2: semeia recorde/camera reais no perfil do smoke para
  // provar o cartao de missao e o botao Continuar (perfil descartavel).
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `try{
    localStorage.setItem('boas-missao-corredor-recorde-v1', JSON.stringify({pontos:310,duracaoMs:245000}));
    localStorage.setItem('bay-camera-v1', JSON.stringify({modo:'top-down',alturaTopDown:44,distanciaTp:8}));
  }catch(e){}` });
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });

  const exprMenu = `JSON.stringify((()=>{const m=document.querySelector('#tela-inicio');
    const painel=document.querySelector('.menu-painel')?.getBoundingClientRect();
    const jogar=document.querySelector('[data-menu-jogar]');
    return {menuVisivel:!!m&&!m.hidden&&getComputedStyle(m).display!=='none',
      titulo:document.querySelector('.menu-titulo')?.innerText??null,
      tagline:document.querySelector('.menu-tagline')?.innerText??null,
      jogarTexto:jogar?.innerText??null,jogarDesabilitado:jogar?.disabled??null,
      missaoRecorde:document.querySelector('[data-menu-missao-recorde]')?.innerText??null,
      missaoNota:document.querySelector('[data-menu-missao-nota]')?.innerText??null,
      etapa:document.querySelector('[data-menu-etapa]')?.innerText??null,
      etapaLive:document.querySelector('[data-menu-etapa]')?.getAttribute('aria-live')??null,
      anuncio:document.querySelector('[data-menu-anuncio]')?.textContent??null,
      anuncioLive:document.querySelector('[data-menu-anuncio]')?.getAttribute('aria-live')??null,
      preMenu:window.__ALL_SAINTS_MENU_PRE__?{emMs:window.__ALL_SAINTS_MENU_PRE__.emMs,fila:window.__ALL_SAINTS_MENU_PRE__.fila}:null,
      meta:document.querySelector('[data-menu-meta]')?.innerText??null,
      menuT0:window.__ALL_SAINTS_MENU_T0__??null,
      nav:(()=>{const n=performance.getEntriesByType('navigation')[0];
        return n?{responseStart:Math.round(n.responseStart),responseEnd:Math.round(n.responseEnd),
          domInteractive:Math.round(n.domInteractive),transferSize:n.transferSize}:null;})(),
      recursosGrafo:performance.getEntriesByType('resource')
        .filter(r=>['main.js','telaInicio.js','bootScreen.js','pauseMenu.js','saveMissao.js'].some(n=>r.name.includes('/src/'+n)))
        .map(r=>({nome:r.name.split('/').pop(),inicio:Math.round(r.startTime),
          fim:Math.round(r.responseEnd),duracao:Math.round(r.duration)})),
      preloads:[...document.querySelectorAll('link[rel="modulepreload"]')]
        .map(l=>({href:l.getAttribute('href'),prioridade:l.getAttribute('fetchpriority')})),
      menu:window.__ALL_SAINTS_MENU__?.snapshot?.()??null,
      boot:window.__ALL_SAINTS_BOOT__?.snapshot?.()??null,
      painel:painel?{x:painel.x,y:painel.y,largura:painel.width,altura:painel.height,
        dentroViewport:painel.x>=0&&painel.y>=0&&painel.x+painel.width<=innerWidth+1&&painel.y+painel.height<=innerHeight+1}:null,
      viewport:{largura:innerWidth,altura:innerHeight}};})())`;

  const t0 = Date.now();
  await cdp('Page.navigate', { url: `http://127.0.0.1:${PORTA}/?ruas=1&vehicle=1&water=1&menu=1` });
  // Menu cedo: antes do boot fechar (markup inline).
  let cedo = null;
  while (Date.now() - t0 < 90000) { // r10: entrega do HTML sob saturacao pode passar de 30 s
    await dormir(500);
    const v = await avaliar(exprMenu);
    if (v) { cedo = JSON.parse(v); if (cedo.menuVisivel) break; }
  }
  resultado.menuCedo = { ...cedo, emMs: Date.now() - t0 };
  resultado.fotoMenu1280 = await foto('menu-1280x720.png');
  gravar();

  // 800x600 sem sobreposicao/corte do painel.
  await cdp('Emulation.setDeviceMetricsOverride', { width: 800, height: 600, deviceScaleFactor: 1, mobile: false });
  await dormir(800);
  for (let i = 0; i < 30 && !resultado.menu800?.menuVisivel; i++) {
    const v800 = await avaliar(exprMenu);
    if (v800) resultado.menu800 = JSON.parse(v800);
    if (!resultado.menu800?.menuVisivel) await dormir(1000);
  }
  resultado.fotoMenu800 = await foto('menu-800x600.png');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  gravar();

  // Espera o mundo pre-carregar atras do menu.
  let pronto = null;
  while (Date.now() - t0 < TIMEOUT) {
    await dormir(2000);
    const v = await avaliar(exprMenu);
    if (v) {
      pronto = JSON.parse(v);
      resultado.ultimoMenu = pronto; gravar();
      // Rodada 4: amostra o ETA honesto durante o carregamento.
      if (pronto.menu?.eta?.texto) (resultado.etaAmostras ??= []).push(pronto.menu.eta.texto);
      if ((pronto.meta ?? '').includes('estimativa')) (resultado.etaAmostras ??= []).push(pronto.meta);
      // Rodada 8: anuncios ao leitor de tela durante o boot (marcos).
      const an = pronto.menu?.acessibilidade?.anuncios;
      if (an && (resultado.anuncioAmostras ??= []).at(-1)?.total !== an.total) {
        resultado.anuncioAmostras.push({ total: an.total, ultimo: an.ultimo, marcos: an.marcos, progresso: pronto.menu?.progresso });
      }
      if (pronto.menu?.estado === 'menu-pronto') break;
      if (pronto.menu?.estado === 'erro') throw new Error(`boot erro atras do menu: ${JSON.stringify(pronto.boot?.erro)}`);
    }
  }
  resultado.bootAtrasDoMenuMs = Date.now() - t0;
  const temposDe = (m) => m ? { menuVisivelEmMs: m.menuVisivelEmMs, menuPreInterativoEmMs: m.menuPreInterativoEmMs,
    menuInterativoEmMs: m.menuInterativoEmMs, tempoVisivelAtePreInterativoMs: m.tempoVisivelAtePreInterativoMs,
    tempoVisivelAteInterativoMs: m.tempoVisivelAteInterativoMs } : null;
  resultado.temposPrimeiraNavegacao = temposDe(pronto?.menu);
  resultado.anuncioAmostrasPrimeira = resultado.anuncioAmostras ?? [];
  resultado.anuncioAmostras = [];
  if (pronto?.menu?.estado !== 'menu-pronto') throw new Error(`menu nao ficou pronto: ${JSON.stringify(pronto?.menu)} boot=${JSON.stringify(pronto?.boot?.status)}`);

  resultado.fotoMenuPronto = await foto('menu-pronto-continuar-1280x720.png');
  gravar();

  // Rodada 3/4: semeia save de missao real DIRIGINDO (etapa sinal,
  // carro perto do spawn lido do runtime) e recarrega o menu para
  // provar o Continuar retomando etapa/pontos dentro do carro.
  resultado.semeaduraSave = JSON.parse(await avaliar(`JSON.stringify((()=>{const a=window.__ALL_SAINTS__;
    const spawn=a?.config?.spawn??null; if(!spawn) return {ok:false};
    const posicao=[spawn[0]+2,spawn[1],spawn[2]];
    const veiculoPosicao=[spawn[0]+6,spawn[1],spawn[2]];
    localStorage.setItem('boas-missao-save-v1', JSON.stringify({versao:1,etapaId:'sinal',
      concluidas:['olhar','juncao'],pontos:60,posicao,headingRad:null,duracaoMs:90000,salvoEm:Date.now(),
      contexto:'veiculo',veiculoPosicao,veiculoHeadingRad:0}));
    return {ok:true,spawn,posicao,veiculoPosicao};})())`));
  const tSave = Date.now();
  await cdp('Page.navigate', { url: `http://127.0.0.1:${PORTA}/?ruas=1&vehicle=1&water=1&menu=1` });
  let prontoSave = null;
  while (Date.now() - tSave < TIMEOUT) {
    await dormir(2000);
    const v = await avaliar(exprMenu);
    if (v) {
      prontoSave = JSON.parse(v);
      resultado.ultimoMenu = prontoSave; gravar();
      const an2 = prontoSave.menu?.acessibilidade?.anuncios;
      if (an2 && (resultado.anuncioAmostras ??= []).at(-1)?.total !== an2.total) {
        resultado.anuncioAmostras.push({ total: an2.total, ultimo: an2.ultimo, marcos: an2.marcos, progresso: prontoSave.menu?.progresso });
      }
      if (prontoSave.menu?.estado === 'menu-pronto') break;
      if (prontoSave.menu?.estado === 'erro') throw new Error(`boot erro atras do menu (save): ${JSON.stringify(prontoSave.boot?.erro)}`);
    }
  }
  resultado.bootComSaveMs = Date.now() - tSave;
  if (prontoSave?.menu?.estado !== 'menu-pronto') throw new Error(`menu com save nao ficou pronto: ${JSON.stringify(prontoSave?.menu)}`);
  // Rodada 8: tempos visivel/pre-interativo/interativo nas 2 navegacoes
  // (medicao sob a saturacao real do PC no momento do smoke).
  resultado.temposMenu = { primeira: resultado.temposPrimeiraNavegacao, comSave: temposDe(prontoSave?.menu) };
  // Rodada 10: T0 livre vs saturado na mesma sessao — nav timing separa
  // entrega do HTML (responseStart, fila/CPU do servidor) de parse/menu;
  // recursosGrafo mostra a cascata achatada pelo modulepreload low.
  resultado.entregaMenu = {
    primeira: { nav: pronto?.nav ?? null, recursosGrafo: pronto?.recursosGrafo ?? [], preloads: pronto?.preloads ?? [] },
    comSave: { nav: prontoSave?.nav ?? null, recursosGrafo: prontoSave?.recursosGrafo ?? [], preloads: prontoSave?.preloads ?? [] },
  };
  resultado.fotoMenuSave = await foto('menu-save-continuar-1280x720.png');
  gravar();

  // Rodada 5: opções no menu inicial ligadas aos parâmetros reais.
  // Abre o painel, muda qualidade/bob/shake/câmera/FOV e confere
  // persistência + aplicação ao vivo (pausa, cameraModos, pixelRatio).
  resultado.opcoes = JSON.parse(await avaliar(`JSON.stringify((()=>{
    document.querySelector('[data-menu-opcoes]').click();
    const painel=document.querySelector('[data-menu-opcoes-painel]');
    const por=(sel)=>document.querySelector(sel);
    const disparar=(el,tipo)=>el.dispatchEvent(new Event(tipo,{bubbles:true}));
    por('[data-menu-opcao-qualidade]').value='baixa'; disparar(por('[data-menu-opcao-qualidade]'),'change');
    por('[data-menu-opcao-bobCorrida]').checked=false; disparar(por('[data-menu-opcao-bobCorrida]'),'change');
    por('[data-menu-opcao-shakeColisao]').checked=false; disparar(por('[data-menu-opcao-shakeColisao]'),'change');
    por('[data-menu-opcao-camera]').value='terceira-pessoa'; disparar(por('[data-menu-opcao-camera]'),'change');
    por('[data-menu-opcao-fov]').value='75'; disparar(por('[data-menu-opcao-fov]'),'input');
    const a=window.__ALL_SAINTS__; const snap=a?.snapshot?.();
    return {painelAberto:painel&&!painel.hidden,
      menu:window.__ALL_SAINTS_MENU__?.snapshot?.()?.opcoes??null,
      settingsSalvas:JSON.parse(localStorage.getItem('boas-settings-v1')??'null'),
      cameraSalva:JSON.parse(localStorage.getItem('bay-camera-v1')??'null'),
      pauseSettings:snap?.pause?.settings??null,
      cameraMode:snap?.cameraMode?.mode??null,
      parametros:snap?.cameraMode?.parametros??null,
      pixelRatio:snap?.render?.pixelRatio??null,
      fovBase:snap?.cameraMode?.fov?.base??null,
      nota:por('[data-menu-opcoes-nota]')?.innerText??null};
  })())`));
  resultado.fotoMenuOpcoes = await foto('menu-opcoes-1280x720.png');
  gravar();

  // Rodada 6: teclado/acessibilidade + visivel vs interativo.
  // Painel de opcoes aberto acima: foco deve estar no 1o controle;
  // Esc (tecla real via CDP) fecha e devolve o foco ao botao.
  resultado.tecladoAntesEsc = JSON.parse(await avaliar(`JSON.stringify((()=>{
    const a=document.activeElement;
    return {foco:a?.getAttribute?.('data-menu-opcao-qualidade')!==null&&a?.hasAttribute?.('data-menu-opcao-qualidade'),
      focoTag:a?.tagName??null,
      painelAberto:!document.querySelector('[data-menu-opcoes-painel]').hidden,
      menu:window.__ALL_SAINTS_MENU__?.snapshot?.()??null};})())`));
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await dormir(400);
  resultado.tecladoAposEsc = JSON.parse(await avaliar(`JSON.stringify((()=>{
    const a=document.activeElement;
    return {focoNoBotaoOpcoes:Boolean(a?.hasAttribute?.('data-menu-opcoes')),
      painelAberto:!document.querySelector('[data-menu-opcoes-painel]').hidden,
      ariaExpanded:document.querySelector('[data-menu-opcoes]')?.getAttribute('aria-expanded')??null,
      menu:window.__ALL_SAINTS_MENU__?.snapshot?.()??null};})())`));
  resultado.fotoMenuTeclado = await foto('menu-teclado-1280x720.png');
  gravar();

  // Rodada 7: setas entre acoes (tecla real) + pre-interativo.
  // Foco esta no botao Opcoes (pos-Esc): ArrowDown da a volta p/ Jogar,
  // ArrowUp volta p/ Opcoes. Snapshot declara o delta pre-interativo.
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
  await dormir(300);
  resultado.setaBaixo = JSON.parse(await avaliar(`JSON.stringify((()=>{
    const a=document.activeElement;
    return {focoJogar:Boolean(a?.hasAttribute?.('data-menu-jogar')),
      menu:window.__ALL_SAINTS_MENU__?.snapshot?.()??null};})())`));
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 });
  await dormir(300);
  resultado.setaCima = JSON.parse(await avaliar(`JSON.stringify((()=>{
    const a=document.activeElement;
    return {focoOpcoes:Boolean(a?.hasAttribute?.('data-menu-opcoes')),
      menu:window.__ALL_SAINTS_MENU__?.snapshot?.()??null};})())`));
  gravar();

  // Clica Jogar de verdade (mouse CDP no centro do botao).
  const caixa = JSON.parse(await avaliar(`JSON.stringify((()=>{const r=document.querySelector('[data-menu-jogar]').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})())`));
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: caixa.x, y: caixa.y, button: 'left', clickCount: 1 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: caixa.x, y: caixa.y, button: 'left', clickCount: 1 });
  await dormir(4000);
  resultado.aposJogar = JSON.parse(await avaliar(`JSON.stringify((()=>{const a=window.__ALL_SAINTS__;const s=a?.snapshot?.();
    return {menu:window.__ALL_SAINTS_MENU__?.snapshot?.()??null,menuSnap:s?.menu??null,
      menuOculto:document.querySelector('#tela-inicio')?.hidden??null,
      grounded:s?.player?.grounded??null,falls:s?.player?.falls??null,
      posicao:s?.player?.position??null,objetivo:s?.objetivo??null,saveMissao:s?.saveMissao??null,
      fonte:s?.ruasAutorais?.fonte??null,camera:s?.cameraMode?.mode??null,
      parametros:s?.cameraMode?.parametros??null,pauseSettings:s?.pause?.settings??null,
      boot:s?.boot?.status??null};})())`));
  resultado.fotoJogo = await foto('jogo-apos-jogar.png');
  gravar();

  // Autostart: sem menu, direto no jogo (compatibilidade dos smokes).
  await cdp('Page.navigate', { url: `http://127.0.0.1:${PORTA}/?ruas=1&autostart=1` });
  let auto = null;
  const t1 = Date.now();
  while (Date.now() - t1 < TIMEOUT) {
    await dormir(2000);
    const v = await avaliar(`JSON.stringify((()=>{const s=window.__ALL_SAINTS__?.snapshot?.();
      return {menu:window.__ALL_SAINTS_MENU__?.snapshot?.()??null,
        menuOculto:document.querySelector('#tela-inicio')?.hidden??null,
        grounded:s?.player?.grounded??null,boot:s?.boot?.status??null};})())`);
    if (v) { auto = JSON.parse(v); if (auto.boot === 'pronto' && auto.grounded === true) break; }
  }
  resultado.autostart = { ...auto, emMs: Date.now() - t1 };

  resultado.ok = Boolean(
    resultado.menuCedo?.menuVisivel && resultado.menu800?.painel?.dentroViewport
    && resultado.ultimoMenu?.jogarTexto === 'Continuar'
    && resultado.ultimoMenu?.menu?.fonteProgresso === 'assinar'
    && (resultado.ultimoMenu?.missaoRecorde ?? '').includes('etapa 3/4')
    && (resultado.ultimoMenu?.missaoRecorde ?? '').includes('310 pts')
    && (resultado.ultimoMenu?.missaoRecorde ?? '').includes('salvo dirigindo')
    && resultado.aposJogar?.objetivo?.etapa?.id === 'sinal'
    && resultado.aposJogar?.objetivo?.missao?.pontos === 60
    && resultado.semeaduraSave?.ok === true
    && Array.isArray(resultado.aposJogar?.posicao)
    && resultado.aposJogar?.saveMissao?.contextoRestaurado === 'veiculo'
    && Math.hypot(resultado.aposJogar.posicao[0] - resultado.semeaduraSave.veiculoPosicao[0],
      resultado.aposJogar.posicao[2] - resultado.semeaduraSave.veiculoPosicao[2]) < 3
    && resultado.opcoes?.painelAberto === true
    && resultado.tecladoAntesEsc?.foco === true
    && resultado.tecladoAntesEsc?.menu?.interativo === true
    && Number.isFinite(resultado.tecladoAntesEsc?.menu?.menuInterativoEmMs)
    && Number.isFinite(resultado.tecladoAntesEsc?.menu?.tempoVisivelAteInterativoMs)
    && resultado.tecladoAntesEsc?.menu?.acessibilidade?.painelAberto === 'opcoes'
    && resultado.tecladoAposEsc?.painelAberto === false
    && resultado.tecladoAposEsc?.focoNoBotaoOpcoes === true
    && resultado.tecladoAposEsc?.ariaExpanded === 'false'
    && resultado.tecladoAposEsc?.menu?.acessibilidade?.painelAberto === null
    && resultado.setaBaixo?.focoJogar === true
    && resultado.setaCima?.focoOpcoes === true
    && Number.isFinite(resultado.setaBaixo?.menu?.menuPreInterativoEmMs)
    && Number.isFinite(resultado.setaBaixo?.menu?.tempoVisivelAtePreInterativoMs)
    && resultado.setaBaixo.menu.tempoVisivelAtePreInterativoMs <= resultado.setaBaixo.menu.tempoVisivelAteInterativoMs
    && Array.isArray(resultado.setaBaixo?.menu?.filaPreMenuAplicada)
    && resultado.ultimoMenu?.etapaLive === null
    && resultado.ultimoMenu?.anuncioLive === 'polite'
    && (resultado.ultimoMenu?.anuncio ?? '').includes('Cidade pronta')
    && (resultado.ultimoMenu?.menu?.acessibilidade?.anuncios?.total ?? 99) <= 6
    && (resultado.anuncioAmostras ?? []).length <= 6
    && resultado.opcoes?.menu?.settings?.qualidade === 'baixa'
    && resultado.opcoes?.menu?.settings?.bobCorrida === false
    && resultado.opcoes?.menu?.settings?.shakeColisao === false
    && resultado.opcoes?.menu?.cameraModo === 'terceira-pessoa'
    && resultado.opcoes?.settingsSalvas?.qualidade === 'baixa'
    && resultado.opcoes?.cameraSalva?.modo === 'terceira-pessoa'
    && resultado.opcoes?.pauseSettings?.qualidade === 'baixa'
    && resultado.opcoes?.parametros?.bobCorrida === false
    && resultado.opcoes?.parametros?.dipPouso === false
    && resultado.opcoes?.parametros?.shakeColisao === false
    && resultado.opcoes?.parametros?.leanStrafe === true
    && resultado.opcoes?.pixelRatio <= 0.75
    && resultado.aposJogar?.camera === 'terceira-pessoa'
    && resultado.aposJogar?.parametros?.shakeColisao === false
    && resultado.aposJogar?.menu?.estado === 'jogando' && resultado.aposJogar?.menuOculto === true
    && (resultado.aposJogar?.grounded === true || resultado.aposJogar?.saveMissao?.contextoRestaurado === 'veiculo') && resultado.aposJogar?.falls === 0
    && resultado.autostart?.menu?.autostart === true && resultado.autostart?.menuOculto === true
    && ((resultado.etaAmostras ?? []).length > 0 || (resultado.menu800?.meta ?? '').includes('estimativa'))
    && (resultado.entregaMenu?.primeira?.preloads ?? []).length === 5
    && resultado.entregaMenu.primeira.preloads.every((l) => l.prioridade === 'low')
    && Number.isFinite(resultado.entregaMenu?.primeira?.nav?.responseStart)
    && resultado.excecoes.length === 0);
  gravar();
  console.log(JSON.stringify({ ok: resultado.ok, menuT0: resultado.menuCedo?.menuT0, bootAtrasDoMenuMs: resultado.bootAtrasDoMenuMs, opcoes: resultado.opcoes, aposJogar: resultado.aposJogar, autostart: resultado.autostart, temposMenu: resultado.temposMenu, entregaMenu: resultado.entregaMenu, console: resultado.console, excecoes: resultado.excecoes }, null, 2));
  ws.close();
}

main()
  .catch((e) => { resultado.erro = String(e?.stack ?? e); gravar(); console.error(resultado.erro); process.exitCode = 1; })
  .finally(async () => {
    await dormir(500);
    for (const f of filhos) { try { f.kill(); } catch {} }
  });
