// HUD de estado do runtime: painel honesto do que esta rodando de verdade.
// Nucleo puro (snapshot -> linhas) para testar sem navegador; o DOM so
// recebe texto. Nada aqui aprova terreno/asset: terrain_review, fallback
// do carro e asset omitido aparecem declarados, nunca como "ok" silencioso.
import {ruaAtualValida,datasetDoPainel,elementoDoPainel,listaDoPainel,fotografarListaPainel} from './minimapaCorredor.js';
import {ESCALAS_QUALIDADE} from './qualidadeAdaptativa.js';

const simNao = (v) => (v === true ? 'sim' : v === false ? 'não' : '—');
// Booleano do snapshot so vale como booleano (mesma regua do
// simNao): 'false' em string e truthy e invertia o painel inteiro
// — terrain_review, trafego ligado, carro FALLBACK, agua/veiculo
// ocupado e ERRO de contexto com tudo declarado desligado.
const ligado = (v) => v === true;
// Numero do HUD nao e negativo: valor impossivel e snapshot
// quebrado, declara '—' em vez de "-5 FPS". FPS e taxa (24,6
// arredonda p/ exibicao) e teto de exibicao barra "1e+21 FPS".
const numero = (v) =>
  Number.isFinite(v) && v >= 0
    ? (v > 999999 ? '>999999' : String(Math.round(v))) : '—';
// Contagem de verdade (quedas/draw calls/triangulos) so vale
// inteiro >= 0, mesma regua dos setores acima: o produtor so
// publica inteiro (falls++ do jogador, contagem do renderInfo)
// e arredondar 0,5 queda / 2,5 draw calls fingia evento/medida
// que nao existe no painel. Fracionaria declara '—'; o inteiro
// enorme segue no teto de exibicao declarado do numero().
const numeroContagem = (v) =>
  Number.isInteger(v) && v >= 0 ? numero(v) : '—';
const curto = (v, max = 72) => {
  // Numero nao-finito e snapshot quebrado: "release Infinity" /
  // "agua NaN" no painel fingia estado real.
  if (typeof v !== 'string' && !Number.isFinite(v)) return '';
  const texto = String(v).trim();
  return texto.length > max ? `${texto.slice(0, max - 1)}…` : texto;
};
// Rotulo em branco/objeto tambem e snapshot quebrado: "release  ·"
// e "agua  · rua  (nome candidato)" fingiam estado sem declarar
// nada. Quem tem padrao honesto usa o padrao; quem nao tem, some.
const rotulo = (v, padrao, max = 72) => curto(v, max) || padrao;

