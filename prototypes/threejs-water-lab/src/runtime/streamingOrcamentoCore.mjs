// Bay of All Saints — orçamento de streaming (crítico N5, prep-9 §6).
//
// Núcleo puro, engine-neutro: tetos declarados do streaming de ruas/costa
// e avaliação fail-closed de uma medição. Sem medição não há "provado":
// campo ausente/null = falha nomeada, nunca zero silencioso. Tetos são os
// da prep-9 §6 (aceite do streaming, não a régua final do produto — essa é
// scripts/orcamento-runtime-core.mjs, nº 15; este núcleo alimenta o bench
// com bytesBoot/draws/hitch medidos). Nada aqui aprova candidata.

// Cada teto congelado: o freeze raso do orçamento deixava os
// objetos de teto mutáveis — importador afrouxando
// bytesBootCostaMax.valor p/ 1e308 aprovava boot de costa de
// 999 MB em silêncio (mesma régua do ORCAMENTO_V1, freeze fundo).
const teto = (valor, origem, calibrado = false) =>
  Object.freeze({ valor, origem, calibrado });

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

// Campo lido uma única vez, protegido: getter que lança derrubava a
// avaliação em vez de reprovar nomeado, e getter mutante do teto
// validava um valor (0 calibrado) e comparava com outro enorme —
// estouro real saía ok:true. Ilegível vale ausente; a fotografia
// validada é o valor comparado/publicado.
const ILEGIVEL = Symbol('campo-ilegivel');
const lerCampo = (obj, campo) => {
  try { return obj?.[campo]; } catch { return ILEGIVEL; }
};
const campo = (obj, nome) => {
  const v = lerCampo(obj, nome);
  return v === ILEGIVEL ? undefined : v;
};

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
  // Orçamento malformado não aprova: teto NaN fazia toda comparação
  // dar falso e medição estourada saía ok:true mesmo calibrado;
  // orçamento null/{} lançava TypeError em vez de reprovar nomeado.
  // Teto válido é o que teto() produz: valor no domínio físico do
  // campo, origem declarada e calibrado booleano de verdade
  // ('false' truthy promovia aviso a falha; 'true' string
  // rebaixaria o inverso). Domínios generosos p/ cidade maior e
  // qualquer tier de qualidade (mesma régua do orçamento de
  // runtime: bytes <= 1e12, calls <= 1e6, ms <= 10000; redução é
  // fração 0..1) — teto 1e308 calibrado anulava o gate e aprovava
  // boot/residentes de ~999 GB, 1e9 draws extras e montagem de
  // 1e9 ms em silêncio. Fotografia de leitura única: teto mutante
  // não valida um valor e compara com outro; campo ilegível
  // reprova como teto inválido.
  const DOMINIO_TETO = {
    reducaoBytesBootRuasMin: 1,
    bytesBootCostaMax: 1e12,
    bytesResidentesRuasMax: 1e12,
    bytesResidentesCostaMax: 1e12,
    drawsExtrasRuasMax: 1_000_000,
    drawsExtrasCostaMax: 1_000_000,
    montagemMsP95Max: 10_000,
  };
  const fotografarTeto = (nome) => {
    const t = campo(orcamento, nome);
    if (!t || typeof t !== 'object') return null;
    const origem = campo(t, 'origem');
    return {
      nome,
      valor: campo(t, 'valor'),
      // Teto de 160 no texto ecoado (mesma régua do
      // orcamento-runtime-core): origem de 1 MB saía crua na
      // falha/aviso e inchava o veredito serializado inteiro
      // (sonda: falha de 1.000.035 caracteres). Origem real
      // ('prep-9 §6/D-9.2...') é curta e segue exata; acima do
      // teto trunca só o eco, sem mudar a decisão — sanidade do
      // diagnóstico, não teto de qualidade (GTX 750 é piso).
      // Não-texto segue cru p/ o tetoValido reprovar nomeado.
      origem: typeof origem === 'string' ? origem.slice(0, 160) : origem,
      calibrado: campo(t, 'calibrado'),
    };
  };
  const tetoValido = (t) => Boolean(t &&
    finito(t.valor) && t.valor >= 0 &&
    t.valor <= DOMINIO_TETO[t.nome] &&
    typeof t.origem === 'string' && t.origem.length > 0 &&
    typeof t.calibrado === 'boolean');

  // Bytes/montagem negativos são medição impossível, não "abaixo do
  // teto": sem esta guarda, -5 bytes passava no orçamento. Só
  // drawsExtras pode ser negativo (streaming com menos draws que o
  // pré-streaming é ganho real) — mas é diferença de contagens, e
  // bytes também são contagem: fracionário nos dois é impossível:
  // fracionário ou abaixo de -1e6 (mesmo domínio físico do teto de
  // draws, generoso p/ cidade maior/qualquer tier) é medição
  // impossível, não ganho. Sem o piso, drawsExtras -1e308 aprovava
  // ok:true em silêncio, pois na direção 'max' ele nunca estoura.
  const conferir = (rotulo, valor, t, direcao,
    { naoNegativo = true, contagem = false, minExclusivo = false } = {}) => {
    if (!finito(valor)) { falhas.push(`${rotulo}: sem medição (ausente/null)`); return; }
    if (naoNegativo && valor < 0) { falhas.push(`${rotulo}: medição negativa impossível (${valor})`); return; }
    // Bytes zerados são nada carregado/residente, não medição
    // perfeita (mesma régua do calls/boot/chunk zerados do
    // orçamento de runtime): zero passa em todo teto "max" e a
    // medição vazia aprovava ok:true. drawsExtras/montagemMsP95
    // zerados seguem legítimos (sem draws extras, montagem
    // sub-ms) — só bytes exigem > 0, em qualquer tier/hardware.
    if (minExclusivo && valor === 0) {
      falhas.push(`${rotulo}: medição impossível (0)`); return;
    }
    if (!tetoValido(t)) { falhas.push(`${rotulo}: teto inválido no orçamento`); return; }
    if (contagem && (!Number.isInteger(valor) || valor < -DOMINIO_TETO[t.nome])) {
      falhas.push(`${rotulo}: medição impossível (${valor})`); return;
    }
    // Domínio físico também p/ a medição (mesma régua da faixa do
    // orçamento de runtime): teto já tinha domínio, mas medição
    // 1e308 em bytes/ms/draws só estourava teto não calibrado e
    // saía ok:true com avisos — snapshot corrompido fingindo
    // medição de aceite. Acima do domínio reprova nomeado nos
    // dois modos de calibração; são acima do teto segue
    // aviso/falha conforme calibração, como antes. Domínios
    // generosos p/ cidade maior/qualquer tier (GTX 750 é piso,
    // não teto): é sanidade do dado, não teto de qualidade novo.
    if (direcao === 'max' && valor > DOMINIO_TETO[t.nome]) {
      falhas.push(`${rotulo}: medição impossível (${valor})`); return;
    }
    const estourou = direcao === 'max' ? valor > t.valor : valor < t.valor;
    if (!estourou) return;
    const msg = `${rotulo}: ${valor} ${direcao === 'max' ? '>' : '<'} teto ${t.valor} (${t.origem})`;
    if (t.calibrado) falhas.push(msg);
    else avisos.push(`${msg} — teto não calibrado, aviso até a 1ª medição de aceite`);
  };

  // Medição fotografada campo a campo: campo ilegível vale sem
  // medição (reprova nomeado), são ao lado segue valendo; mutante
  // não valida um bytesBoot e divide outro.
  const ruasCru = campo(medicao, 'ruas');
  const ruas = {
    bytesBoot: campo(ruasCru, 'bytesBoot'),
    bytesBootBaseline: campo(ruasCru, 'bytesBootBaseline'),
    bytesResidentes: campo(ruasCru, 'bytesResidentes'),
    drawsExtras: campo(ruasCru, 'drawsExtras'),
    montagemMsP95: campo(ruasCru, 'montagemMsP95'),
  };
  if (finito(ruas.bytesBoot) && ruas.bytesBoot >= 0 && finito(ruas.bytesBootBaseline) && ruas.bytesBootBaseline > 0) {
    // Bytes do boot/baseline também têm domínio físico (1e12,
    // mesma régua dos residentes): 1e308/1e308 gerava redução 0
    // "medida" e baseline minúsculo transbordava a razão p/
    // -Infinity — medição impossível reprova nomeada, não vira
    // redução fingida nem "sem medição".
    const reducao = 1 - ruas.bytesBoot / ruas.bytesBootBaseline;
    // bytesBoot 0 é boot sem nada baixado: redução de 100%
    // fingida, mesma régua dos bytes zerados do conferir.
    if (ruas.bytesBoot === 0
        || ruas.bytesBoot > 1e12 || ruas.bytesBootBaseline > 1e12 || !finito(reducao)
        || !Number.isInteger(ruas.bytesBoot) || !Number.isInteger(ruas.bytesBootBaseline)) {
      falhas.push(`ruas bytesBoot/baseline: medição impossível (${ruas.bytesBoot}/${ruas.bytesBootBaseline})`);
    } else {
      // Redução negativa é medição legítima (boot pior que o baseline),
      // não impossível: os bytes já foram validados >= 0 acima. Sem
      // naoNegativo:false, ela virava falha dura mesmo com teto não
      // calibrado, enquanto redução 0 (igualmente abaixo do teto) era
      // só aviso — pior medição, tratamento incoerente.
      conferir('ruas redução bytesBoot', reducao,
        fotografarTeto('reducaoBytesBootRuasMin'), 'min', { naoNegativo: false });
    }
  } else {
    falhas.push('ruas bytesBoot/baseline: sem medição (ausente/null)');
  }
  conferir('ruas bytesResidentes', ruas.bytesResidentes, fotografarTeto('bytesResidentesRuasMax'), 'max', { contagem: true, minExclusivo: true });
  conferir('ruas drawsExtras', ruas.drawsExtras, fotografarTeto('drawsExtrasRuasMax'), 'max', { naoNegativo: false, contagem: true });
  conferir('ruas montagemMsP95', ruas.montagemMsP95, fotografarTeto('montagemMsP95Max'), 'max');

  const costaCru = campo(medicao, 'costa');
  const costa = {
    bytesBoot: campo(costaCru, 'bytesBoot'),
    bytesResidentes: campo(costaCru, 'bytesResidentes'),
    drawsExtras: campo(costaCru, 'drawsExtras'),
    montagemMsP95: campo(costaCru, 'montagemMsP95'),
  };
  conferir('costa bytesBoot', costa.bytesBoot, fotografarTeto('bytesBootCostaMax'), 'max', { contagem: true, minExclusivo: true });
  conferir('costa bytesResidentes', costa.bytesResidentes, fotografarTeto('bytesResidentesCostaMax'), 'max', { contagem: true, minExclusivo: true });
  conferir('costa drawsExtras', costa.drawsExtras, fotografarTeto('drawsExtrasCostaMax'), 'max', { naoNegativo: false, contagem: true });
  conferir('costa montagemMsP95', costa.montagemMsP95, fotografarTeto('montagemMsP95Max'), 'max');

  return { ok: falhas.length === 0, falhas, avisos, approved: false };
}

