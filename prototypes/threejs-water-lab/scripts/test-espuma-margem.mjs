// Teste puro (Node, sem three): núcleo + seleção + adaptador.
import assert from 'node:assert/strict';
import {
  CANDIDATE_SHORE_FOAM, foamPattern, sampleShoreFoam,
  shoreFoamIntensity, shoreFoamQuality, validateShoreFoam,
} from '../src/espuma-core.mjs';
import {
  applyShoreFoam, collectFoamMaterials, createShoreFoamController,
  materiaisDesenhados, MATERIAIS_MESH_MAX,
} from '../src/espuma-margem.mjs';

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`ok ${passed} - ${name}`); };

test('candidato valida; dado inválido reprova', () => {
  assert.equal(validateShoreFoam(CANDIDATE_SHORE_FOAM).ok, true);
  assert.equal(CANDIDATE_SHORE_FOAM.approved, false);
  assert.equal(validateShoreFoam({ ...CANDIDATE_SHORE_FOAM, widthM: 99 }).ok, false);
  assert.equal(validateShoreFoam(null).ok, false);
  // Cor esparsa: some() pulava o buraco e o gate aprovava undefined
  // p/ o uniforme do halo.
  assert.equal(validateShoreFoam({ ...CANDIDATE_SHORE_FOAM, color: new Array(3) }).ok, false);
  assert.equal(validateShoreFoam({ ...CANDIDATE_SHORE_FOAM, color: [0.9, , 0.9] }).ok, false);
  // Freeze fundo: color mutável invalidava/mudava a candidata.
  assert.ok(Object.isFrozen(CANDIDATE_SHORE_FOAM.color));
  assert.throws(() => { CANDIDATE_SHORE_FOAM.color[0] = 99; }, TypeError);
  assert.deepEqual([...CANDIDATE_SHORE_FOAM.color], [0.96, 0.99, 1.0]);
});

test('margem espuma, longe/seco/fundo não', () => {
  const shore = shoreFoamIntensity({ distanceToShoreM: 0.3, time: 2 });
  assert.ok(shore > 0.05, `margem=${shore}`);
  assert.equal(shoreFoamIntensity({ distanceToShoreM: 9, time: 2 }), 0);
  assert.equal(shoreFoamIntensity({ depthM: 0, time: 2 }), 0); // seco
  assert.equal(shoreFoamIntensity({ depthM: 4, time: 2 }), 0); // fundo
  assert.equal(shoreFoamIntensity({ time: 2 }), 0); // sem dado, sem inventar
});

test('profundidade rasa serve de proxy da margem', () => {
  assert.ok(shoreFoamIntensity({ depthM: 0.12, time: 2 }) > 0);
  const raso = shoreFoamIntensity({ depthM: 0.1, time: 2 });
  const fundo = shoreFoamIntensity({ depthM: 0.5, time: 2 });
  assert.ok(raso >= fundo);
});

test('pulso viaja: intensidade muda com o tempo', () => {
  const samples = [0, 0.4, 0.8, 1.2, 1.6, 2.0].map((time) =>
    shoreFoamIntensity({ distanceToShoreM: 1.4, time }));
  assert.ok(Math.max(...samples) > Math.min(...samples) + 0.02, samples.join(','));
});

test('noite/submerso/qualidade apagam', () => {
  assert.equal(shoreFoamIntensity({ distanceToShoreM: 0.3, time: 2, sunElevationDeg: -20 }), 0);
  const surface = shoreFoamIntensity({ distanceToShoreM: 0.3, time: 2 });
  const under = shoreFoamIntensity({ distanceToShoreM: 0.3, time: 2, underwaterBlend: 1 });
  assert.ok(under < surface);
  assert.equal(shoreFoamIntensity({ distanceToShoreM: 0.3, time: 2, quality: 'off' }), 0);
  // Regressão: quality herdada do protótipo (dado world.foam_quality
  // sem validação) e sol/blend NaN saíam NaN p/ o uniforme.
  for (const quality of ['constructor', '__proto__', 'toString', 'alta']) {
    assert.equal(shoreFoamIntensity({ distanceToShoreM: 0.3, time: 2, quality }), 0, quality);
  }
  assert.equal(shoreFoamIntensity({ distanceToShoreM: 0.3, time: 2, sunElevationDeg: NaN }), 0);
  assert.equal(shoreFoamIntensity({ distanceToShoreM: 0.3, time: 2, underwaterBlend: NaN }), surface);
  // Blend infinito satura no submerso total (limite da curva), não
  // vale superfície; -infinito/texto seguem superfície declarada.
  assert.equal(shoreFoamIntensity({ distanceToShoreM: 0.3, time: 2, underwaterBlend: Infinity }), under);
  assert.equal(shoreFoamIntensity({ distanceToShoreM: 0.3, time: 2, underwaterBlend: -Infinity }), surface);
  assert.equal(shoreFoamIntensity({ distanceToShoreM: 0.3, time: 2, underwaterBlend: '1' }), surface);
});

test('padrão determinístico 0..1 e amostra coerente', () => {
  assert.equal(foamPattern(10, -20, 1.5), foamPattern(10, -20, 1.5));
  for (const [x, z] of [[0, 0], [100, 50], [-300, 220]]) {
    const p = foamPattern(x, z, 3);
    assert.ok(p >= 0 && p <= 1);
  }
  assert.ok(sampleShoreFoam({ x: 5, z: 5, y: 0.25, time: 2 }) > 0);
  assert.equal(sampleShoreFoam({ x: 5, z: 5, y: 3, time: 2 }), 0); // acima da água
});

const mat = (name, kind = 'isMeshStandardMaterial') => ({ name, [kind]: true, userData: {} });
const mesh = (name, material) => ({ name, material, isMesh: true });
const root = (objects) => ({ traverse: (fn) => objects.forEach(fn) });

