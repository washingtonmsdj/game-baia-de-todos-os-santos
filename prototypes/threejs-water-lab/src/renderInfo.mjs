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

export function createRenderInfoTracker() {
  let last = {
    calls: 0, triangles: 0, points: 0, lines: 0,
    geometries: 0, textures: 0, programs: null,
    frame: 0, source: 'sem-frame-ainda',
  };
  return {
    // Chamar imediatamente antes do renderer.render principal.
    beginFrame(info) {
      if (info) {
        info.autoReset = false;
        if (typeof info.reset === 'function') info.reset();
      }
    },
    // Chamar imediatamente depois do render principal: congela o
    // contador daquele frame para o snapshot/HUD/gate.
    endFrame(info) {
      const render = info?.render ?? {};
      const memory = info?.memory ?? {};
      last = {
        calls: render.calls ?? 0,
        triangles: render.triangles ?? 0,
        points: render.points ?? 0,
        lines: render.lines ?? 0,
        geometries: memory.geometries ?? 0,
        textures: memory.textures ?? 0,
        programs: Array.isArray(info?.programs) ? info.programs.length : null,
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