// Extrai a medição dos stats vivos (controlador de setores + resumos),
// sem inventar: o que o stats não tem vira null e reprova nomeado.
// drawsExtras só existe com medição de vista no PC — quem mede injeta.
export function medicaoDeStats(opcoes = {}) {
  // Opções null = padrão declarado (sem stats = medição null que
  // reprova nomeada na avaliação), nunca TypeError na desestruturação.
  // Leitura protegida campo a campo, uma única vez: getter hostil
  // vale ausente (null que reprova nomeado), são ao lado segue
  // valendo; mutante não publica valor diverso do lido.
  const ruas = campo(opcoes, 'ruas');
  const costa = campo(opcoes, 'costa');
  const drawsExtras = campo(opcoes, 'drawsExtras');
  const de = (lado) => {
    const st = campo(lado, 'stats');
    const resumo = campo(lado, 'resumo');
    const boot = campo(st, 'boot');
    const montagem = campo(st, 'montagemMs');
    return {
      bytesBoot: campo(resumo, 'bytesBoot') ??
        campo(boot, 'bytesBaixadosTotal') ?? null,
      bytesResidentes: campo(st, 'bytesResidentes') ?? null,
      montagemMsP95: campo(montagem, 'p95') ?? null,
      bytesBootBaseline: campo(resumo, 'bytesBootBaseline') ?? null,
    };
  };
  const ruasMed = de(ruas);
  const costaMed = de(costa);
  return {
    ruas: { bytesBoot: ruasMed.bytesBoot,
      bytesResidentes: ruasMed.bytesResidentes,
      montagemMsP95: ruasMed.montagemMsP95,
      bytesBootBaseline: ruasMed.bytesBootBaseline,
      drawsExtras: campo(drawsExtras, 'ruas') ?? null },
    costa: { bytesBoot: costaMed.bytesBoot,
      bytesResidentes: costaMed.bytesResidentes,
      montagemMsP95: costaMed.montagemMsP95,
      drawsExtras: campo(drawsExtras, 'costa') ?? null },
  };
}