test('seleção: só foam/halo do water-core', () => {
  const foam = mat('foam costeiro');
  const halo = mat('halo costeiro', 'isMeshBasicMaterial');
  const surface = mat('water_surface');
  const scene = root([
    mesh('foam visual', foam), mesh('halo', halo),
    mesh('superficie e recorte costeiro', surface),
    mesh('foam shader', { name: 'foam', isShaderMaterial: true, userData: {} }),
  ]);
  const found = collectFoamMaterials(scene, { id: 'water-core', role: 'water-core' });
  assert.deepEqual(new Set(found.materials), new Set([foam, halo]));
  assert.equal(found.meshes, 2);
  assert.equal(collectFoamMaterials(scene, { id: 'g', role: 'ground-core' }).materials.length, 0);
  assert.equal(collectFoamMaterials(scene, { id: 'v', role: 'visual-cell' }).materials.length, 0);
  // Nome corrompido gigante não trava a coleta normalizando por
  // token (sonda: 20 MB = segundos num mesh): busca lê só o
  // prefixo capado — token no prefixo coleta, token só além do
  // teto não prova identidade, são ao lado segue exato.
  const gigante = 'x'.repeat(5_000_000);
  const noPrefixo = collectFoamMaterials(root([
    mesh(`foam ${gigante}`, mat('generico')),
  ]), { id: 'water-core', role: 'water-core' });
  assert.equal(noPrefixo.meshes, 1);
  const alemDoTeto = collectFoamMaterials(root([
    mesh(`${gigante} foam`, mat('generico')),
    mesh('halo', mat('halo costeiro')),
  ]), { id: 'water-core', role: 'water-core' });
  assert.equal(alemDoTeto.meshes, 1);
  assert.equal(alemDoTeto.materials.length, 1);
});

