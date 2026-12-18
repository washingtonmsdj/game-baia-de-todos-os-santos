// HUD de estado do runtime: painel honesto do que esta rodando de verdade.
// Nucleo puro (snapshot -> linhas) para testar sem navegador; o DOM so
// recebe texto. Nada aqui aprova terreno/asset: terrain_review, fallback
// do carro e asset omitido aparecem declarados, nunca como "ok" silencioso.
import {ruaAtualValida,datasetDoPainel,elementoDoPainel} from './minimapaCorredor.js';

const simNao = (v) => (v === true ? 'sim' : v === false ? 'não' : '—');
// Booleano do snapshot so vale como booleano (mesma regua do
// simNao): 'false' em string e truthy e invertia o painel inteiro
// — terrain_review, trafego ligado, carro FALLBACK, agua/veiculo
// ocupado e ERRO de contexto com tudo declarado desligado.
const ligado = (v) => v === true;
// Contagens do HUD (setores/quedas/FPS/draw calls) nao sao negativas:
// valor impossivel e snapshot quebrado, declara '—' em vez de "-5 FPS".
// Contagem fracionaria/enorme e snapshot quebrado: arredonda e teto
// de exibicao em vez de "carregando 0.5" / "1e+21 FPS" no painel.
const numero = (v) =>
  Number.isFinite(v) && v >= 0
    ? (v > 999999 ? '>999999' : String(Math.round(v))) : '—';
const contagem = (v) =>
  Number.isFinite(v) && v >= 1 ? Math.floor(v) : 0;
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
  if (Array.isArray(omitidosBrutos))
    for (let i = 0; i < omitidosBrutos.length; i++) {
      const a = ler(omitidosBrutos, i);
      if (typeof a === 'string' && a.trim()) omitidos.push(a);
    }
  // Erro de setor so conta no formato que getStats publica
  // ([id, mensagem] de Map.entries): length cru contava buraco de
  // array esparso/null como erro e punha o painel em 'erro' sem
  // setor falhado nenhum. Erro de hook (hookErrors, tambem de
  // getStats) nem era lido: hook de onLoaded/onProgress quebrado
  // sumia e o painel dizia 'ok' com a degradacao declarada no
  // snapshot. Hook nao derruba carga/prontidao, entao e atencao.
  let erros = 0;
  const listaErros = ler(streaming, 'errors');
  if (Array.isArray(listaErros))
    for (let i = 0; i < listaErros.length; i++) {
      const e = ler(listaErros, i);
      if (!Array.isArray(e)) continue;
      const mensagem = ler(e, 1);
      if (ler(e, 0) != null && typeof mensagem === 'string' && mensagem.trim())
        erros++;
    }
  let errosHook = 0;
  const listaHook = ler(streaming, 'hookErrors');
  if (Array.isArray(listaHook))
    for (let i = 0; i < listaHook.length; i++) {
      const e = ler(listaHook, i);
      if (!e || typeof e !== 'object' || Array.isArray(e)) continue;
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
  const setoresInconsistentes =
    Number.isFinite(loaded) && Number.isFinite(total)
    && loaded >= 0 && total >= 0
    && loaded > total;
  const linhas = [];
  linhas.push(
    `release ${rotulo(ler(s, 'release'), '—', 24)} · setores ${numero(loaded)}/${numero(total)}${setoresInconsistentes ? ' (inconsistente)' : ''}` +
      ` · chão pronto ${simNao(groundReady)} · pronto ${simNao(ready)}` +
      (contagem(pending) > 0
        ? ` · carregando ${numero(pending)}`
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
    `jogador no chão ${simNao(ler(jogador, 'grounded'))} · quedas ${numero(ler(jogador, 'falls'))}` +
      ` · ${numero(ler(render, 'fps'))} FPS · ${numero(ler(render, 'calls'))} draw calls` +
      ` · ${Number.isFinite(triangles) && triangles >= 0 ? `${numero(triangles / 1000)}k tri` : '— tri'}` +
      // Escala valida e (0,1] (ESCALAS_QUALIDADE); fora disso e
      // snapshot quebrado, nao "escala 1e+21".
      (Number.isFinite(escala) && escala > 0 && escala <= 1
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
  if (erros > 0) linhas.push(`ERROS de setor: ${erros}`);
  if (errosHook > 0) linhas.push(`ERROS de hook de setor: ${errosHook}`);
  if (ligado(contextLost)) linhas.push('ERRO: contexto WebGL perdido');

  const nivel =
    erros > 0 || ligado(contextLost)
      ? 'erro'
      : ligado(terrainReview) ||
          ligado(carroFallback) ||
          omitidos.length > 0 ||
          setoresInconsistentes ||
          errosHook > 0 ||
          groundReady === false
        ? 'atencao'
        : 'ok';
  return { nivel, titulo: 'Estado do runtime', linhas };
}

export function aplicarHudRuntime(elemento, snapshot) {
  elemento = elementoDoPainel(elemento);
  if (!elemento) return null;
  const hud = formatarHudRuntime(snapshot);
  const texto = [hud.titulo, ...hud.linhas].join('\n');
  // Sem reescrever DOM identico 1x/s (layout/leitor de tela a toa).
  if (elemento.textContent !== texto) elemento.textContent = texto;
  const ds = datasetDoPainel(elemento);
  if (ds) ds.nivel = hud.nivel;
  return hud;
}
