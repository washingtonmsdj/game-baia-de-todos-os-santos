// Teste céu item 8: tiers de qualidade (oitavas nuvem, PMREM
// on/off+tamanho, mapaSombra declarado) na régua única do
// adaptativo. Headless, PMREM injetado.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { TIERS_CEU, tierCeu, createAdaptiveQuality } from '../src/qualidadeAdaptativa.js';
import { gerarRuidoNuvem } from '../src/ceu-core.mjs';
import { criarCeuThree } from '../src/ceu-three.mjs';

let passou = 0;
const check = (nome, fn) => { fn(); passou += 1; console.log(`ok ${passou} - ${nome}`); };

check('tabela de tiers monotônica e congelada', () => {
  assert.ok(Object.isFrozen(TIERS_CEU) && Object.isFrozen(TIERS_CEU.alta));
  assert.ok(TIERS_CEU.alta.oitavasNuvem > TIERS_CEU['media-alta'].oitavasNuvem);
  assert.ok(TIERS_CEU['media-alta'].oitavasNuvem > TIERS_CEU.media.oitavasNuvem);
  assert.equal(TIERS_CEU.media.pmrem, false);
  assert.ok(TIERS_CEU.alta.mapaSombra > TIERS_CEU.media.mapaSombra);
  assert.equal(tierCeu(2).nivel, 'media');
  assert.equal(tierCeu('inexistente').nivel, 'alta');
});

check('adaptativo expõe tierCeu do nível no snapshot', () => {
  const q = createAdaptiveQuality({ targetFps: 30 });
  assert.equal(q.snapshot().tierCeu.nivel, 'alta');
  assert.equal(q.tierCeu().pmrem, true);
});

check('gerarRuidoNuvem oitavas muda textura; padrão 4 intacto', () => {
  const padrao = gerarRuidoNuvem({ tamanho: 64 });
  const explicito = gerarRuidoNuvem({ tamanho: 64, oitavas: 4 });
  const baixo = gerarRuidoNuvem({ tamanho: 64, oitavas: 2 });
  assert.deepEqual([...padrao.dados], [...explicito.dados]);
  assert.notDeepEqual([...padrao.dados], [...baixo.dados]);
});

function montar(opcoes = {}) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(68, 16 / 9, 0.08, 1100);
  const tamanhos = [];
  const criarPMREM = () => ({
    fromScene: (cena, sigma, near, far, { size }) => {
      tamanhos.push(size);
      return { texture: new THREE.Texture(), dispose() {} };
    },
    dispose() {},
  });
  const ceu = criarCeuThree({ scene, camera, renderer: { toneMappingExposure: 1 }, criarPMREM, ...opcoes });
  return { scene, ceu, tamanhos };
}

check('aplicarTierCeu media desliga PMREM e corta ruído', () => {
  const { scene, ceu } = montar();
  assert.equal(ceu.snapshot().ibl.ativo, true);
  const r = ceu.aplicarTierCeu(TIERS_CEU.media);
  assert.equal(r.mapaSombra, 512);
  assert.equal(ceu.snapshot().ibl.ativo, false);
  assert.equal(ceu.snapshot().ibl.habilitado, false);
  assert.equal(scene.environment, null);
  assert.equal(ceu.snapshot().tier.ruido.tamanho, 128);
  assert.equal(ceu.snapshot().tier.ruido.oitavas, 2);
  assert.equal(ceu.snapshot().nuvens.texturaRuido, 128);
});

check('subir tier religa PMREM no tamanho do tier', () => {
  const { ceu, tamanhos } = montar({ tier: TIERS_CEU.media });
  assert.equal(ceu.snapshot().ibl.habilitado, false);
  assert.equal(ceu.snapshot().tier.nivel, 'media');
  ceu.aplicarTierCeu(TIERS_CEU['media-alta']);
  assert.equal(ceu.snapshot().ibl.ativo, true);
  assert.equal(tamanhos.at(-1), 128);
  ceu.aplicarTierCeu(TIERS_CEU.alta);
  assert.equal(tamanhos.at(-1), 256);
  assert.equal(ceu.snapshot().nuvens.texturaRuido, 256);
});