test('seleção: halo que não desenha não conta como cobertura', () => {
  // Regressão: mesh/ancestral invisível, fora da layer 0 ou material
  // invisível/sem cor/transparente opacidade 0 era coletado igual —
  // o runtime cedia a faixa interna da água (syncHaloYield) p/ um
  // halo que não aparece e a espuma sumia dos dois lados.
  const entry = { id: 'water-core', role: 'water-core' };
  const invisiveis = [
    { ...mesh('halo', mat('halo costeiro')), visible: false },
    { ...mesh('halo', mat('halo costeiro')), parent: { visible: false, parent: null } },
    { ...mesh('halo', mat('halo costeiro')), layers: { mask: 4 } },
    mesh('halo', { ...mat('halo costeiro'), visible: false }),
    mesh('halo', { ...mat('halo costeiro'), colorWrite: false }),
    // Falsy declarado idem: renderer testa visible por truthiness
    // e colorMask converte p/ booleano — 0/null/'' não desenham,
    // mas só `=== false` era barrado e o halo contava cobertura.
    mesh('halo', { ...mat('halo costeiro'), visible: 0 }),
    mesh('halo', { ...mat('halo costeiro'), visible: null }),
    mesh('halo', { ...mat('halo costeiro'), visible: '' }),
    mesh('halo', { ...mat('halo costeiro'), colorWrite: 0 }),
    mesh('halo', { ...mat('halo costeiro'), colorWrite: null }),
    mesh('halo', { ...mat('halo costeiro'), colorWrite: '' }),
    mesh('halo', { ...mat('halo costeiro'), transparent: true, opacity: 0 }),
    mesh('halo', { ...mat('halo costeiro'), transparent: true, opacity: NaN }),
    // transparent falsy declarado idem: o renderer só força
    // NoBlending com transparent === false exato — 0/''/null
    // mantêm o blending Normal e o alpha 0 não desenha nada,
    // mas a coleta contava cobertura (mesma régua da fachada).
    mesh('halo', { ...mat('halo costeiro'), transparent: 0, opacity: 0 }),
    mesh('halo', { ...mat('halo costeiro'), transparent: '', opacity: 0 }),
    mesh('halo', { ...mat('halo costeiro'), transparent: null, opacity: 0 }),
    // CustomBlending identidade (fonte zerada + destino
    // unitário, Add/Max/ReverseSubtract) devolve o fundo
    // intacto p/ qualquer opacidade — idem.
    mesh('halo', { ...mat('halo costeiro'), opacity: 0.5, blending: 5, blendSrc: 200, blendDst: 201, blendEquation: 100 }),
    mesh('halo', { ...mat('halo costeiro'), opacity: 0, blending: 5, blendSrc: 204, blendDst: 205, blendEquation: 104 }),
    mesh('halo', { ...mat('halo costeiro'), opacity: 0.5, blending: 5, blendSrc: 213, blendAlpha: 0, blendDst: 214, blendEquation: 102 }),
    mesh('halo', { ...mat('halo costeiro'), opacity: 0.5, blending: 5, blendSrc: 211, blendColor: { r: 0, g: 0, b: 0 }, blendDst: 201, blendEquation: 100 }),
    mesh('halo', { ...mat('halo costeiro'), depthFunc: 0 }), // NeverDepth
    mesh('halo', { ...mat('halo costeiro'), depthFunc: 0, depthTest: true }),
    // Stencil ligado que nunca passa e alphaHash com opacidade ~0
    // descartam todo fragmento no renderer — coletados, o runtime
    // cedia a faixa p/ halo ausente (mesma régua da fachada).
    mesh('halo', { ...mat('halo costeiro'), stencilWrite: true, stencilFunc: 512 }),
    mesh('halo', { ...mat('halo costeiro'), stencilWrite: true, stencilFunc: 513, stencilFuncMask: 0 }),
    mesh('halo', { ...mat('halo costeiro'), stencilWrite: true, stencilFunc: 516, stencilFuncMask: 0 }),
    mesh('halo', { ...mat('halo costeiro'), stencilWrite: true, stencilFunc: 517, stencilFuncMask: 0 }),
    // Máscara/ref efetivos do gl.stencilFunc (mesma régua da
    // fachada): máscara declarada sem bit útil (ToUint32/8 bits)
    // e ref no extremo que nunca passa também descartam tudo —
    // só conferir máscara `=== 0` coletava o halo invisível.
    mesh('halo', { ...mat('halo costeiro'), stencilWrite: true, stencilFunc: 513, stencilFuncMask: 0.5, stencilRef: 0 }),
    mesh('halo', { ...mat('halo costeiro'), stencilWrite: true, stencilFunc: 513, stencilFuncMask: '0', stencilRef: 0 }),
    mesh('halo', { ...mat('halo costeiro'), stencilWrite: true, stencilFunc: 516, stencilFuncMask: NaN, stencilRef: 0 }),
    mesh('halo', { ...mat('halo costeiro'), stencilWrite: true, stencilFunc: 517, stencilFuncMask: null, stencilRef: 0 }),
    mesh('halo', { ...mat('halo costeiro'), stencilWrite: true, stencilFunc: 517, stencilFuncMask: 2 ** 32, stencilRef: 0 }),
    mesh('halo', { ...mat('halo costeiro'), stencilWrite: true, stencilFunc: 517, stencilFuncMask: 0x100, stencilRef: 0xff }),
    mesh('halo', { ...mat('halo costeiro'), stencilWrite: true, stencilFunc: 516, stencilFuncMask: 0xff, stencilRef: 0 }),
    mesh('halo', { ...mat('halo costeiro'), stencilWrite: true, stencilFunc: 516, stencilFuncMask: 0x0f, stencilRef: 0xf0 }),
    mesh('halo', { ...mat('halo costeiro'), stencilWrite: true, stencilFunc: 513, stencilFuncMask: 0xff, stencilRef: 0xff }),
    mesh('halo', { ...mat('halo costeiro'), stencilWrite: true, stencilFunc: 513, stencilFuncMask: 0x0f, stencilRef: 0x0f }),
    // Máscara de layer efetiva idem: '0'/null não têm o bit da
    // layer 0 no teste bitwise do Three.
    { ...mesh('halo', mat('halo costeiro')), layers: { mask: '0' } },
    { ...mesh('halo', mat('halo costeiro')), layers: { mask: null } },
    { ...mesh('halo', mat('halo costeiro')), layers: null },
    mesh('halo', { ...mat('halo costeiro'), alphaHash: true, opacity: 0 }),
    mesh('halo', { ...mat('halo costeiro', 'isMeshBasicMaterial'), alphaHash: 1, opacity: 0, blending: 0 }),
    mesh('halo', { ...mat('halo costeiro'), alphaTest: 0.5, opacity: 0.4 }),
  ];
  for (const object of invisiveis) {
    const found = collectFoamMaterials(root([object]), entry);
    assert.equal(found.materials.length, 0);
    assert.equal(found.meshes, 0);
  }
  // Material compartilhado com mesh visível segue coletado uma vez;
  // layer 0+2 e opacidade 0 sem transparent (opaco no Three) desenham.
  const compartilhado = mat('halo costeiro');
  const found = collectFoamMaterials(root([
    { ...mesh('halo', compartilhado), visible: false },
    { ...mesh('halo', compartilhado), layers: { mask: 0b101 } },
    mesh('halo', { ...mat('halo costeiro'), transparent: false, opacity: 0 }),
  ]), entry);
  assert.equal(found.meshes, 2);
  assert.ok(found.materials.includes(compartilhado));
  assert.equal(found.materials.length, 2);
  // Layers de ancestral não escondem subárvore no Three
  // (projectObject testa por nó e percorre os filhos): grupo só
  // na layer 2 com halo na layer 0 desenha e conta como cobertura
  // — antes a coleta descartava e a água não cedia a faixa.
  const sobGrupoLayer2 = collectFoamMaterials(root([
    { ...mesh('halo', mat('halo costeiro')), layers: { mask: 1 },
      parent: { visible: true, layers: { mask: 4 }, parent: null } },
  ]), entry);
  assert.equal(sobGrupoLayer2.meshes, 1);
  assert.equal(sobGrupoLayer2.materials.length, 1);
  // Máscara de layer com bit efetivo (1,5/'1' convertem p/ 1 no
  // teste bitwise) segue desenhando na layer 0.
  for (const mask of [1.5, '1']) {
    const found = collectFoamMaterials(root([
      { ...mesh('halo', mat('halo costeiro')), layers: { mask } },
    ]), entry);
    assert.equal(found.meshes, 1, String(mask));
    assert.equal(found.materials.length, 1, String(mask));
  }
  // NoBlending ignora o alpha: transparente opacidade 0 desenha.
  const semBlending = collectFoamMaterials(root([
    mesh('halo', { ...mat('halo costeiro'), transparent: true, opacity: 0, blending: 0 }),
  ]), entry);
  assert.equal(semBlending.meshes, 1);
  // Blending que usa o alpha mesmo opaco (aditivo; subtrativo/
  // multiplicativo premultiplicados) com opacidade 0 não desenha
  // nada — coletado, o runtime cedia a faixa p/ halo ausente e a
  // espuma sumia dos dois lados. Aditivo com opacidade >0 desenha.
  for (const extra of [
    { transparent: false, opacity: 0, blending: 2 },
    { transparent: false, opacity: 0, blending: 2, premultipliedAlpha: true },
    { transparent: false, opacity: 0, blending: 3, premultipliedAlpha: true },
    { transparent: false, opacity: 0, blending: 4, premultipliedAlpha: true },
  ]) {
    const found = collectFoamMaterials(root([
      mesh('halo', { ...mat('halo costeiro'), ...extra }),
    ]), entry);
    assert.equal(found.meshes, 0);
    assert.equal(found.materials.length, 0);
  }
  const aditivoVisivel = collectFoamMaterials(root([
    mesh('halo', { ...mat('halo costeiro'), transparent: false, opacity: 0.5, blending: 2 }),
  ]), entry);
  assert.equal(aditivoVisivel.meshes, 1);
  // Teste desligado não consulta a função: NeverDepth com
  // depthTest falsy e NeverStencilFunc sem stencilWrite desenham;
  // Equal com máscara 0 passa sempre; alphaHash com opacidade
  // positiva desenha a fração do hash e opacidade 0 opaca sem
  // alphaHash segue sólida — todos contam como cobertura.
  for (const extra of [
    { depthFunc: 0, depthTest: false },
    { depthFunc: 0, depthTest: 0 },
    { stencilWrite: false, stencilFunc: 512 },
    { stencilWrite: true, stencilFunc: 514, stencilFuncMask: 0 },
    // Stencil com bit efetivo/ref fora do extremo desenha:
    // máscara 1,5/'1', Greater ref 1, Less ref 0xfe, NotEqual
    // com máscara útil e Equal com máscara efetiva 0.
    { stencilWrite: true, stencilFunc: 513, stencilFuncMask: 1.5, stencilRef: 0 },
    { stencilWrite: true, stencilFunc: 513, stencilFuncMask: '1', stencilRef: 0 },
    { stencilWrite: true, stencilFunc: 516, stencilFuncMask: 0xff, stencilRef: 1 },
    { stencilWrite: true, stencilFunc: 513, stencilFuncMask: 0xff, stencilRef: 0xfe },
    { stencilWrite: true, stencilFunc: 517, stencilFuncMask: 0xff, stencilRef: 0 },
    { stencilWrite: true, stencilFunc: 514, stencilFuncMask: 0.5, stencilRef: 0 },
    { alphaHash: true, opacity: 0.5 },
    { opacity: 0 },
    // transparent falsy com opacidade positiva desenha; custom
    // Min pinta preto e fonte não-zerada/destino Zero desenham.
    { transparent: 0, opacity: 0.5 },
    { opacity: 0.5, blending: 5, blendSrc: 200, blendDst: 201, blendEquation: 103 },
    { opacity: 0.5, blending: 5, blendSrc: 204, blendDst: 201, blendEquation: 100 },
    { opacity: 0.5, blending: 5, blendSrc: 200, blendDst: 200, blendEquation: 100 },
  ]) {
    const found = collectFoamMaterials(root([
      mesh('halo', { ...mat('halo costeiro'), ...extra }),
    ]), entry);
    assert.equal(found.meshes, 1, JSON.stringify(extra));
    assert.equal(found.materials.length, 1, JSON.stringify(extra));
  }
  // Multi-material: foam sem grupo desenhado não é cobertura (o
  // renderer só desenha array pelos grupos dentro do drawRange);
  // foam com grupo desenhado segue coletado, fachada vizinha fora.
  const geo = (groups, drawRange = { start: 0, count: Infinity }) => ({
    index: { count: 12 }, attributes: { position: { count: 8 } },
    groups, drawRange,
  });
  const foamSemGrupo = mat('foam');
  const concreto = mat('concreto');
  const semGrupo = collectFoamMaterials(root([
    { ...mesh('mesh', [foamSemGrupo, concreto]),
      geometry: geo([{ start: 0, count: 12, materialIndex: 1 }]) },
    { ...mesh('mesh', [mat('foam'), concreto]),
      geometry: geo([{ start: 0, count: 0, materialIndex: 0 },
        { start: 0, count: 12, materialIndex: 1 }]) },
    { ...mesh('mesh', [mat('foam'), concreto]),
      geometry: geo([{ start: 6, count: 6, materialIndex: 0 },
        { start: 0, count: 6, materialIndex: 1 }],
      { start: 0, count: 6 }) },
  ]), entry);
  assert.equal(semGrupo.meshes, 0);
  assert.equal(semGrupo.materials.length, 0);
  const foamComGrupo = mat('foam');
  const comGrupo = collectFoamMaterials(root([
    { ...mesh('mesh', [foamComGrupo, concreto]),
      geometry: geo([{ start: 0, count: 6, materialIndex: 0 },
        { start: 6, count: 6, materialIndex: 1 }]) },
  ]), entry);
  assert.deepEqual(comGrupo.materials, [foamComGrupo]);
  assert.equal(comGrupo.meshes, 1);
  // Instanciado sem instância desenhada não é cobertura: primcount
  // efetivo 0 (instanceCount < 1, Infinity sem atributo
  // instanciado que o limite, atributo instanciado vazio) e
  // InstancedMesh count < 1 não desenham nada, mas eram coletados
  // e a água cedia a faixa. Contagem finita >= 1 e Infinity
  // limitado por atributo instanciado desenham.
  for (const object of [
    { ...mesh('halo', mat('halo costeiro')),
      geometry: { ...geo([]), isInstancedBufferGeometry: true, instanceCount: 0 } },
    { ...mesh('halo', mat('halo costeiro')),
      geometry: { ...geo([]), isInstancedBufferGeometry: true, instanceCount: NaN } },
    { ...mesh('halo', mat('halo costeiro')),
      geometry: { ...geo([]), isInstancedBufferGeometry: true, instanceCount: 0.5 } },
    { ...mesh('halo', mat('halo costeiro')),
      geometry: { ...geo([]), isInstancedBufferGeometry: true, instanceCount: Infinity } },
    { ...mesh('halo', mat('halo costeiro')),
      geometry: { ...geo([]), isInstancedBufferGeometry: true, instanceCount: 5,
        attributes: { position: { count: 8 },
          offset: { isInstancedBufferAttribute: true, count: 0 } } } },
    // Primcount da geometria instanciada também é GLsizei (int32):
    // 2^31/2^32 (instanceCount, teto de atributo ou _maxInstanceCount)
    // não desenham e Symbol/BigInt não lançam na coleta.
    ...[2 ** 31, 2 ** 32, Symbol('x'), 10n].map((instanceCount) => (
      { ...mesh('halo', mat('halo costeiro')),
        geometry: { ...geo([]), isInstancedBufferGeometry: true, instanceCount } })),
    { ...mesh('halo', mat('halo costeiro')),
      geometry: { ...geo([]), isInstancedBufferGeometry: true,
        instanceCount: Infinity,
        attributes: { position: { count: 8 },
          offset: { isInstancedBufferAttribute: true, count: 2 ** 30,
            meshPerAttribute: 4 } } } },
    { ...mesh('halo', mat('halo costeiro')),
      geometry: { ...geo([]), isInstancedBufferGeometry: true,
        instanceCount: Infinity, _maxInstanceCount: 2 ** 31 } },
    { ...mesh('halo', mat('halo costeiro')), isInstancedMesh: true, count: 0,
      geometry: geo([]) },
    { ...mesh('halo', mat('halo costeiro')), isInstancedMesh: true, count: -1,
      geometry: geo([]) },
    // Primcount GLsizei efetivo 0/negativo e janela drawRange
    // vazia também não desenham (ver materiaisDesenhados).
    ...[Infinity, 'Infinity', 2 ** 31, 2 ** 32].map((count) => (
      { ...mesh('halo', mat('halo costeiro')), isInstancedMesh: true, count,
        geometry: geo([]) })),
    // Capacidade alocada do instanceMatrix 0/ausente/ilegível:
    // count 2 sem matriz p/ instância nenhuma colapsa na origem,
    // sem halo na margem — mas era coletado como cobertura.
    { ...mesh('halo', mat('halo costeiro')), isInstancedMesh: true, count: 2,
      instanceMatrix: { count: 0 }, geometry: geo([]) },
    { ...mesh('halo', mat('halo costeiro')), isInstancedMesh: true, count: 2,
      geometry: geo([]) },
    { ...mesh('halo', mat('halo costeiro')), isInstancedMesh: true, count: 2,
      instanceMatrix: { get count() { throw new Error('boom'); } },
      geometry: geo([]) },
    { ...mesh('halo', mat('halo costeiro')),
      geometry: geo([], { start: Infinity, count: Infinity }) },
  ]) {
    const found = collectFoamMaterials(root([object]), entry);
    assert.equal(found.meshes, 0);
    assert.equal(found.materials.length, 0);
  }
  for (const object of [
    { ...mesh('halo', mat('halo costeiro')),
      geometry: { ...geo([]), isInstancedBufferGeometry: true, instanceCount: 1 } },
    { ...mesh('halo', mat('halo costeiro')),
      geometry: { ...geo([]), isInstancedBufferGeometry: true, instanceCount: Infinity,
        attributes: { position: { count: 8 },
          offset: { isInstancedBufferAttribute: true, count: 2 } } } },
    // 2^32+1 desenha 1 instância na conversão int32; coagidos que
    // desenham (1,5/'2'/true) seguem coletando.
    ...[2 ** 32 + 1, 1.5, '2', true].map((instanceCount) => (
      { ...mesh('halo', mat('halo costeiro')),
        geometry: { ...geo([]), isInstancedBufferGeometry: true, instanceCount } })),
    { ...mesh('halo', mat('halo costeiro')), isInstancedMesh: true, count: 2,
      instanceMatrix: { count: 2 }, geometry: geo([]) },
    // count acima da capacidade com capacidade >= 1: as
    // instâncias com matriz desenham e a cobertura vale.
    { ...mesh('halo', mat('halo costeiro')), isInstancedMesh: true, count: 3,
      instanceMatrix: { count: 2 }, geometry: geo([]) },
    ...[1.5, '2', true].map((count) => (
      { ...mesh('halo', mat('halo costeiro')), isInstancedMesh: true, count,
        instanceMatrix: { count: 2 }, geometry: geo([]) })),
    { ...mesh('halo', mat('halo costeiro')),
      geometry: geo([], { start: 6, count: Infinity }) },
  ]) {
    const found = collectFoamMaterials(root([object]), entry);
    assert.equal(found.meshes, 1);
    assert.equal(found.materials.length, 1);
  }
});

