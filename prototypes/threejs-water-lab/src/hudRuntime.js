// HUD de estado do runtime: painel honesto do que esta rodando de verdade.
// Nucleo puro (snapshot -> linhas) para testar sem navegador; o DOM so
// recebe texto. Nada aqui aprova terreno/asset: terrain_review, fallback
// do carro e asset omitido aparecem declarados, nunca como "ok" silencioso.

const simNao = (v) => (v === true ? 'sim' : v === false ? 'não' : '—');
const numero = (v, casas = 0) =>
  Number.isFinite(v) ? v.toFixed(casas) : '—';
const curto = (v, max = 72) => {
  const texto = String(v ?? '').trim();
  return texto.length > max ? `${texto.slice(0, max - 1)}…` : texto;
};

export function formatarHudRuntime(snapshot = {}) {
  const s = snapshot ?? {};
  const streaming = s.streaming ?? {};
  const gate = s.trafficGate ?? {};
  const carro = s.carAsset ?? {};
  const jogador = s.player ?? {};
  const render = s.render ?? {};
  const omitidos = Array.isArray(s.omittedAssets) ? s.omittedAssets : [];
  const erros = Array.isArray(streaming.errors) ? streaming.errors.length : 0;

  const linhas = [];
  linhas.push(
    `release ${curto(s.release || '—', 24)} · setores ${numero(streaming.loaded)}/${numero(streaming.total)}` +
      ` · chão pronto ${simNao(streaming.groundReady)} · pronto ${simNao(streaming.ready)}` +
      (Number.isFinite(streaming.pending) && streaming.pending > 0
        ? ` · carregando ${streaming.pending}`
        : ''),
  );
  linhas.push(
    gate.terrainReview
      ? `terreno terrain_review (não aprovado) · tráfego ${gate.enabled ? 'experimental ligado' : 'pausado'}`
      : `terreno fora de revisão · tráfego ${gate.enabled ? 'ligado' : 'desligado'}`,
  );
  if (carro.loaded) linhas.push('carro asset real carregado');
  else if (carro.fallback)
    linhas.push(`carro FALLBACK declarado · ${curto(carro.reason || 'sem motivo')}`);
  else if (carro.reason) linhas.push(`carro ${curto(carro.reason)}`);
  if (omitidos.length)
    linhas.push(`omitido do pacote: ${omitidos.join(', ')}`);
  linhas.push(
    `jogador no chão ${simNao(jogador.grounded)} · quedas ${numero(jogador.falls)}` +
      ` · ${numero(render.fps)} FPS · ${numero(render.calls)} draw calls` +
      ` · ${Number.isFinite(render.triangles) ? `${Math.round(render.triangles / 1000)}k tri` : '— tri'}` +
      (Number.isFinite(render.qualidadeAdaptativa?.escala)
        ? ` - escala ${render.qualidadeAdaptativa.escala.toFixed(2).replace('.', ',')}` : ''),
  );
  const extras = [];
  if (s.water?.enabled) extras.push(`água ${curto(s.water.mode || 'ligada', 24)}`);
  if (s.vehicle?.enabled)
    extras.push(s.vehicle.occupied ? 'veículo ocupado' : 'veículo disponível');
  if (s.pedestrianGraph?.enabled)
    extras.push(`NPC grafo ${curto(s.pedestrianGraph.fonte || 'real', 24)}`);
  const ruaAtual = s.minimapa?.ruaAtual ?? s.bussola?.ruaAtual
    ?? s.objetivo?.ruaAtual ?? null;
  if (ruaAtual?.nome)
    extras.push(`rua ${curto(ruaAtual.nome, 32)} (nome candidato)`);
  if (extras.length) linhas.push(extras.join(' · '));
  if (erros > 0) linhas.push(`ERROS de setor: ${erros}`);
  if (s.contextLost) linhas.push('ERRO: contexto WebGL perdido');

  const nivel =
    erros > 0 || s.contextLost
      ? 'erro'
      : gate.terrainReview ||
          carro.fallback ||
          omitidos.length > 0 ||
          streaming.groundReady === false
        ? 'atencao'
        : 'ok';
  return { nivel, titulo: 'Estado do runtime', linhas };
}

export function aplicarHudRuntime(elemento, snapshot) {
  if (!elemento) return null;
  const hud = formatarHudRuntime(snapshot);
  elemento.textContent = [hud.titulo, ...hud.linhas].join('\n');
  elemento.dataset.nivel = hud.nivel;
  return hud;
}
