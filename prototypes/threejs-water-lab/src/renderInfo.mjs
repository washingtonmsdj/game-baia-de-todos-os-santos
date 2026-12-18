// Bay of All Saints — render info por frame (núcleo puro, sem three).
//
// Problema medido no perfil de draw calls no spawn: o snapshot lia
// renderer.info.render ao vivo e reportava 667 calls / 988.626
// triângulos, ~2x o passe estimado por frustum (334 calls /
// 494.375 tri) e mais triângulos que a cena inteira carregada
// (517.400). Leitura ao vivo de um acumulador não é medida de um
// frame: com autoReset ligado, um passe extra dentro do frame
// (reflexo da água em onBeforeRender) reseta o contador no meio;
// sem reset manual, o valor pode somar mais de um passe/frame.
//
// Correção: o main desliga info.autoReset, reseta explicitamente
// antes do render principal e captura o contador logo depois.
// O snapshot expõe essa captura (último frame completo), nunca o
// acumulador ao vivo. Passe de reflexo dentro do frame entra na
// conta, porque é custo real do frame; passe fora do animate não
// contamina a medida.

// Leitura protegida, uma vez por campo (mesma régua dos núcleos
// de performance irmãos): getter hostil/proxy revogado vale
// ausente, sem derrubar o frame nem apagar o campo são ao lado —
// beginFrame/endFrame rodam inline no animate do main, e lançar
// ali matava o loop inteiro, não só a medida.
const lerCampo = (objeto, campo) => {
  try { return objeto?.[campo]; } catch { return undefined; }
};
// Contador do WebGLInfo é inteiro >= 0: texto/NaN/negativo/
// fracionário/BigInt crus vazavam p/ o snapshot (BigInt quebrava
// até o JSON.stringify do diagnóstico) fingindo medida. Fora do
// contrato vale 0, o mesmo declarado p/ campo ausente.
// Teto de sanidade por campo (mesma régua do DOMINIO_TETO do
// orçamento de runtime: calls 1e6, triângulos 1e9): contador
// finito absurdo (1e308 de snapshot corrompido) passava no
// "inteiro >= 0" e o snapshot declarava a medida impossível —
// smoke de calls>0 aprovava e o gate ecoava o absurdo como
// callsMax. Acima do teto vale 0 declarado (fail-closed: nada
// desenhado reprova nomeado), nunca o absurdo fingindo medida.
// É sanidade do dado, não teto de qualidade: os tetos são
// ordens de magnitude acima de qualquer frame real em qualquer
// tier/hardware — GTX 750 é piso, não teto.
const TETO_CONTAGEM = {
  calls: 1_000_000,
  triangles: 1_000_000_000,
  points: 1_000_000_000,
  lines: 1_000_000_000,
  geometries: 1_000_000,
  textures: 1_000_000,
  programs: 1_000_000,
};
const contagem = (valor, teto) => (
  Number.isInteger(valor) && valor >= 0 && valor <= teto ? valor : 0
);

export function createRenderInfoTracker() {
  let last = {
    calls: 0, triangles: 0, points: 0, lines: 0,
    geometries: 0, textures: 0, programs: null,
    frame: 0, source: 'sem-frame-ainda',
  };
  return {
    // Chamar imediatamente antes do renderer.render principal.
    beginFrame(info) {
      if (!info) return;
      // Escrita/reset ilegíveis (info congelado, setter/getter
      // hostil, reset que lança) valem sem aquele passo: o são ao
      // lado segue (autoReset hostil não impede o reset) e o
      // animate não morre por causa da medida.
      try { info.autoReset = false; } catch { /* sem escrita declarada */ }
      const reset = lerCampo(info, 'reset');
      if (typeof reset === 'function') {
        try { reset.call(info); } catch { /* sem reset declarado */ }
      }
    },
    // Chamar imediatamente depois do render principal: congela o
    // contador daquele frame para o snapshot/HUD/gate.
    endFrame(info) {
      // Sem info objeto não houve frame medido: declarar
      // 'ultimo-frame-reset-manual' com zeros inventava frame e,
      // pior, apagava a captura real anterior (334 calls viravam
      // 0 no snapshot/gate). Vale o vigente, como beginFrame sem
      // info já fazia. Info objeto ilegível por inteiro (proxy
      // revogado: toda leitura lança) é o mesmo caso; campo
      // hostil isolado degrada só ele, são ao lado segue contando.
      if (!info || typeof info !== 'object') return { ...last };
      const tentativa = (campo) => {
        try { return { ok: true, valor: info[campo] }; }
        catch { return { ok: false, valor: undefined }; }
      };
      const renderT = tentativa('render');
      const memoryT = tentativa('memory');
      const programsT = tentativa('programs');
      if (!renderT.ok && !memoryT.ok && !programsT.ok) return { ...last };
      const render = renderT.valor;
      const memory = memoryT.valor;
      const programs = programsT.valor;
      // Array.isArray/length de proxy revogado ou hostil lançam:
      // ilegível vale null declarado, como programs ausente.
      let totalPrograms = null;
      try {
        if (Array.isArray(programs)) {
          const total = lerCampo(programs, 'length');
          totalPrograms = Number.isInteger(total) && total >= 0
            && total <= TETO_CONTAGEM.programs ? total : null;
        }
      } catch { totalPrograms = null; }
      last = {
        calls: contagem(lerCampo(render, 'calls'), TETO_CONTAGEM.calls),
        triangles: contagem(lerCampo(render, 'triangles'), TETO_CONTAGEM.triangles),
        points: contagem(lerCampo(render, 'points'), TETO_CONTAGEM.points),
        lines: contagem(lerCampo(render, 'lines'), TETO_CONTAGEM.lines),
        geometries: contagem(lerCampo(memory, 'geometries'), TETO_CONTAGEM.geometries),
        textures: contagem(lerCampo(memory, 'textures'), TETO_CONTAGEM.textures),
        programs: totalPrograms,
        frame: last.frame + 1,
        source: 'ultimo-frame-reset-manual',
      };
      return { ...last };
    },
    snapshot() {
      return { ...last };
    },
  };
}