test('injeção idempotente, transparente, off/inválido não injeta', () => {
  const m = mat('foam');
  applyShoreFoam(m);
  const first = m.onBeforeCompile;
  applyShoreFoam(m);
  assert.equal(m.onBeforeCompile, first);
  assert.equal(m.transparent, true);
  assert.equal(m.depthWrite, false);
  const shader = {
    uniforms: {},
    vertexShader: '#include <project_vertex>',
    fragmentShader: '#include <color_fragment>\n#include <emissivemap_fragment>',
  };
  m.onBeforeCompile(shader, null);
  assert.ok(shader.fragmentShader.includes('boasShoreFoam'));
  assert.ok(shader.fragmentShader.includes('diffuseColor.a *= boasFoam'));
  // Regressão: transformed não inclui instanceMatrix — halo
  // instanciado calculava fade/padrão na origem do mesh.
  assert.ok(shader.vertexShader.includes('#ifdef USE_INSTANCING'));
  assert.ok(shader.vertexShader.includes(
    'boasFoamPos = instanceMatrix * boasFoamPos'));
  assert.ok(shader.uniforms.uFoamStrength);
  const off = mat('foam');
  applyShoreFoam(off, { quality: 'off' });
  assert.equal(off.userData.boasShoreFoam, undefined);
  const bad = mat('foam');
  applyShoreFoam(bad, { config: { schema: 'x' } });
  assert.equal(bad.userData.boasShoreFoam, undefined);
});

