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

// Orçamento fora do domínio não inventa teto: porSetor Infinity
// devolvia teto Infinity, fração > 1 dava teto longe (1800) maior
// que o de perto (900), fração negativa devolvia teto -900,
// porSetor '900' devolvia string e histerese negativa fazia o
// pendente mais longe tomar o lugar do janelado. Campo ilegível
// (getter que lança) idem: lançava em vez de valer o padrão.
// Régua única: cada campo lido uma vez e protegido; fora do
// domínio vale o padrão declarado daquele campo, sem apagar os
// demais — orçamento null/primitivo cai inteiro no padrão, como
// o ausente. Raios invertidos (mínimo <= cheio) quebram a rampa:
// os dois voltam ao par declarado.
function campoOrcamento(orcamento, campo, valido) {
  let valor;
  try { valor = orcamento?.[campo]; } catch { valor = undefined; }
  return valido(valor) ? valor : ORCAMENTO_JANELAS[campo];
}
function orcamentoEfetivo(orcamento) {
  const porSetorBruto = campoOrcamento(orcamento, 'porSetor',
    (v) => Number.isFinite(v) && v >= 1 &&
      v <= Number.MAX_SAFE_INTEGER);
  const efetivo = {
    // Teto é contagem de instâncias: fracionário vale o piso.
    porSetor: Math.floor(porSetorBruto),
    fracaoMinima: campoOrcamento(orcamento, 'fracaoMinima',
      (v) => Number.isFinite(v) && v >= 0 && v <= 1),
    raioCheioM: campoOrcamento(orcamento, 'raioCheioM',
      (v) => Number.isFinite(v) && v >= 0),
    raioMinimoM: campoOrcamento(orcamento, 'raioMinimoM',
      (v) => Number.isFinite(v) && v > 0),
    histereseTrocaM: campoOrcamento(orcamento, 'histereseTrocaM',
      (v) => Number.isFinite(v) && v >= 0),
  };
  if (efetivo.raioMinimoM <= efetivo.raioCheioM) {
    efetivo.raioCheioM = ORCAMENTO_JANELAS.raioCheioM;
    efetivo.raioMinimoM = ORCAMENTO_JANELAS.raioMinimoM;
  }
  return efetivo;
}

// Teto de instâncias de um setor a `distanciaM` do jogador: cheio no
// raio de carga, mínimo no horizonte, interpolação linear entre os
// dois. Distância inválida/desconhecida não inventa proximidade:
// recebe o mínimo declarado.
export function tetoJanelasPorDistancia(distanciaM, orcamento = ORCAMENTO_JANELAS) {
  const orc = orcamentoEfetivo(orcamento);
  const minimo = Math.round(orc.porSetor * orc.fracaoMinima);
  if (!distanciaValida(distanciaM)) return minimo;
  const d = distanciaM;
  if (d <= orc.raioCheioM) return orc.porSetor;
  if (d >= orc.raioMinimoM) return minimo;
  const t = (d - orc.raioCheioM) / (orc.raioMinimoM - orc.raioCheioM);
  return Math.round(orc.porSetor + (minimo - orc.porSetor) * t);
}

// Leitura protegida de campo, uma única vez: getter hostil no
// ponto/bounds/item derrubava o rateio inteiro, e getter mutante
// era relido entre validação e cálculo — bounds com minX mutante
// (100 na validação, -10000 no cálculo) devolvia distância 0 e o
// setor longe ganhava o teto cheio de setor colado no jogador.
// Ilegível vale ausente (distância desconhecida), como no
// orçamento acima.
function campoProtegido(objeto, campo) {
  try { return objeto?.[campo]; } catch { return undefined; }
}