check('opt-out ?ibl=0 sobrevive ao tier; dispose é terminal', () => {
  const { scene, ceu, tamanhos } = montar({ ibl: false });
  ceu.aplicarTierCeu(TIERS_CEU.alta); // main aplica tier logo após criar
  assert.equal(ceu.snapshot().ibl.permitido, false);
  assert.equal(ceu.snapshot().ibl.habilitado, false);
  assert.equal(ceu.snapshot().ibl.ativo, false);
  assert.equal(tamanhos.length, 0, 'nenhum PMREM gerado contra o opt-out');
  assert.equal(scene.environment, null);
  // Explícito religa; tier depois modula sem apagar a permissão.
  assert.equal(ceu.definirIBLHabilitado(true), true);
  ceu.aplicarTierCeu(TIERS_CEU.media);
  assert.equal(ceu.snapshot().ibl.ativo, false);
  ceu.aplicarTierCeu(TIERS_CEU.alta);
  assert.equal(ceu.snapshot().ibl.ativo, true);
  // Dispose terminal: céu morto não reescreve fog/clima da cena.
  ceu.dispose();
  const fogAntes = scene.fog?.color.getHex();
  ceu.definirClima('chuva');
  assert.equal(scene.fog?.color.getHex(), fogAntes);
  assert.equal(ceu.snapshot().enabled, false);
  assert.equal(ceu.definirIBLHabilitado(true), false);
});

check('definirIBLHabilitado muda a permissão, não fura o tier media', () => {
  // Criado já em media: religar explícito registra a permissão mas
  // não gera PMREM no nível que existe p/ desligá-lo.
  const { scene, ceu, tamanhos } = montar({ tier: TIERS_CEU.media });
  assert.equal(ceu.definirIBLHabilitado(true), false);
  assert.equal(ceu.snapshot().ibl.permitido, true);
  assert.equal(ceu.snapshot().ibl.habilitado, false);
  assert.equal(ceu.snapshot().ibl.ativo, false);
  assert.equal(tamanhos.length, 0, 'nenhum PMREM gerado no tier media');
  assert.equal(scene.environment, null);
  // Subir o tier religa pela permissão registrada.
  ceu.aplicarTierCeu(TIERS_CEU.alta);
  assert.equal(ceu.snapshot().ibl.ativo, true);
  assert.equal(tamanhos.at(-1), 256);
  // Idem na descida: media desliga e o explícito não religa nela.
  ceu.aplicarTierCeu(TIERS_CEU.media);
  assert.equal(ceu.definirIBLHabilitado(true), false);
  assert.equal(ceu.snapshot().ibl.ativo, false);
  assert.equal(tamanhos.length, 1, 'só o PMREM do tier alta');
});

check('tier forjado/invalido recusado sem envenenar estado', () => {
  const { ceu } = montar();
  ceu.aplicarTierCeu(TIERS_CEU['media-alta']);
  for (const lixo of [{}, { nivel: 'constructor' }, { nivel: 'x', mapaSombra: NaN },
    { nivel: 'media', oitavasNuvem: NaN, tamanhoRuidoNuvem: NaN, mapaSombra: NaN }]) {
    // nivel conhecido vale pela tabela canonica, campos forjados nao
    const r = ceu.aplicarTierCeu(lixo);
    assert.ok(Number.isFinite(r.mapaSombra), `mapaSombra finito p/ ${JSON.stringify(lixo)}`);
    assert.ok(Number.isFinite(ceu.snapshot().tier.ruido.oitavas));
  }
  assert.equal(ceu.snapshot().tier.nivel, 'media');
  assert.equal(ceu.snapshot().tier.mapaSombra, 512);
  assert.equal(ceu.snapshot().tier.ruido.oitavas, 2);
  // Recusa/dispose devolvem fotografia, não o tierAtual vivo:
  // mutar o retorno não pode furar o media (pmrem:false) nem
  // declarar fog/mapa fora da tabela SSOT com uniforme media.
  const recusado = ceu.aplicarTierCeu({ nivel: 'inexistente' });
  recusado.nivel = 'alta';
  recusado.pmrem = true;
  recusado.fogAltura = 99;
  recusado.mapaSombra = 9999;
  assert.equal(ceu.snapshot().tier.nivel, 'media');
  assert.equal(ceu.snapshot().tier.pmrem, false);
  assert.equal(ceu.snapshot().tier.fogAltura, TIERS_CEU.media.fogAltura);
  assert.equal(ceu.snapshot().tier.mapaSombra, 512);
  assert.equal(ceu.snapshot().fog.forcaAltura, TIERS_CEU.media.fogAltura);
  assert.equal(ceu.definirIBLHabilitado(true), false);
  assert.equal(ceu.snapshot().ibl.ativo, false);
  ceu.dispose();
  const morto = ceu.aplicarTierCeu(TIERS_CEU.alta);
  morto.nivel = 'alta';
  morto.mapaSombra = 9999;
  assert.equal(ceu.snapshot().tier.nivel, 'media');
  assert.equal(ceu.snapshot().tier.mapaSombra, 512);
  const invalido = montar({ tier: { nivel: 'inexistente', pmrem: false } });
  assert.equal(invalido.ceu.snapshot().tier, null); // padroes declarados
  assert.equal(invalido.ceu.snapshot().ibl.habilitado, true);
});