test('controlador: refcount, update e snapshot', () => {
  const foam = mat('halo costeiro', 'isMeshBasicMaterial');
  const c = createShoreFoamController({});
  c.register(foam); c.register(foam);
  const state = c.update({ time: 2, sunElevationDeg: 57 });
  assert.equal(state.enabled, true);
  assert.ok(foam.userData.boasShoreFoam.uniforms.uFoamStrength.value > 0);
  c.unregister(foam); // ainda 1 ref: não apaga
  assert.ok(foam.userData.boasShoreFoam.uniforms.uFoamStrength.value > 0);
  c.unregister(foam); // zero: força zerada
  assert.equal(foam.userData.boasShoreFoam.uniforms.uFoamStrength.value, 0);
  assert.equal(c.snapshot.materials, 0);
});

test('integração setor: water-core entra, unload limpa', () => {
  const foam = mat('foam');
  const c = createShoreFoamController({});
  const found = collectFoamMaterials(
    root([mesh('foam', foam)]), { id: 'water-core', role: 'water-core' });
  for (const m of found.materials) c.register(m);
  c.update({ time: 1, sunElevationDeg: 57 });
  assert.equal(c.snapshot.materials, 1);
  for (const m of found.materials) c.unregister(m);
  assert.equal(c.snapshot.materials, 0);
});