// Régua única de lista do tema (caixas, pendentes, materiais,
// stats): a própria checagem de tipo lançava em proxy revogado
// (Array.isArray cru) e `length` hostil idem, derrubando cálculo
// que declara "lista ilegível vale vazia" — inclusive o item são
// ao lado. listaLegivel distingue lista (true), não-lista (false)
// e ilegível (null); comprimentoLista fotografa o tamanho uma vez
// (ilegível/fora do inteiro seguro vale null, sem inventar item).
// Sem teto de contagem, lista esparsa com `length` de 50 milhões
// (dado corrompido/hostil) travava cada consumidor que itera pelo
// comprimento fotografado — ordenarPorDistancia levava ~7,5 s
// fotografando buraco e computeWindowPlacements não retornava.
// O teto é de sanidade do dado, não de qualidade: setor/balde de
// 256 m tem ordens de magnitude menos caixas/pendentes/stats que
// 1 milhão (sourceBoxes inclusive: ~76 mil registros no stride
// 13), então cidade maior escala por mais setores, sem lista
// única unbounded em nenhum tier. Acima do teto vale ilegível
// (null) e cada consumidor já degrada fail-closed p/ vazio.
export const LISTA_MAX_TEMA_JANELAS = 1_000_000;
export function listaLegivel(valor) {
  try { return Array.isArray(valor); } catch { return null; }
}
export function comprimentoLista(valor) {
  try {
    const total = valor?.length;
    return Number.isSafeInteger(total) && total >= 0 &&
      total <= LISTA_MAX_TEMA_JANELAS ? total : null;
  } catch { return null; }
}

// Distância XZ de um ponto aos bounds de um setor (0 dentro). Bounds
// inválidos devolvem null — quem chama trata como desconhecida.
// Coordenada finita absurda cuja distância transborda p/ Infinity
// idem: Infinity não é distância válida (distanciaValida) e vazava
// p/ o snapshot como pendente a distância infinita.
export function distanciaBoundsXZ(ponto, bounds) {
  const x = campoProtegido(ponto, 'x');
  const z = campoProtegido(ponto, 'z');
  const minX = campoProtegido(bounds, 'minX');
  const maxX = campoProtegido(bounds, 'maxX');
  const minZ = campoProtegido(bounds, 'minZ');
  const maxZ = campoProtegido(bounds, 'maxZ');
  if (!Number.isFinite(x) || !Number.isFinite(z) ||
      !Number.isFinite(minX) || !Number.isFinite(maxX) ||
      !Number.isFinite(minZ) || !Number.isFinite(maxZ) ||
      minX > maxX || minZ > maxZ) return null;
  const dx = Math.max(minX - x, 0, x - maxX);
  const dz = Math.max(minZ - z, 0, z - maxZ);
  const distancia = Math.hypot(dx, dz);
  return Number.isFinite(distancia) ? distancia : null;
}

// Pendentes do mais perto para o mais longe; distância desconhecida
// vai por último. Estável: empate mantém a ordem de chegada.
// Lista que não é array vale vazia (string iterava caractere a
// caractere como pendente, objeto lançava) e buraco esparso não é
// pendente (não inventa item undefined no fim da fila); distância
// de cada item é fotografada uma vez — getter hostil vale
// desconhecida sem derrubar a fila e mutante não inverte a ordem
// no comparador.
export function ordenarPorDistancia(itens) {
  if (listaLegivel(itens) !== true) return [];
  const total = comprimentoLista(itens);
  if (total === null) return [];
  const fotografados = [];
  for (let i = 0; i < total; i++) {
    // Buraco esparso não é pendente; índice ilegível vale ausente,
    // sem derrubar o pendente são ao lado (filter/for-of crus
    // lançavam nos dois).
    let presente = false, item;
    try { presente = i in itens; if (presente) item = itens[i]; }
    catch { continue; }
    if (!presente) continue;
    const distanciaM = campoProtegido(item, 'distanciaM');
    fotografados.push({ item, i,
      distancia: distanciaValida(distanciaM) ? distanciaM : Infinity });
  }
  return fotografados
    .sort((a, b) => a.distancia - b.distancia || a.i - b.i)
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
  return distanciaJaneladoM - distanciaPendenteM >
    orcamentoEfetivo(orcamento).histereseTrocaM;
}
