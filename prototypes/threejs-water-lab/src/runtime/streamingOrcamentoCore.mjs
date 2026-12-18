// Bay of All Saints — orçamento de streaming (crítico N5, prep-9 §6).
//
// Núcleo puro, engine-neutro: tetos declarados do streaming de ruas/costa
// e avaliação fail-closed de uma medição. Sem medição não há "provado":
// campo ausente/null = falha nomeada, nunca zero silencioso. Tetos são os
// da prep-9 §6 (aceite do streaming, não a régua final do produto — essa é
// scripts/orcamento-runtime-core.mjs, nº 15; este núcleo alimenta o bench
// com bytesBoot/draws/hitch medidos). Nada aqui aprova candidata.

const teto = (valor, origem, calibrado = false) => ({ valor, origem, calibrado });

export const ORCAMENTO_STREAMING = Object.freeze({
  schema: 'boas/streaming-budget-v1',
  approved: false,
  // Ruas: boot (manifesto+global+setores do raio+clip) com redução ≥50%
  // vs. baseline pré-streaming declarado na medição (~45 MB ruas+clip).
  reducaoBytesBootRuasMin: teto(0.5, 'prep-9 §6'),
  // Costa: régua D-9.2 — download total declarado por colisão residente
  // (~900 KB); fora da redução, dentro do teto absoluto registrado.
  bytesBootCostaMax: teto(1_200_000, 'prep-9 §6/D-9.2 (~915 KB + margem)'),
  bytesResidentesRuasMax: teto(18_000_000, 'prep-9 §6'),
  bytesResidentesCostaMax: teto(1_000_000, 'prep-9 §6 (visual residente)'),
  drawsExtrasRuasMax: teto(35, 'prep-9 §6 (passe principal, vs. pré-streaming)'),
  drawsExtrasCostaMax: teto(10, 'prep-9 §6 (passe principal, vs. pré-streaming)'),
  // Hitch: montagem síncrona visual+colisão por setor (fetch fora, R5).
  montagemMsP95Max: teto(8, 'prep-9 §6 (acima disso, fatiar montagem)'),
});

const finito = (v) => typeof v === 'number' && Number.isFinite(v);