test('tempo/nível/config inválidos não envenenam uniforme nem lançam', () => {
  // Regressão: time NaN/Infinity/coagido ia cru p/ uFoamTime e p/ o
  // snapshot; waterLevel inválido ia cru p/ uFoamWaterLevel (fade
  // vertical NaN com força > 0); config null lançava no update.
  for (const time of [NaN, Infinity, '5', true, null]) {
    const foam = mat('halo costeiro', 'isMeshBasicMaterial');
    const c = createShoreFoamController({});
    c.register(foam);
    const state = c.update({ time, sunElevationDeg: 57 });
    assert.equal(state.time, 0, String(time));
    assert.equal(foam.userData.boasShoreFoam.uniforms.uFoamTime.value, 0, String(time));
    assert.ok(Number.isFinite(foam.userData.boasShoreFoam.uniforms.uFoamStrength.value));
  }
  // Finito absurdo fora do domínio da água (-10..10) idem: 1e308
  // virava Infinity no float32 do uniforme e apagava o fade.
  for (const waterLevel of [NaN, Infinity, '0.35', null, 1e308, -1e308, 50]) {
    const foam = mat('foam');
    applyShoreFoam(foam, { waterLevel });
    assert.equal(foam.userData.boasShoreFoam.uniforms.uFoamWaterLevel.value, 0.35,
      String(waterLevel));
  }
  const valido = mat('foam');
  applyShoreFoam(valido, { waterLevel: 0.5 });
  assert.equal(valido.userData.boasShoreFoam.uniforms.uFoamWaterLevel.value, 0.5);
  const fronteira = mat('foam');
  applyShoreFoam(fronteira, { waterLevel: 10 });
  assert.equal(fronteira.userData.boasShoreFoam.uniforms.uFoamWaterLevel.value, 10);
  for (const config of [null, {}, { ...CANDIDATE_SHORE_FOAM, strength: NaN }]) {
    const c = createShoreFoamController({ config });
    const state = c.update({ time: 2, sunElevationDeg: 57 });
    assert.equal(state.intensity, 0);
    assert.equal(state.enabled, false);
  }
});

test('config absurda reprova no gate; extremos válidos finitos', () => {
  // Regressão: speed/scale/maxDepthM sem teto passavam no validador
  // e tempo×speed / xz×scale estouravam p/ Infinity/NaN — intensidade
  // e força NaN, uFoamTime Infinity, alpha envenenado no halo.
  for (const patch of [{ speed: 1e308 }, { scale: 1e308 }, { maxDepthM: 1e308 },
    { speed: 6 }, { scale: 11 }, { maxDepthM: 6 }]) {
    const cfg = { ...CANDIDATE_SHORE_FOAM, ...patch };
    assert.equal(validateShoreFoam(cfg).ok, false, JSON.stringify(patch));
    assert.equal(shoreFoamIntensity({ distanceToShoreM: 0.5, time: 2, config: cfg }), 0);
    assert.equal(sampleShoreFoam({ x: 10, z: 20, distanceToShoreM: 0.5, time: 2, config: cfg }), 0);
    const foam = mat('foam');
    applyShoreFoam(foam, { config: cfg });
    assert.equal(foam.userData.boasShoreFoam, undefined);
    const c = createShoreFoamController({ config: cfg });
    const state = c.update({ time: 2, sunElevationDeg: 57 });
    assert.equal(state.intensity, 0);
    assert.equal(state.enabled, false);
  }
  const extremo = { ...CANDIDATE_SHORE_FOAM, speed: 5, scale: 10, maxDepthM: 5 };
  assert.equal(validateShoreFoam(extremo).ok, true);
  assert.ok(Number.isFinite(
    shoreFoamIntensity({ distanceToShoreM: 0.5, time: 2, config: extremo })));
  assert.ok(Number.isFinite(
    sampleShoreFoam({ x: 10, z: 20, distanceToShoreM: 0.5, time: 2, config: extremo })));
  // Tempo gigante não estoura o uniforme nem a intensidade.
  const foam = mat('halo costeiro', 'isMeshBasicMaterial');
  const c = createShoreFoamController({});
  c.register(foam);
  const state = c.update({ time: 1e308, sunElevationDeg: 57 });
  assert.ok(Number.isFinite(state.intensity));
  assert.equal(foam.userData.boasShoreFoam.uniforms.uFoamTime.value, 0);
  assert.ok(Number.isFinite(foam.userData.boasShoreFoam.uniforms.uFoamStrength.value));
  // Regressão: speed no teto válido (5) × tempo absurdo transbordava
  // a fase p/ NaN e apagava a espuma no núcleo/controller, enquanto
  // o uniforme já caía p/ fase 0 — agora os dois lados concordam.
  assert.equal(
    shoreFoamIntensity({ distanceToShoreM: 0.5, time: 1e308, config: extremo }),
    shoreFoamIntensity({ distanceToShoreM: 0.5, time: 0, config: extremo }));
  assert.equal(
    sampleShoreFoam({ x: 5, z: 5, distanceToShoreM: 0.5, time: 1e308, config: extremo }),
    sampleShoreFoam({ x: 5, z: 5, distanceToShoreM: 0.5, time: 0, config: extremo }));
  const cExtremo = createShoreFoamController({ config: extremo });
  const stateExtremo = cExtremo.update({ time: 1e308, sunElevationDeg: 57 });
  assert.equal(stateExtremo.enabled, true);
  assert.ok(stateExtremo.intensity > 0);
});

test('qualidade fora do vocabulário = off sem injetar nem mutar', () => {
  // Regressão: foam_quality do dado sem validação ('alta', 'HIGH',
  // herdada do protótipo, coagida) zerava a intensidade no núcleo,
  // mas o adaptador injetava o shader mesmo assim — transparent/
  // depthWrite mutados e alpha *= força 0 (halo invisível), com o
  // runtime ainda cedendo a faixa interna da água p/ esse halo.
  for (const quality of ['alta', 'HIGH', 'constructor', '__proto__', null, 42, true]) {
    assert.equal(shoreFoamQuality(quality), 'off', String(quality));
    const foam = mat('halo costeiro', 'isMeshBasicMaterial');
    applyShoreFoam(foam, { quality });
    assert.equal(foam.userData.boasShoreFoam, undefined, String(quality));
    assert.equal(foam.transparent, undefined, String(quality));
    assert.equal(foam.depthWrite, undefined, String(quality));
    const c = createShoreFoamController({ quality });
    c.register(foam);
    const state = c.update({ time: 2, sunElevationDeg: 57 });
    assert.equal(state.quality, 'off', String(quality));
    assert.equal(state.enabled, false, String(quality));
    assert.equal(c.snapshot.materials, 0, String(quality));
  }
  for (const quality of ['off', 'low', 'medium', 'high']) {
    assert.equal(shoreFoamQuality(quality), quality);
  }
  const valido = mat('foam');
  applyShoreFoam(valido, { quality: 'high' });
  assert.equal(valido.userData.boasShoreFoam.quality, 'high');
  const c = createShoreFoamController({ quality: 'low' });
  c.register(mat('foam'));
  assert.equal(c.update({ time: 2, sunElevationDeg: 57 }).quality, 'low');
  assert.equal(c.snapshot.materials, 1);
});


