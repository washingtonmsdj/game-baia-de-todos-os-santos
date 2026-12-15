// Save de missao do Bay of All Saints (lane 7, rodada 3, 2026-12-15).
//
// Desenho junto ao loop existente (objetivoTutorial.js): etapas
// olhar -> juncao -> sinal -> retorno, pontos por etapa + bonus,
// recorde separado em boas-missao-corredor-recorde-v1. Este save e
// a missao EM ANDAMENTO: etapa atual, etapas concluidas, pontos,
// posicao a pe e tempo decorrido, para o "Continuar" do menu retomar
// de verdade. Regras de honestidade/seguranca:
// - schema versionado e validado na leitura; save invalido/corrompido
//   vira null (menu volta ao Jogar/recorde), nunca quebra o boot;
// - pontos sao recalculados das etapas concluidas ao restaurar
//   (objetivoTutorial.restaurar), nao confiados do disco;
// - posicao fora de limites sãos e rejeitada; restaurar so acontece
//   pelo clique Continuar no menu (autostart/smokes nascem no spawn);
// - concluir a missao limpa o save; "Recomecar" no menu tambem.
// Rodada 4: save tambem dirigindo. contexto 'veiculo' guarda a
// posicao/rumo do CARRO (veiculoPosicao/veiculoHeadingRad) alem da
// posicao do jogador; Continuar retoma dentro do carro quando ele
// existe no mundo, senao cai para a posicao a pe declarando. Save
// antigo sem contexto = 'ape' (retrocompativel, mesma versao 1).
export const SAVE_MISSAO_KEY = 'boas-missao-save-v1';
export const SAVE_MISSAO_VERSAO = 1;
export const ETAPAS_SAVE = ['olhar', 'juncao', 'sinal', 'retorno'];
export const ROTULO_ETAPA_SAVE = {
  olhar: 'Olhe ao redor',
  juncao: 'Caminhe até a Junção',
  sinal: 'Vá até o sinal',
  retorno: 'Volte ao Início',
};

const finito = (v) => typeof v === 'number' && Number.isFinite(v);

export function validarSaveMissao(bruto) {
  if (!bruto || typeof bruto !== 'object') return null;
  if (bruto.versao !== SAVE_MISSAO_VERSAO) return null;
  const concluidas = Array.isArray(bruto.concluidas)
    ? bruto.concluidas.filter((id) => ETAPAS_SAVE.includes(id))
    : null;
  // Concluidas precisam ser prefixo da sequencia, sem repetir/pular:
  // save adulterado ou de outra versao do loop nao restaura torto.
  if (!concluidas || concluidas.length >= ETAPAS_SAVE.length) return null;
  if (!concluidas.every((id, i) => ETAPAS_SAVE[i] === id)) return null;
  const etapaId = bruto.etapaId ?? ETAPAS_SAVE[concluidas.length];
  if (etapaId !== ETAPAS_SAVE[concluidas.length]) return null;
  const p = bruto.posicao;
  if (!Array.isArray(p) || p.length !== 3 || !p.every(finito)) return null;
  const [x, y, z] = p;
  if (Math.abs(x) > 5000 || Math.abs(z) > 5000 || y < -50 || y > 500) return null;
  const contexto = bruto.contexto ?? 'ape';
  if (!['ape', 'veiculo'].includes(contexto)) return null;
  let veiculoPosicao = null;
  if (contexto === 'veiculo') {
    const vp = bruto.veiculoPosicao;
    if (!Array.isArray(vp) || vp.length !== 3 || !vp.every(finito)) return null;
    if (Math.abs(vp[0]) > 5000 || Math.abs(vp[2]) > 5000 || vp[1] < -50 || vp[1] > 500) return null;
    veiculoPosicao = [...vp];
  }
  return {
    versao: SAVE_MISSAO_VERSAO,
    etapaId,
    concluidas: [...concluidas],
    pontos: finito(bruto.pontos) && bruto.pontos >= 0 ? Math.round(bruto.pontos) : 0,
    posicao: [x, y, z],
    headingRad: finito(bruto.headingRad) ? bruto.headingRad : null,
    contexto,
    veiculoPosicao,
    veiculoHeadingRad: contexto === 'veiculo' && finito(bruto.veiculoHeadingRad)
      ? bruto.veiculoHeadingRad : null,
    duracaoMs: finito(bruto.duracaoMs) && bruto.duracaoMs >= 0 ? Math.round(bruto.duracaoMs) : 0,
    salvoEm: finito(bruto.salvoEm) ? bruto.salvoEm : null,
  };
}

export function montarSaveMissao({ etapaId = null, concluidas = [], pontos = 0,
  posicao = null, headingRad = null, duracaoMs = 0, agoraMs = Date.now(),
  contexto = 'ape', veiculoPosicao = null, veiculoHeadingRad = null } = {}) {
  return validarSaveMissao({
    versao: SAVE_MISSAO_VERSAO, etapaId, concluidas, pontos,
    posicao, headingRad, duracaoMs, salvoEm: agoraMs,
    contexto, veiculoPosicao, veiculoHeadingRad,
  });
}

export function lerSaveMissao(storage) {
  try {
    return validarSaveMissao(JSON.parse(storage?.getItem?.(SAVE_MISSAO_KEY) ?? 'null'));
  } catch { return null; }
}

export function gravarSaveMissao(storage, save) {
  const valido = validarSaveMissao(save);
  if (!valido) return false;
  try { storage?.setItem?.(SAVE_MISSAO_KEY, JSON.stringify(valido)); return true; }
  catch { return false; }
}

export function limparSaveMissao(storage) {
  try { storage?.removeItem?.(SAVE_MISSAO_KEY); return true; } catch { return false; }
}

export function resumoSaveMissao(save) {
  if (!save) return null;
  const indice = save.concluidas.length + 1;
  return {
    etapaId: save.etapaId,
    rotuloEtapa: ROTULO_ETAPA_SAVE[save.etapaId] ?? save.etapaId,
    indice,
    total: ETAPAS_SAVE.length,
    pontos: save.pontos,
    contexto: save.contexto ?? 'ape',
    texto: `Missão em andamento: etapa ${indice}/${ETAPAS_SAVE.length} `
      + `(${ROTULO_ETAPA_SAVE[save.etapaId] ?? save.etapaId}) · ${save.pontos} pts salvos neste navegador`
      + `${save.contexto === 'veiculo' ? ' (salvo dirigindo — Continuar retoma no carro)' : ''}.`,
  };
}