export function formatarHudRuntime(snapshot = {}) {
  // Campo ilegivel (getter que lanca) em qualquer sub-snapshot nao
  // derruba o painel 1x/s no loop: vale ausente, como o dataset/
  // elemento primitivo ja degradava. Cada campo e lido uma unica
  // vez — getter mutante (terrainReview true na linha, false no
  // nivel) nao publica um estado e avalia outro. Mesma regua de
  // leitura de validarMarcos/validarRotaMissao.
  const ler = (obj, campo) => { try { return obj?.[campo]; } catch { return undefined; } };
  const s = snapshot ?? {};
  const streaming = ler(s, 'streaming') ?? {};
  const gate = ler(s, 'trafficGate') ?? {};
  const carro = ler(s, 'carAsset') ?? {};
  const jogador = ler(s, 'player') ?? {};
  const render = ler(s, 'render') ?? {};
  const omitidosBrutos = ler(s, 'omittedAssets');
  const omitidos = [];
  // Listas do snapshot fotografadas na regua unica dos paineis:
  // length hostil/proxy revogado lancava e derrubava o painel
  // 1x/s, apagando as linhas sas ao lado. Lista acima do teto de
  // sanidade volta vazia sem travar, mas nao vira "ok" silencioso:
  // snapshot quebrado declarado (listasAbsurdas), sem esconder
  // erro/omitido atras do teto.
  let listasAbsurdas = 0;
  const fotoOmitidos = fotografarListaPainel(omitidosBrutos);
  if (fotoOmitidos.absurda) listasAbsurdas++;
  for (const a of fotoOmitidos.itens)
    if (typeof a === 'string' && a.trim()) omitidos.push(a);
  // Erro de setor so conta no formato que getStats publica
  // ([id, mensagem] de Map.entries): length cru contava buraco de
  // array esparso/null como erro e punha o painel em 'erro' sem
  // setor falhado nenhum. Erro de hook (hookErrors, tambem de
  // getStats) nem era lido: hook de onLoaded/onProgress quebrado
  // sumia e o painel dizia 'ok' com a degradacao declarada no
  // snapshot. Hook nao derruba carga/prontidao, entao e atencao.
  let erros = 0;
  const fotoErros = fotografarListaPainel(ler(streaming, 'errors'));
  if (fotoErros.absurda) listasAbsurdas++;
  for (const e of fotoErros.itens) {
    if (!listaDoPainel(e)) continue;
    const mensagem = ler(e, 1);
    if (ler(e, 0) != null && typeof mensagem === 'string' && mensagem.trim())
      erros++;
  }
  let errosHook = 0;
  const fotoHook = fotografarListaPainel(ler(streaming, 'hookErrors'));
  if (fotoHook.absurda) listasAbsurdas++;
  for (const e of fotoHook.itens) {
    if (!e || typeof e !== 'object' || listaDoPainel(e)) continue;
    const fase = ler(e, 'fase'), erro = ler(e, 'erro');
    if (typeof fase === 'string' && fase.trim()
      && typeof erro === 'string' && erro.trim()) errosHook++;
  }
  const loaded = ler(streaming, 'loaded'), total = ler(streaming, 'total');
  const pending = ler(streaming, 'pending');
  const groundReady = ler(streaming, 'groundReady'), ready = ler(streaming, 'ready');
  const terrainReview = ler(gate, 'terrainReview'), gateEnabled = ler(gate, 'enabled');
  const carroFallback = ler(carro, 'fallback'), carroLoaded = ler(carro, 'loaded');
  const carroReason = ler(carro, 'reason');
  const contextLost = ler(s, 'contextLost');

  // loaded e subconjunto dos setores do manifesto (getStats):
  // loaded > total e snapshot contraditorio, nao "60/50 pronto".
  // Pending idem: e subconjunto dos nao-carregados (mapas
  // disjuntos no produtor), entao loaded + pending > total
  // anunciava "carregando 999" em 11/50 com nivel ok.
  // Contagem presente mas impossivel (negativa/fracionaria/texto)
  // idem: o produtor so publica inteiro >= 0, e arredondar 11,5
  // p/ "12/50" com nivel ok fingia setor que nao existe. Ausente
  // segue ausente declarado ('—'), sem inconsistencia inventada.
  const contagemSetores = (v) =>
    v === undefined || v === null
      ? null : Number.isInteger(v) && v >= 0 ? v : false;
  const loadedSetores = contagemSetores(loaded);
  const totalSetores = contagemSetores(total);
  const pendingSetores = contagemSetores(pending);
  const setoresInconsistentes =
    loadedSetores === false || totalSetores === false
    || pendingSetores === false
    || (loadedSetores !== null && totalSetores !== null
      && (loadedSetores > totalSetores
        || (pendingSetores !== null
          && loadedSetores + pendingSetores > totalSetores)));
  const linhas = [];
  linhas.push(
    `release ${rotulo(ler(s, 'release'), '—', 24)} · setores ${numero(loadedSetores)}/${numero(totalSetores)}${setoresInconsistentes ? ' (inconsistente)' : ''}` +
      ` · chão pronto ${simNao(groundReady)} · pronto ${simNao(ready)}` +
      (pendingSetores > 0
        ? ` · carregando ${numero(pendingSetores)}`
        : ''),
  );
  linhas.push(
    ligado(terrainReview)
      ? `terreno terrain_review (não aprovado) · tráfego ${ligado(gateEnabled) ? 'experimental ligado' : 'pausado'}`
      : `terreno fora de revisão · tráfego ${ligado(gateEnabled) ? 'ligado' : 'desligado'}`,
  );
  // Fallback vence loaded: snapshot com os dois verdadeiros e
  // contraditorio e o honesto e declarar o fallback (o nivel ja
  // era atencao, mas a linha dizia "asset real carregado").
  if (ligado(carroFallback))
    linhas.push(`carro FALLBACK declarado · ${rotulo(carroReason, 'sem motivo')}`);
  else if (ligado(carroLoaded)) linhas.push('carro asset real carregado');
  else if (curto(carroReason)) linhas.push(`carro ${curto(carroReason)}`);
  if (omitidos.length) {
    // Lista longa nao pode virar parede de texto no painel: mostra
    // os primeiros e declara quantos ficaram fora da linha.
    const mostrados = omitidos.slice(0, 6).map((a) => curto(a, 40));
    const resto = omitidos.length - mostrados.length;
    linhas.push(`omitido do pacote: ${mostrados.join(', ')}`
      + (resto > 0 ? ` e mais ${resto}` : ''));
  }
  const triangles = ler(render, 'triangles');
  const escala = ler(ler(render, 'qualidadeAdaptativa'), 'escala');
  linhas.push(
    `jogador no chão ${simNao(ler(jogador, 'grounded'))} · quedas ${numeroContagem(ler(jogador, 'falls'))}` +
      ` · ${numero(ler(render, 'fps'))} FPS · ${numeroContagem(ler(render, 'calls'))} draw calls` +
      ` · ${Number.isInteger(triangles) && triangles >= 0 ? `${numero(triangles / 1000)}k tri` : '— tri'}` +
      // Escala valida e um degrau do produtor (ESCALAS_QUALIDADE,
      // SSOT da qualidade adaptativa): faixa continua (0,1]
      // anunciava "escala 0,99"/"escala 0,01" — degradacao que o
      // adaptativo nunca emite (1/0,85/0,7) — como estado real do
      // painel, o mesmo fingimento ja fechado no orcamento de
      // runtime. Fora dos degraus e snapshot quebrado: some,
      // como escala ausente. Derivar da tabela faz tier futuro
      // mais baixo aparecer sozinho (GTX 750 e piso, nao teto).
      (ESCALAS_QUALIDADE.includes(escala)
        ? ` - escala ${escala.toFixed(2).replace('.', ',')}` : ''),
  );
  const extras = [];
  const water = ler(s, 'water'), vehicle = ler(s, 'vehicle');
  const pedestrianGraph = ler(s, 'pedestrianGraph');
  if (ligado(ler(water, 'enabled')))
    extras.push(`água ${rotulo(ler(water, 'mode'), 'ligada', 24)}`);
  if (ligado(ler(vehicle, 'enabled')))
    extras.push(ligado(ler(vehicle, 'occupied')) ? 'veículo ocupado' : 'veículo disponível');
  if (ligado(ler(pedestrianGraph, 'enabled')))
    extras.push(`NPC grafo ${rotulo(ler(pedestrianGraph, 'fonte'), 'real', 24)}`);
  // Rua atual so vale na regua unica dos paineis (ruaAtualValida):
  // publicacao malformada do minimapa (nome objeto, rua em string,
  // nome em branco) bloqueava com ?? a rua valida da bussola/
  // objetivo e a linha sumia. Invalida nao conta e o proximo painel
  // fala; valida sem nome (motivo declarado) segue mandando e nao
  // pega o nome do irmao. Rua ilegivel (getter que lanca dentro de
  // ruaAtualValida) idem: nao conta e o irmao valido fala.
  let ruaAtual = null;
  for (const painel of ['minimapa', 'bussola', 'objetivo']) {
    try { ruaAtual = ruaAtualValida(ler(ler(s, painel), 'ruaAtual')); }
    catch { ruaAtual = null; }
    if (ruaAtual) break;
  }
  const nomeRua = ruaAtual?.nome ? curto(ruaAtual.nome, 32) : null;
  if (nomeRua) extras.push(`rua ${nomeRua} (nome candidato)`);
  if (extras.length) linhas.push(extras.join(' · '));
  if (listasAbsurdas > 0)
    linhas.push(`ERRO: lista do snapshot com tamanho absurdo: ${listasAbsurdas}`);
  if (erros > 0) linhas.push(`ERROS de setor: ${erros}`);
  if (errosHook > 0) linhas.push(`ERROS de hook de setor: ${errosHook}`);
  if (ligado(contextLost)) linhas.push('ERRO: contexto WebGL perdido');

  // ready do produtor (readinessAt) e chao + residente + visual:
  // chao pronto com setor visual/residente faltando declara
  // "pronto nao" na linha, mas so groundReady===false rebaixava o
  // nivel — a borda verde dizia ok com o streaming nao pronto.
  // ready===false (booleano de verdade, mesma regua do simNao)
  // tambem e atencao; groundReady segue por si p/ snapshot
  // montado fora do produtor (ready true + chao nao pronto).
  const nivel =
    erros > 0 || listasAbsurdas > 0 || ligado(contextLost)
      ? 'erro'
      : ligado(terrainReview) ||
          ligado(carroFallback) ||
          omitidos.length > 0 ||
          setoresInconsistentes ||
          errosHook > 0 ||
          groundReady === false ||
          ready === false
        ? 'atencao'
        : 'ok';
  return { nivel, titulo: 'Estado do runtime', linhas };
}

export function aplicarHudRuntime(elemento, snapshot) {
  elemento = elementoDoPainel(elemento);
  if (!elemento) return null;
  const hud = formatarHudRuntime(snapshot);
  const texto = [hud.titulo, ...hud.linhas].join('\n');
  // Elemento objeto com textContent/dataset hostil (getter/setter
  // que lanca, congelado) derrubava o aplicar 1x/s no loop —
  // mesmo elo ja fechado p/ elemento/dataset primitivo, um nivel
  // abaixo. Escrita que lanca vale sem DOM: o HUD calculado
  // volta igual, snapshot nao muda.
  // Sem reescrever DOM identico 1x/s (layout/leitor de tela a toa).
  try {
    if (elemento.textContent !== texto) elemento.textContent = texto;
  } catch { /* sem texto no DOM */ }
  const ds = datasetDoPainel(elemento);
  try { if (ds) ds.nivel = hud.nivel; } catch { /* sem nivel */ }
  return hud;
}
