// Estado do pixelRatio vigente (Bay of All Saints, slice urbano).
// Nucleo puro, sem Three.js/DOM: guarda o modo (automatica/manual),
// a escala adaptativa aprendida e o teto manual, para o main
// reaplicar a MESMA resolucao no resize e na troca de monitor/DPR
// sem sobrescrever a qualidade escolhida (manual ou adaptativa).
// Antes o resize so chamava setSize: se o devicePixelRatio mudasse
// (janela arrastada p/ outro monitor, zoom do SO), o renderer ficava
// com o pixelRatio velho ate a proxima decisao de qualidade.

const finitoPositivo = (valor, padrao) => {
  const numero = Number(valor);
  return Number.isFinite(numero) && numero > 0 ? numero : padrao;
};

export function createPixelRatioState({ tetoManifesto = 1 } = {}) {
  const teto = finitoPositivo(tetoManifesto, 1);
  let modo = 'automatica';
  let escalaAtual = 1;
  let tetoManualAtual = teto;

  // Automatica: escala sobre o teto do manifesto, piso 0.35 (mesma
  // regra que o main aplicava). Manual: teto fixo da qualidade.
  // Nos dois modos o DPR do monitor atual limita por cima.
  function desejado(devicePixelRatio) {
    const dpr = finitoPositivo(devicePixelRatio, 1);
    if (modo === 'manual') return Math.min(dpr, tetoManualAtual);
    // Piso 0,35 nunca fura o teto: manifesto com max_pixel_ratio
    // < 0,35 (ou DPR menor que o piso) renderizava ACIMA do teto
    // declarado — teto é teto nos dois modos.
    const tetoEfetivo = Math.min(dpr, teto);
    return Math.min(tetoEfetivo, Math.max(0.35, tetoEfetivo * escalaAtual));
  }
  function snapshot() {
    return { modo, escalaAtual, tetoManualAtual, tetoManifesto: teto };
  }
  return {
    desejado,
    snapshot,
    aplicarAutomatica(escala) {
      modo = 'automatica';
      // Escala é fração do teto (ESCALAS_QUALIDADE <= 1): escala > 1
      // furava o teto do manifesto (escala 10 -> pixelRatio 12,5).
      escalaAtual = Math.min(1, finitoPositivo(escala, escalaAtual));
      return snapshot();
    },
    aplicarManual(tetoManual) {
      modo = 'manual';
      // Teto do manifesto é teto nos dois modos: manual "media" (1)
      // não pode passar de um manifesto com max_pixel_ratio < 1.
      tetoManualAtual = Math.min(teto, finitoPositivo(tetoManual, tetoManualAtual));
      return snapshot();
    },
  };
}
