// Estado do pixelRatio vigente (Bay of All Saints, slice urbano).
// Nucleo puro, sem Three.js/DOM: guarda o modo (automatica/manual),
// a escala adaptativa aprendida e o teto manual, para o main
// reaplicar a MESMA resolucao no resize e na troca de monitor/DPR
// sem sobrescrever a qualidade escolhida (manual ou adaptativa).
// Antes o resize so chamava setSize: se o devicePixelRatio mudasse
// (janela arrastada p/ outro monitor, zoom do SO), o renderer ficava
// com o pixelRatio velho ate a proxima decisao de qualidade.

// Piso simétrico ao teto abaixo (mesma família do ALVO_FPS_MIN
// do qualidadeAdaptativa): max_pixel_ratio/DPR/manual de 1e-308
// passava no "finito positivo" e desejado() devolvia 1e-308 p/ o
// setPixelRatio — canvas de ~0 px, jogo invisível sem erro
// nenhum. 0,1 é generoso p/ qualquer tier/hardware (zoom de
// 25% do navegador já dá DPR 0,25; manifesto fraco de 0,2/0,25
// segue valendo exato); abaixo vale o padrão declarado, como
// opção inválida. GTX 750 é piso de referência, não teto: tier
// baixo de verdade continua podendo declarar resolução baixa.
export const PIXEL_RATIO_MIN = 0.1;
// Só número de verdade (mesma régua do qualidadeAdaptativa):
// Number() coagia '0.5'/true p/ escala/teto e lançava em Symbol.
const finitoPositivo = (valor, padrao, teto = Infinity) => (
  typeof valor === 'number' && Number.isFinite(valor)
  && valor >= PIXEL_RATIO_MIN && valor <= teto
    ? valor : padrao
);
// Teto de sanidade do teto do manifesto (mesma família do
// ALVO_FPS_MAX do qualidadeAdaptativa): max_pixel_ratio 9999/1e308
// passava no "finito positivo" e anulava o teto declarado — manual
// "alta" (= teto do manifesto) renderizava no DPR cheio do monitor
// e, com DPR também absurdo, desejado() devolvia 1e308 p/ o
// setPixelRatio. 4 é generoso p/ DPR real; acima vale o padrão
// declarado 1, como opção inválida.
export const TETO_PIXEL_RATIO_MAX = 4;
// Leitura protegida, uma vez: opções null/getter hostil valem
// ausente (padrão declarado), sem derrubar a criação.
const lerCampo = (opcoes, campo) => {
  try { return opcoes?.[campo]; } catch { return undefined; }
};

export function createPixelRatioState(opcoes) {
  const teto = finitoPositivo(lerCampo(opcoes, 'tetoManifesto'), 1, TETO_PIXEL_RATIO_MAX);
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
