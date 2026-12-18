// Orçamento de janelas de fachada rateado por distância ao jogador
// (núcleo puro, sem THREE): fonte única dos tetos que antes viviam
// duplicados em visualLife/facadeWindows/windowPlacements (3000 total,
// 900 por setor, ordem de chegada). Setor perto do jogador recebe o
// teto cheio; longe, uma fração mínima declarada — janela a 600 m é
// subpixel no fog (220–900 m) e não pode queimar o orçamento dos
// setores que o jogador está vendo. Quem aplica (visualLife) mede a
// distância do foco do jogador até os bounds XZ do setor (0 dentro),
// tenta pendentes do mais perto para o mais longe e, com o orçamento
// cheio, troca o setor janelado mais longe pelo pendente mais perto
// quando a diferença passa da histerese (sem churn a cada passo).
export const ORCAMENTO_JANELAS = Object.freeze({
  total: 3000,
  porSetor: 900,
  // Até aqui teto cheio: é o raio de carga do streaming de setores
  // (sectorStreamingCore raioCargaM), onde a fachada é legível.
  raioCheioM: 160,
  // Daqui em diante só a fração mínima: além do fog útil, janela vira
  // ruído; manter o mínimo evita setor residente pelado no horizonte.
  raioMinimoM: 640,
  fracaoMinima: 0.15,
  // Troca pendente×janelado só com folga, para não reconstruir grupo
  // de janelas a cada oscilação do jogador na fronteira.
  histereseTrocaM: 80,
});

// Distância válida é a que distanciaBoundsXZ pode devolver:
// finita e >= 0 (0 dentro dos bounds), ou null desconhecida.
// Negativa é impossível e não inventa proximidade: sem a régua,
// -1 ganhava o teto cheio de setor colado no jogador, furava a
// fila de pendentes à frente do setor a 0 m e provocava troca de
// orçamento como se estivesse mais perto que qualquer setor real.
function distanciaValida(distanciaM) {
  return Number.isFinite(distanciaM) && distanciaM >= 0;
}

// Teto de instâncias de um setor a `distanciaM` do jogador: cheio no
// raio de carga, mínimo no horizonte, interpolação linear entre os
// dois. Distância inválida/desconhecida não inventa proximidade:
// recebe o mínimo declarado.
export function tetoJanelasPorDistancia(distanciaM, orcamento = ORCAMENTO_JANELAS) {
  // Orçamento null lançava ao ler os tetos em vez de cair no
  // padrão declarado (ORCAMENTO_JANELAS), como o ausente.
  const orc = orcamento ?? ORCAMENTO_JANELAS;
  const minimo = Math.round(orc.porSetor * orc.fracaoMinima);
  if (!distanciaValida(distanciaM)) return minimo;
  const d = distanciaM;
  if (d <= orc.raioCheioM) return orc.porSetor;
  if (d >= orc.raioMinimoM) return minimo;
  const t = (d - orc.raioCheioM) / (orc.raioMinimoM - orc.raioCheioM);
  return Math.round(orc.porSetor + (minimo - orc.porSetor) * t);
}

// Distância XZ de um ponto aos bounds de um setor (0 dentro). Bounds
// inválidos devolvem null — quem chama trata como desconhecida.
export function distanciaBoundsXZ(ponto, bounds) {
  if (!Number.isFinite(ponto?.x) || !Number.isFinite(ponto?.z) ||
      !Number.isFinite(bounds?.minX) || !Number.isFinite(bounds?.maxX) ||
      !Number.isFinite(bounds?.minZ) || !Number.isFinite(bounds?.maxZ) ||
      bounds.minX > bounds.maxX || bounds.minZ > bounds.maxZ) return null;
  const dx = Math.max(bounds.minX - ponto.x, 0, ponto.x - bounds.maxX);
  const dz = Math.max(bounds.minZ - ponto.z, 0, ponto.z - bounds.maxZ);
  return Math.hypot(dx, dz);
}

// Pendentes do mais perto para o mais longe; distância desconhecida
// vai por último. Estável: empate mantém a ordem de chegada.
export function ordenarPorDistancia(itens) {
  return [...(itens || [])]
    .map((item, i) => ({ item, i }))
    .sort((a, b) => {
      const da = distanciaValida(a.item?.distanciaM) ? a.item.distanciaM : Infinity;
      const db = distanciaValida(b.item?.distanciaM) ? b.item.distanciaM : Infinity;
      return da - db || a.i - b.i;
    })
    .map(({ item }) => item);
}

// Com o orçamento cheio, o pendente mais perto só toma o lugar do
// janelado mais longe se estiver claramente mais perto (histerese);
// distância desconhecida nunca provoca troca.
export function deveTrocarOrcamento(distanciaPendenteM, distanciaJaneladoM,
  orcamento = ORCAMENTO_JANELAS) {
  if (!distanciaValida(distanciaPendenteM) ||
      !distanciaValida(distanciaJaneladoM)) {
    return false;
  }
  // Idem tetoJanelasPorDistancia: orçamento null é o padrão.
  return distanciaJaneladoM - distanciaPendenteM >
    (orcamento ?? ORCAMENTO_JANELAS).histereseTrocaM;
}