// medicao: {
//   ruas:  { bytesBoot, bytesBootBaseline, bytesResidentes,
//            drawsExtras, montagemMsP95 },
//   costa: { bytesBoot, bytesResidentes, drawsExtras, montagemMsP95 },
// }
// drawsExtras = draws com streaming − draws pré-streaming na mesma vista,
// medidos no PC (gate D6); na VM/headless ficam null e a avaliação
// reprova nomeando o que falta — medir antes de ligar sombra/wake (N5).
export function avaliarOrcamentoStreaming(medicao, orcamento = ORCAMENTO_STREAMING) {
  const falhas = [];
  const avisos = [];
  const m = medicao ?? {};
  // Orçamento malformado não aprova: teto NaN fazia toda comparação
  // dar falso e medição estourada saía ok:true mesmo calibrado;
  // orçamento null/{} lançava TypeError em vez de reprovar nomeado.
  // Teto válido é o que teto() produz: valor finito >= 0, origem
  // declarada e calibrado booleano de verdade ('false' truthy
  // promovia aviso a falha; 'true' string rebaixaria o inverso).
  const orc = orcamento && typeof orcamento === 'object' ? orcamento : {};
  const tetoValido = (t) => Boolean(t && typeof t === 'object' &&
    finito(t.valor) && t.valor >= 0 &&
    typeof t.origem === 'string' && t.origem.length > 0 &&
    typeof t.calibrado === 'boolean');

  // Bytes/montagem negativos são medição impossível, não "abaixo do
  // teto": sem esta guarda, -5 bytes passava no orçamento. Só
  // drawsExtras pode ser negativo (streaming com menos draws que o
  // pré-streaming é ganho real).
  const conferir = (rotulo, valor, t, direcao, { naoNegativo = true } = {}) => {
    if (!finito(valor)) { falhas.push(`${rotulo}: sem medição (ausente/null)`); return; }
    if (naoNegativo && valor < 0) { falhas.push(`${rotulo}: medição negativa impossível (${valor})`); return; }
    if (!tetoValido(t)) { falhas.push(`${rotulo}: teto inválido no orçamento`); return; }
    const estourou = direcao === 'max' ? valor > t.valor : valor < t.valor;
    if (!estourou) return;
    const msg = `${rotulo}: ${valor} ${direcao === 'max' ? '>' : '<'} teto ${t.valor} (${t.origem})`;
    if (t.calibrado) falhas.push(msg);
    else avisos.push(`${msg} — teto não calibrado, aviso até a 1ª medição de aceite`);
  };

  const ruas = m.ruas ?? {};
  if (finito(ruas.bytesBoot) && ruas.bytesBoot >= 0 && finito(ruas.bytesBootBaseline) && ruas.bytesBootBaseline > 0) {
    // Redução negativa é medição legítima (boot pior que o baseline),
    // não impossível: os bytes já foram validados >= 0 acima. Sem
    // naoNegativo:false, ela virava falha dura mesmo com teto não
    // calibrado, enquanto redução 0 (igualmente abaixo do teto) era
    // só aviso — pior medição, tratamento incoerente.
    conferir('ruas redução bytesBoot', 1 - ruas.bytesBoot / ruas.bytesBootBaseline,
      orc.reducaoBytesBootRuasMin, 'min', { naoNegativo: false });
  } else {
    falhas.push('ruas bytesBoot/baseline: sem medição (ausente/null)');
  }
  conferir('ruas bytesResidentes', ruas.bytesResidentes, orc.bytesResidentesRuasMax, 'max');
  conferir('ruas drawsExtras', ruas.drawsExtras, orc.drawsExtrasRuasMax, 'max', { naoNegativo: false });
  conferir('ruas montagemMsP95', ruas.montagemMsP95, orc.montagemMsP95Max, 'max');

  const costa = m.costa ?? {};
  conferir('costa bytesBoot', costa.bytesBoot, orc.bytesBootCostaMax, 'max');
  conferir('costa bytesResidentes', costa.bytesResidentes, orc.bytesResidentesCostaMax, 'max');
  conferir('costa drawsExtras', costa.drawsExtras, orc.drawsExtrasCostaMax, 'max', { naoNegativo: false });
  conferir('costa montagemMsP95', costa.montagemMsP95, orc.montagemMsP95Max, 'max');

  return { ok: falhas.length === 0, falhas, avisos, approved: false };
}

// Extrai a medição dos stats vivos (controlador de setores + resumos),
// sem inventar: o que o stats não tem vira null e reprova nomeado.
// drawsExtras só existe com medição de vista no PC — quem mede injeta.
export function medicaoDeStats(opcoes = {}) {
  // Opções null = padrão declarado (sem stats = medição null que
  // reprova nomeada na avaliação), nunca TypeError na desestruturação.
  const { ruas = null, costa = null, drawsExtras: drawsCru = {} } = opcoes ?? {};
  const drawsExtras = drawsCru ?? {};
  const de = (st, resumo) => ({
    bytesBoot: resumo?.bytesBoot ?? st?.boot?.bytesBaixadosTotal ?? null,
    bytesResidentes: st?.bytesResidentes ?? null,
    montagemMsP95: st?.montagemMs?.p95 ?? null,
  });
  return {
    ruas: { ...de(ruas?.stats, ruas?.resumo),
      bytesBootBaseline: ruas?.resumo?.bytesBootBaseline ?? null,
      drawsExtras: drawsExtras.ruas ?? null },
    costa: { ...de(costa?.stats, costa?.resumo),
      drawsExtras: drawsExtras.costa ?? null },
  };
}