test('opcoes null caem no padrao declarado, sem lancar', () => {
  assert.equal(shoreFoamIntensity(null), 0);
  assert.equal(sampleShoreFoam(null), 0);
  const material = { userData: {}, name: 'foam' };
  assert.equal(applyShoreFoam(material, null), material);
  assert.ok(material.userData.boasShoreFoam);
  const c = createShoreFoamController(null);
  assert.equal(c.update(null).quality, 'medium');
  assert.ok(shoreFoamIntensity({ distanceToShoreM: 0.5, time: 0 }) > 0);
});

test('getter hostil/mutante nao derruba nucleo da espuma', () => {
  // Regressão: entrada/config com getter que lança derrubava
  // intensidade/amostra/validador na leitura crua, e getter mutante
  // trocava o fato entre validar e usar. Campo ilegível vale
  // ausente/padrão dele; o são ao lado segue valendo.
  const hostil = (chave, resto = {}) => ({
    ...resto,
    get [chave]() { throw new Error('getter'); },
  });
  // Distância ilegível não apaga o proxy de profundidade válido.
  assert.equal(
    shoreFoamIntensity(hostil('distanceToShoreM', { depthM: 0.12, time: 2 })),
    shoreFoamIntensity({ depthM: 0.12, time: 2 }));
  assert.equal(shoreFoamIntensity(hostil('time', { distanceToShoreM: 0.3 })),
    shoreFoamIntensity({ distanceToShoreM: 0.3, time: 0 }));
  // Config presente com campo ilegível reprova nomeada, sem lançar.
  assert.equal(validateShoreFoam(hostil('schema', {
    ...CANDIDATE_SHORE_FOAM,
  })).ok, false);
  assert.equal(shoreFoamIntensity({
    distanceToShoreM: 0.3, time: 2, config: hostil('schema', {
      ...CANDIDATE_SHORE_FOAM,
    }),
  }), 0);
  // Cor com elemento ilegível reprova; cor válida segue aprovando.
  const corHostil = [0.9, 0.9, 0.9];
  Object.defineProperty(corHostil, '1', {
    get() { throw new Error('getter'); },
  });
  assert.equal(validateShoreFoam({
    ...CANDIDATE_SHORE_FOAM, color: corHostil,
  }).ok, false);
  assert.equal(validateShoreFoam(CANDIDATE_SHORE_FOAM).ok, true);
  // Mutante lido 1x: largura validada é a largura usada.
  let leituras = 0;
  const mutante = {
    ...CANDIDATE_SHORE_FOAM,
    get widthM() { leituras++; return leituras === 1 ? 2.4 : 1e308; },
  };
  assert.equal(
    shoreFoamIntensity({ distanceToShoreM: 0.3, time: 2, config: mutante }),
    shoreFoamIntensity({ distanceToShoreM: 0.3, time: 2 }));
  assert.equal(leituras, 1);
  // Amostra: x ilegível vale o padrão declarado; nível hostil idem,
  // sem lançar na subtração do fundo.
  assert.equal(
    sampleShoreFoam(hostil('x', { z: 5, distanceToShoreM: 0.3, time: 2 })),
    sampleShoreFoam({ x: 0, z: 5, distanceToShoreM: 0.3, time: 2 }));
  assert.equal(
    sampleShoreFoam({ x: 5, z: 5, y: 0.25, time: 2, waterLevel: Symbol('nivel') }),
    sampleShoreFoam({ x: 5, z: 5, y: 0.25, time: 2 }));
  // Qualidade não-texto hostil vale off, sem converter p/ chave.
  assert.equal(shoreFoamQuality(10n), 'off');
  assert.equal(shoreFoamQuality({
    toString() { throw new Error('getter'); },
  }), 'off');
});

