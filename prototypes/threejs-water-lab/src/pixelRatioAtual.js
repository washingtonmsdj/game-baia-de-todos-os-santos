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
    return modo === 'manual'
      ? Math.min(dpr, tetoManualAtual)
      : Math.max(0.35, Math.min(dpr, teto) * escalaAtual);
  }
  function snapshot() {
    return { modo, escalaAtual, tetoManualAtual, tetoManifesto: teto };
  }
  return {
    desejado,
    snapshot,
    aplicarAutomatica(escala) {
      modo = 'automatica';
      escalaAtual = finitoPositivo(escala, escalaAtual);
      return snapshot();
    },
    aplicarManual(tetoManual) {
      modo = 'manual';
      tetoManualAtual = finitoPositivo(tetoManual, tetoManualAtual);
      return snapshot();
    },
  };
}