check('efeitos Reddit 1-4 escalam por tier (GTX 750 é piso)', () => {
  // Dither cheio em todos (custo ~0, banding pior em resolução
  // baixa); fog de altura/bandas/SSS reduzem sem sumir no media.
  for (const nivel of ['alta', 'media-alta', 'media']) {
    assert.equal(TIERS_CEU[nivel].dither, 1);
    for (const campo of ['fogAltura', 'espumaBandas', 'sssCrista',
      'glitterSol', 'espumaSuperficie', 'causticasRaso']) {
      assert.ok(TIERS_CEU[nivel][campo] > 0 && TIERS_CEU[nivel][campo] <= 1);
    }
  }
  assert.ok(TIERS_CEU.alta.fogAltura > TIERS_CEU.media.fogAltura);
  assert.ok(TIERS_CEU.alta.espumaBandas > TIERS_CEU.media.espumaBandas);
  assert.ok(TIERS_CEU.alta.sssCrista > TIERS_CEU.media.sssCrista);
  assert.ok(TIERS_CEU.alta.glitterSol > TIERS_CEU.media.glitterSol);
  assert.ok(TIERS_CEU.alta.espumaSuperficie > TIERS_CEU.media.espumaSuperficie);
  assert.ok(TIERS_CEU.alta.causticasRaso > TIERS_CEU.media.causticasRaso);
  const { ceu } = montar();
  assert.equal(ceu.snapshot().dither.ativo, true);
  ceu.aplicarTierCeu(TIERS_CEU.media);
  assert.equal(ceu.snapshot().fog.forcaAltura, TIERS_CEU.media.fogAltura);
  assert.equal(ceu.snapshot().dither.forca, 1);
  ceu.aplicarTierCeu(TIERS_CEU.alta);
  assert.equal(ceu.snapshot().fog.forcaAltura, 1);
});

check('criar já no tier media gera o ruído uma vez só, no tamanho do tier', () => {
  // Antes gerava o padrão cheio 256/4 e regenerava 128/2: criar
  // no piso GTX 750 custava mais que no alta. Textura intermediária
  // descartada na criação = geração dupla (contagem determinística,
  // sem depender de relógio).
  let descartes = 0;
  const disposeOriginal = THREE.Texture.prototype.dispose;
  THREE.Texture.prototype.dispose = function () {
    descartes += 1;
    return disposeOriginal.call(this);
  };
  try {
    for (const nivel of ['media', 'media-alta', 'alta']) {
      descartes = 0;
      const { ceu } = montar({ tier: TIERS_CEU[nivel] });
      assert.equal(descartes, 0, nivel);
      assert.equal(ceu.snapshot().tier.ruido.tamanho,
        TIERS_CEU[nivel].tamanhoRuidoNuvem);
      assert.equal(ceu.snapshot().tier.ruido.oitavas,
        TIERS_CEU[nivel].oitavasNuvem);
      assert.equal(ceu.snapshot().nuvens.texturaRuido,
        TIERS_CEU[nivel].tamanhoRuidoNuvem);
      ceu.dispose();
    }
  } finally {
    THREE.Texture.prototype.dispose = disposeOriginal;
  }
  // Nuvens desligadas: nenhuma textura gerada (texturaRuido 0
  // declarado), mas a declaração do ruído acompanha o tier
  // aplicado em vez de seguir no padrão cheio 256/4.
  const semNuvens = montar({ nuvens: false });
  semNuvens.ceu.aplicarTierCeu(TIERS_CEU.media);
  assert.equal(semNuvens.ceu.snapshot().nuvens.texturaRuido, 0);
  assert.deepEqual(semNuvens.ceu.snapshot().tier.ruido,
    { tamanho: 128, oitavas: 2 });
  semNuvens.ceu.dispose();
});

console.log(`test-ceu-tier: ${passou} ok`);