test('getter hostil/Symbol nao derruba coleta nem adaptador da espuma', () => {
  const boom = () => { throw new Error('boom'); };
  const mat = (name) => ({ isMeshBasicMaterial: true, name, visible: true });
  const mesh = (name, material) => ({
    isMesh: true, name, material, visible: true,
  });
  const root = (objs) => ({ traverse(cb) { objs.forEach(cb); } });
  const entry = { id: 's', role: 'water-core' };
  // Nome Symbol/hostil vale sem nome; o halo são ao lado coleta.
  assert.equal(collectFoamMaterials(root([
    mesh(Symbol('x'), mat('foam')), mesh('foam halo', mat('foam')),
  ]), entry).meshes, 2);
  assert.equal(collectFoamMaterials(root([
    mesh('foam', { isMeshBasicMaterial: true, get name() { boom(); } }),
    mesh('foam halo', mat('foam')),
  ]), entry).meshes, 2);
  // Flag coagida não prova mesh/material: 'false'/1 coletavam halo
  // sem os chunks como cobertura; só o são ao lado conta.
  assert.equal(collectFoamMaterials(root([
    { isMesh: 'false', name: 'foam', material: mat('foam'), visible: true },
    mesh('foam', { isMeshBasicMaterial: 'false', name: 'foam', visible: true }),
    mesh('foam', { isMeshBasicMaterial: 1, name: 'foam', visible: true }),
    mesh('foam halo', mat('foam')),
  ]), entry).meshes, 1);
  // Opções hostis valem o padrão declarado; material congelado
  // não lança nem finge injeção.
  assert.ok(applyShoreFoam({}, { get quality() { boom(); } })
    .userData.boasShoreFoam);
  assert.equal(applyShoreFoam(Object.freeze({})).userData, undefined);
  // Congelado com userData gravável: sem injeção não há registro
  // nem contagem no controlador (espuma fingida), e o halo são ao
  // lado segue registrando exato.
  const congelado = Object.freeze({ userData: {}, transparent: false });
  applyShoreFoam(congelado);
  assert.equal(congelado.userData.boasShoreFoam, undefined);
  assert.equal(congelado.onBeforeCompile, undefined);
  assert.equal(congelado.transparent, false);
  const ctrlCongelado = createShoreFoamController({});
  ctrlCongelado.register(congelado);
  assert.equal(ctrlCongelado.snapshot.materials, 0);
  ctrlCongelado.register({});
  assert.equal(ctrlCongelado.snapshot.materials, 1);
  // Callback/chave ilegíveis: recusa sem tocar (injetar por cima
  // perdia o callback alheio sem declaração); setter nunca chama
  // e transparent/depthWrite ficam como estavam.
  for (const chave of ['onBeforeCompile', 'customProgramCacheKey']) {
    let gravado = 'intacto';
    const ilegivel = { userData: {}, transparent: false, depthWrite: true };
    Object.defineProperty(ilegivel, chave, {
      configurable: true, get: boom, set(v) { gravado = v; },
    });
    applyShoreFoam(ilegivel);
    applyShoreFoam(ilegivel);
    assert.equal(ilegivel.userData.boasShoreFoam, undefined, chave);
    assert.equal(gravado, 'intacto', chave);
    assert.equal(ilegivel.transparent, false, chave);
    assert.equal(ilegivel.depthWrite, true, chave);
  }
  // Chave de programa anterior que lança/Symbol não derruba a
  // compilação: base vazia declarada + sufixo da injeção. Chave sã
  // segue exata e gigante vira comprimento+hash (identidade sem
  // inchar o cache; prefixo igual com fim diferente não colide).
  for (const chaveAnterior of [boom, () => Symbol('x')]) {
    const mChave = { userData: {}, customProgramCacheKey: chaveAnterior };
    applyShoreFoam(mChave);
    assert.equal(mChave.customProgramCacheKey(),
      '|boas-shore-foam-medium');
  }
  const mSa = { userData: {}, customProgramCacheKey: () => 'minha-chave' };
  applyShoreFoam(mSa);
  assert.equal(mSa.customProgramCacheKey(),
    'minha-chave|boas-shore-foam-medium');
  const giganteA = { userData: {},
    customProgramCacheKey: () => `${'x'.repeat(100000)}a` };
  const giganteB = { userData: {},
    customProgramCacheKey: () => `${'x'.repeat(100000)}b` };
  applyShoreFoam(giganteA);
  applyShoreFoam(giganteB);
  assert.ok(giganteA.customProgramCacheKey().length < 100);
  assert.notEqual(giganteA.customProgramCacheKey(),
    giganteB.customProgramCacheKey());
  const ctrl = createShoreFoamController({ get quality() { boom(); } });
  assert.equal(ctrl.snapshot.quality, 'medium');
  assert.ok(Number.isFinite(ctrl.update({ get time() { boom(); } }).intensity));
  // Config mutante lida 1x: scale validada é a do uniforme.
  let leituras = 0;
  const cfg = { ...CANDIDATE_SHORE_FOAM };
  Object.defineProperty(cfg, 'scale', {
    enumerable: true,
    get() { leituras++; return leituras === 1 ? 0.55 : 1e308; },
  });
  const aplicado = applyShoreFoam({}, { config: cfg });
  assert.equal(aplicado.userData.boasShoreFoam.uniforms.uFoamScale.value, 0.55);
  assert.equal(leituras, 1);
});

test('teto de materiais/grupos do mesh: length absurdo não trava a coleta', () => {
  const foam = mat('foam costeiro');
  // Esparsa de 50 milhões: sem teto fotografava buraco por segundos
  // e devolvia lista do mesmo tamanho; acima do teto vale
  // malformado declarado (sem desenho provado).
  const absurda = []; absurda.length = 50_000_000; absurda[0] = foam;
  assert.deepEqual(materiaisDesenhados({ material: absurda }), []);
  const gruposAbsurdos = []; gruposAbsurdos.length = 50_000_000;
  gruposAbsurdos[0] = { start: 0, count: 3, materialIndex: 0 };
  assert.deepEqual(materiaisDesenhados({
    material: [foam],
    geometry: { index: { count: 3 }, groups: gruposAbsurdos },
  }), []);
  // No teto exato o caminho válido segue exato dos dois lados.
  const noTeto = []; noTeto.length = MATERIAIS_MESH_MAX; noTeto[0] = foam;
  assert.equal(materiaisDesenhados({ material: noTeto }).length,
    MATERIAIS_MESH_MAX);
  const gruposNoTeto = []; gruposNoTeto.length = MATERIAIS_MESH_MAX;
  gruposNoTeto[0] = { start: 0, count: 3, materialIndex: 0 };
  assert.deepEqual(materiaisDesenhados({
    material: [foam],
    geometry: { index: { count: 3 }, groups: gruposNoTeto },
  }), [foam]);
});

test('eco de setor/papel da coleta: identidade sã exata, lixo vale null', () => {
  // Cru, id gigante inchava o retorno e BigInt/Symbol quebravam o
  // JSON de quem consome a coleta; acima do teto de 160 vale null
  // declarado, nunca truncado (prefixo não colide entre setores).
  const sa = collectFoamMaterials(null, { id: 'setor-1', role: 'water-core' });
  assert.equal(sa.sector, 'setor-1');
  assert.equal(sa.role, 'water-core');
  const noTeto = collectFoamMaterials(null,
    { id: 'x'.repeat(160), role: 'water-core' });
  assert.equal(noTeto.sector.length, 160);
  const gigante = collectFoamMaterials(null,
    { id: 'x'.repeat(100000), role: 'y'.repeat(100000) });
  assert.equal(gigante.sector, null);
  assert.equal(gigante.role, null);
  const lixo = collectFoamMaterials(null, { id: 10n, role: Symbol('r') });
  assert.equal(lixo.sector, null);
  assert.equal(lixo.role, null);
  assert.doesNotThrow(() => JSON.stringify(lixo));
  const vazio = collectFoamMaterials(null, { id: '', role: '' });
  assert.equal(vazio.sector, null);
  assert.equal(vazio.role, null);
});

console.log(`\n${passed}/19 verdes`);
