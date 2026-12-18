// Bay of All Saints — céu Preetham + IBL PMREM + fog direcional +
// nuvens fbm 2D (adaptador Three.js, itens 2 ⭐–5 do relatório
// lanes/agua-ceu-ceu.md). Único lugar
// que conhece o addon `Sky` oficial do three (r180) e o
// PMREMGenerator: domo BackSide com espalhamento Rayleigh+Mie, disco
// solar e halo — substitui o gradiente de 3 cores + disco
// CircleGeometry solto do visualLife (1 draw call, líquido 0) — e o
// IBL gerado do próprio domo (scene.environment), sem asset HDR
// externo nem licença nova. Na migração WebGPU/TSL troca-se só este
// arquivo pelo SkyMesh, que usa os mesmos parâmetros de ceu-core.mjs.
//
// O estado vem do núcleo puro (SSOT): este adaptador só aplica —
// uniforms do Sky, posição/cor/intensidade da luz direcional, hemi,
// fog, fundo, exposição e environment. Quem chama continua dono de
// cena/renderer/luzes; nada aqui cria luz nova (somar luz lavava a
// cena, ver visualLife ?luzvida) nem mexe em shadowMap (item 6,
// medir antes).
//
// IBL (item 3): PMREM de uma cena de captura SÓ com o domo (sem
// cidade), regenerado só quando chaveIBL muda (troca de clima/hora,
// baldes de elevação/azimute/Preetham) — nunca por frame; mistura
// contínua adia p/ o fim da transição. Com IBL ativo vale a
// recalibração do núcleo (hemi residual de bounce do solo, sol com
// contraste devolvido, exposição um pouco menor): somar IBL por cima
// da calibração antiga lavaria igual ao episódio ?luzvida. Sem
// renderer WebGL real ou com falha do PMREM, IBL fica inativo
// DECLARADO no snapshot e vale a calibração sem IBL (item 2).
//
// Fog direcional (item 4, §2.4): helper único aplicarFogCeu injeta
// via onBeforeCompile nos materiais padrão — cor quente olhando p/
// o sol, fria no oposto, uniforms COMPARTILHADOS (troca de clima/
// hora atualiza todos de uma vez, sem tocar material a material).
// 0 draw calls novos; material sem o helper segue no fog de cor
// média (scene.fog), então esquecer um material degrada, não quebra.
// Fog de altura ficou fora: relatório manda só se o playtest pedir.
//
// Nuvens (item 5, §2.6): camada fbm 2D no fragmento do PRÓPRIO domo
// (0 draw calls novos), projetada num plano (uv=dir.xz/(dir.y+0.18)),
// densidade da textura de ruído tileável do núcleo (3 fetches: warp,
// densidade, gradiente p/ o sol), silver lining nas bordas finas e
// fade p/ o horizonte (sem costura com o fog). Cobertura/opacidade/
// cores/vento vêm do estado (clima). Fora da captura PMREM (uniform
// desligado durante o fromScene): IBL do item 3 não muda. Puffs
// instanciados do visualLife viram parallax próximo ou saem —
// decisão A/B no playtest, integração declara no patch.
import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import {
  calibracaoIluminacao, chaveIBL, estadoCeu, gerarRuidoNuvem,
  mesclarEstadosCeu, validarEstadoCeu,
} from './ceu-core.mjs';
import { TIERS_CEU } from './qualidadeAdaptativa.js';
import { mensagemDeErro } from './bootScreen.js';

// Tier válido é o da tabela SSOT, pelo nome: objeto forjado/velho
// ({}, NaN nos campos) envenenava tierAtual/ruido e devolvia
// mapaSombra NaN p/ o integrador. Desconhecido = recusa sem tocar
// no estado (fail-closed, como tier não-objeto já era).
const tierCanonico = (tier) => (
  tier && typeof tier === 'object' && Object.hasOwn(TIERS_CEU, tier.nivel)
    ? TIERS_CEU[tier.nivel] : null
);

// Parâmetro numérico de criação fora do domínio (NaN/negativo/string
// de URL/save) entrava cru: escalaDomo NaN apagava o domo (matriz
// NaN), distanciaLuzSol negativa punha a luz do lado oposto ao
// direcaoSol do domo (três sóis de novo) e escalaNuvem/sigmaIBL NaN
// iam p/ uniform/PMREM. Fora do domínio = padrão declarado, como
// hora/dia no núcleo; dentro, clamp de sanidade.
const numeroNaFaixa = (valor, padrao, minimo, maximo) => (
  Number.isFinite(valor) && valor >= minimo
    ? Math.min(valor, maximo) : padrao
);

export const NOME_CEU_PREETHAM = 'ceu-preetham';
// Objetos do céu antigo no visualLife, nomeados na criação
// (ceu-gradiente + sol-disco): ocultarCeuLegado casa por estes nomes.
export const NOMES_CEU_LEGADO = Object.freeze(['ceu-gradiente', 'sol-disco']);

// Escala do domo dentro do far: Sky é BoxGeometry(1) escalada; o canto
// fica a ~0,866×escala do centro. Com far=1100 (main), escala 1000
// deixa o canto a 866 — sem clipping e sem parallax se seguir a câmera.
export function escalaDomoParaFar(far) {
  if (!Number.isFinite(far) || far <= 0) return 1000;
  return Math.min(1000, far * 1.05);
}

// Tamanho do PMREM: 256 é o padrão do three (poucos MB, relatório
// §2.5); tier baixo (item 8) pode pedir 128. Potência de 2 limitada.
export function normalizarTamanhoIBL(tamanho) {
  if (!Number.isFinite(tamanho)) return 256;
  const pot = 2 ** Math.round(Math.log2(Math.min(512, Math.max(64, tamanho))));
  return pot;
}

// Esconde o céu legado (gradiente + disco) sem removê-lo: o visualLife
// segue dono dos objetos e o setClima dele continua inofensivo sobre
// objetos ocultos. Retorna quantos escondeu (0 = legado já removido).
export function ocultarCeuLegado(scene) {
  if (!scene?.traverse) return 0;
  let escondidos = 0;
  scene.traverse((objeto) => {
    if (NOMES_CEU_LEGADO.includes(objeto.name) && objeto.visible) {
      objeto.visible = false;
      escondidos++;
    }
  });
  return escondidos;
}


// --- Fog direcional vivo (item 4) -----------------------------------
// Injeção nos materiais padrão (MeshStandard/Lambert/Basic/...):
// substitui o chunk fog_fragment pela mesma conta linear/exponencial
// do three, mas com a cor misturada quente<->fria por
// dot(viewDir, direcaoSol). Uniforms compartilhados entre todos os
// materiais registrados: atualizar(estado) move o fog inteiro.
const GLSL_FOG_DIRECIONAL = /* glsl */`
  #ifdef USE_FOG
    vec3 boasFogDir = normalize( vBoasFogPosMundo - cameraPosition );
    float boasFogMu = dot( boasFogDir, uBoasFogDirecaoSol );
    float boasFogPeso = smoothstep( -0.35, 0.85, boasFogMu );
    vec3 boasFogCor = mix( fogColor,
      mix( uBoasFogCorFria, uBoasFogCorQuente, boasFogPeso ),
      uBoasFogForca );
    #ifdef FOG_EXP2
      float boasFogFator = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
    #else
      float boasFogFator = smoothstep( fogNear, fogFar, vFogDepth );
    #endif
    gl_FragColor.rgb = mix( gl_FragColor.rgb, boasFogCor, boasFogFator );
  #endif
`;

export function criarFogDirecional() {
  const uniforms = {
    uBoasFogDirecaoSol: { value: new THREE.Vector3(0, 1, 0) },
    uBoasFogCorQuente: { value: new THREE.Color(0xff9a4d) },
    uBoasFogCorFria: { value: new THREE.Color(0xc7e3ee) },
    uBoasFogForca: { value: 0 },
  };
  // Map material->anteriores, não userData: clone de material copia
  // userData (JSON) mas não onBeforeCompile — marcador em userData
  // daria falso "já aplicado" no clone. Aqui clone entra como material
  // novo. Map (não WeakSet) p/ o dispose DESPATCHAR todo material
  // (C12): sem isso material segue com uniforms de céu morto.
  const aplicados = new Map();
  let total = 0;

  // Retorna true só quando aplicou agora. Respeita quem optou fora
  // (material.fog=false: céu, disco, lâmpadas) e shader customizado
  // (água/reflexo têm fog próprio — não injetar por cima).
  function aplicar(material) {
    if (!material || material.isShaderMaterial === true
        || material.isRawShaderMaterial === true) return false;
    if (material.fog !== true || aplicados.has(material)) return false;
    // Callback anterior só vale função de verdade: onBeforeCompile/
    // customProgramCacheKey malformados ('false' da família URL/save
    // sombreando o protótipo) lançavam na compilação/no aplicar —
    // e o aplicar registrava/contava ANTES de lançar, deixando o
    // material meio-aplicado e o retry barrado pelo registro.
    // Malformado cai no padrão inócuo; o remover restaura função
    // válida, nunca a string que o renderer chamaria.
    const anterior = typeof material.onBeforeCompile === 'function'
      ? material.onBeforeCompile : () => {};
    const chaveAnterior = typeof material.customProgramCacheKey === 'function'
      ? material.customProgramCacheKey : () => '';
    const ligado = (shader, renderer) => {
      anterior(shader, renderer);
      // Sem as duas âncoras (ex.: SpriteMaterial), não injeta nada:
      // varying só num estágio quebraria o link do programa.
      if (!shader.vertexShader.includes('#include <project_vertex>')
          || !shader.fragmentShader.includes('#include <fog_fragment>')) return;
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = 'varying vec3 vBoasFogPosMundo;\n'
        + shader.vertexShader.replace(
          '#include <project_vertex>',
          `#include <project_vertex>
  {
    vec4 boasFogPos = vec4( transformed, 1.0 );
    #ifdef USE_INSTANCING
      boasFogPos = instanceMatrix * boasFogPos;
    #endif
    vBoasFogPosMundo = ( modelMatrix * boasFogPos ).xyz;
  }`);
      shader.fragmentShader = (`varying vec3 vBoasFogPosMundo;
uniform vec3 uBoasFogDirecaoSol;
uniform vec3 uBoasFogCorQuente;
uniform vec3 uBoasFogCorFria;
uniform float uBoasFogForca;
` + shader.fragmentShader).replace(
        '#include <fog_fragment>', GLSL_FOG_DIRECIONAL);
    };
    // Programa próprio: sem isto o cache do three reusa shader sem
    // a injeção p/ material igual sem fog direcional.
    const chaveBase = chaveAnterior.bind(material);
    const chaveLigada = () => `${chaveBase() ?? ''}|boas-fog-direcional`;
    // Atômico: material congelado/setter que lança não registra nem
    // conta, e o que já foi trocado volta ao anterior — sem isso o
    // snapshot declarava aplicado um fog que nunca entrou (e o
    // retry era barrado pelo registro fantasma).
    try {
      material.onBeforeCompile = ligado;
      material.customProgramCacheKey = chaveLigada;
      material.needsUpdate = true;
    } catch {
      try { material.onBeforeCompile = anterior; } catch { /* congelado */ }
      try { material.customProgramCacheKey = chaveAnterior; } catch { /* idem */ }
      return false;
    }
    aplicados.set(material, { anterior, chaveAnterior, ligado, chaveLigada });
    total++;
    return true;
  }

  // C12: desfaz a injeção restaurando onBeforeCompile/cache key de
  // quem chamou. Retorna true só se estava aplicado. Atômico como o
  // aplicar: material congelado depois de aplicado lançava com o
  // registro já apagado/contado a menos, e reaplicar envolvia o
  // wrapper de novo (varying duplicado na compilação).
  function remover(material) {
    const registro = aplicados.get(material);
    if (!registro) return false;
    try {
      material.onBeforeCompile = registro.anterior;
      material.customProgramCacheKey = registro.chaveAnterior;
      material.needsUpdate = true;
    } catch {
      try { material.onBeforeCompile = registro.ligado; } catch { /* congelado */ }
      try { material.customProgramCacheKey = registro.chaveLigada; } catch { /* idem */ }
      return false;
    }
    aplicados.delete(material);
    total--;
    return true;
  }
  function removerTodos() {
    let removidos = 0;
    for (const material of [...aplicados.keys()]) if (remover(material)) removidos++;
    return removidos;
  }

  // Varre uma subárvore (setor de cidade, GLB autoral) aplicando em
  // todo material elegível. Retorna quantos entraram agora — a
  // integração chama nos pontos de criação/clone/streaming.
  function aplicarEmObjeto(raiz) {
    let novos = 0;
    raiz?.traverse?.((objeto) => {
      const materiais = Array.isArray(objeto.material)
        ? objeto.material : [objeto.material];
      for (const material of materiais) {
        if (material && aplicar(material)) novos++;
      }
    });
    return novos;
  }

  // Estado só entra pela régua SSOT (validarEstadoCeu, a mesma do
  // aplicarEstado do céu): direto aqui, null lançava e direção
  // esparsa/absurda ou força NaN envenenavam os uniforms
  // compartilhados (mix NaN no fragmento de todo material com fog).
  // Reprovado = no-op declarado, uniforms anteriores intactos.
  function atualizar(estado) {
    let direcaoSol; let corQuente; let corFria; let forca;
    try {
      if (!validarEstadoCeu(estado).ok) return false;
      direcaoSol = [estado.direcaoSol[0], estado.direcaoSol[1],
        estado.direcaoSol[2]];
      corQuente = estado.corFogQuente;
      corFria = estado.corFogFria;
      forca = estado.forcaFogDirecional;
    } catch { return false; } // getter que lança = estado quebrado
    // Getter mutante entre a validação e a leitura não envenena:
    // confere o capturado antes de tocar em qualquer uniform.
    if (!direcaoSol.every(Number.isFinite)
        || Math.abs(Math.hypot(...direcaoSol) - 1) > 1e-6
        || !Number.isInteger(corQuente) || corQuente < 0 || corQuente > 0xffffff
        || !Number.isInteger(corFria) || corFria < 0 || corFria > 0xffffff
        || !Number.isFinite(forca) || forca < 0 || forca > 1) return false;
    uniforms.uBoasFogDirecaoSol.value.set(...direcaoSol);
    uniforms.uBoasFogCorQuente.value.setHex(corQuente);
    uniforms.uBoasFogCorFria.value.setHex(corFria);
    uniforms.uBoasFogForca.value = forca;
    return true;
  }

  return {
    uniforms,
    aplicar,
    aplicarEmObjeto,
    remover,
    removerTodos,
    atualizar,
    snapshot: () => ({
      materiais: total,
      forca: uniforms.uBoasFogForca.value,
      direcaoSol: uniforms.uBoasFogDirecaoSol.value.toArray(),
    }),
  };
}

// C7: hook de setor do fog direcional INDEPENDENTE da vida visual.
// Antes o registro vivia dentro de if(visualLife) no main: com
// ?vida=0 (ou falha da vida visual) setor novo nunca recebia fog
// direcional — costura visível sem declaração. obterCeu é função
// porque o céu pode nascer depois do registro (closure viva);
// resumo recebe contador/erro próprios. aoCarregarSetor compõe
// extras do integrador (ex.: registrar materiais do spike) sem
// derrubar o fog se lançar — erro coletado no mesmo resumo.
export function criarHookFogSetorCeu(opcoes = {}) {
  // Opções não-objeto (null de save/URL/config) lançavam TypeError
  // opaco na desestruturação; fora do contrato vale o padrão
  // inteiro declarado (mesma régua de planoCsm2/configSombra).
  if (!opcoes || typeof opcoes !== 'object') opcoes = {};
  const { obterCeu = null, resumo = null, aoCarregarSetor = null } = opcoes;
  // Resumo/callbacks malformados não podem derrubar a carga que o
  // hook existe p/ proteger: resumo primitivo/congelado ou com
  // getter que lança fazia o próprio coletor de erro lançar p/ o
  // streaming, e contador/novos coagidos ('false'/NaN) envenenavam
  // o snapshot ('false2'/NaN). Fora do contrato = ausente/conta 0;
  // callback não-função idem, sem fingir erro de setor.
  const resumoOk = resumo && (typeof resumo === 'object'
    || typeof resumo === 'function') ? resumo : null;
  const obterCeuOk = typeof obterCeu === 'function' ? obterCeu : null;
  const aoCarregarSetorOk = typeof aoCarregarSetor === 'function'
    ? aoCarregarSetor : null;
  const contador = (valor) => (Number.isInteger(valor) && valor >= 0 ? valor : 0);
  const somarResumo = (campo, delta) => {
    if (!resumoOk) return;
    try { resumoOk[campo] = contador(resumoOk[campo]) + delta; } catch { /* resumo hostil */ }
  };
  const coletarErro = (erro) => {
    somarResumo('errosFogSetor', 1);
    if (!resumoOk) return;
    try {
      resumoOk.erroFogSetor = mensagemDeErro(erro).slice(0, 200);
    } catch { /* resumo hostil */ }
  };
  return {
    onLoaded(entry, sectorScene) {
      try {
        const novos = contador(
          obterCeuOk?.()?.aplicarFogEmObjeto(sectorScene) ?? 0);
        somarResumo('materiaisFogSetor', novos);
      } catch (erro) {
        coletarErro(erro);
      }
      // O extra do integrador (spike/sombras) também não pode lançar
      // p/ fora: quem chama é o streaming de setores, e a exceção
      // derrubava a conclusão da carga mesmo com o fog já aplicado.
      try {
        aoCarregarSetorOk?.(entry, sectorScene);
      } catch (erro) {
        coletarErro(erro);
      }
    },
  };
}

// --- Nuvens fbm 2D no domo (item 5) ---------------------------------
const GLSL_NUVENS = /* glsl */`
uniform sampler2D uBoasNuvemRuido;
uniform float uBoasNuvemAtiva;
uniform float uBoasNuvemLimiar;
uniform float uBoasNuvemSuavidade;
uniform float uBoasNuvemOpacidade;
uniform float uBoasNuvemSilver;
uniform float uBoasNuvemTempo;
uniform float uBoasNuvemEscala;
uniform vec2 uBoasNuvemVento;
uniform vec3 uBoasNuvemCorClara;
uniform vec3 uBoasNuvemCorSombra;
uniform vec3 uBoasNuvemCorSol;

vec3 boasNuvens( vec3 direcao, vec3 direcaoSol, vec3 corCeu ) {
  if ( uBoasNuvemAtiva < 0.5 || direcao.y < -0.02 ) return corCeu;
  // Plano de nuvem: zenite no centro, horizonte comprime e some no
  // fade abaixo (sem costura domo x fog).
  vec2 uv = direcao.xz / ( direcao.y + 0.18 ) * uBoasNuvemEscala
    + uBoasNuvemVento * uBoasNuvemTempo;
  vec4 warp = texture2D( uBoasNuvemRuido, uv * 0.5 );
  vec2 uvWarp = uv + ( warp.gb - 0.5 ) * 0.45;
  vec4 ruido = texture2D( uBoasNuvemRuido, uvWarp );
  float campo = ruido.r * 0.82 + ruido.a * 0.18;
  float densidade = smoothstep( uBoasNuvemLimiar,
    uBoasNuvemLimiar + uBoasNuvemSuavidade, campo );
  if ( densidade <= 0.001 ) return corCeu;
  // Sombreamento barato: gradiente do campo na direcao do sol
  // (amostra deslocada; lado do sol claro, base fria).
  vec2 solXZ = normalize( direcaoSol.xz + vec2( 0.0001 ) );
  float campoSol = texture2D( uBoasNuvemRuido, uvWarp + solXZ * 0.035 ).r * 0.82
    + ruido.a * 0.18;
  float luz = clamp( 0.5 + ( campo - campoSol ) * 3.0, 0.0, 1.0 );
  vec3 cor = mix( uBoasNuvemCorSombra, uBoasNuvemCorClara, luz );
  // Silver lining: borda fina (densidade ~0,5) olhando p/ o sol.
  float cosTheta = dot( direcao, direcaoSol );
  float borda = densidade * ( 1.0 - densidade ) * 4.0;
  cor += uBoasNuvemCorSol
    * ( pow( max( cosTheta, 0.0 ), 6.0 ) * borda * uBoasNuvemSilver * 0.6 );
  float horizonte = smoothstep( -0.01, 0.16, direcao.y );
  float alfa = densidade * uBoasNuvemOpacidade * horizonte;
  return mix( corCeu, cor, alfa );
}
`;
const ANCORA_NUVEM_SKY = 'gl_FragColor = vec4( retColor, 1.0 );';

export function criarCeuThree(opcoes = {}) {
  if (!opcoes || typeof opcoes !== 'object') opcoes = {};
  let {
  scene,
  renderer = null,
  camera = null,
  luzSol = null,
  luzHemisferio = null,
  clima = 'dia',
  hora = null,
  diaDoAno = 351,
  escalaDomo = null,
  distanciaLuzSol = 260,
  aplicarExposicao = true,
  aplicarFog = true,
  // IBL (item 3). ibl=false desliga (tier baixo/debug ?ibl=0 na
  // integração); criarPMREM injetável p/ teste headless sem WebGL.
  ibl = true,
  // Nuvens fbm 2D (item 5). nuvens=false nem injeta o shader (zero
  // custo, domo idêntico ao item 2); tamanhoRuidoNuvem 128 é o
  // degrau de boot/tier baixo.
  nuvens = true,
  tamanhoRuidoNuvem = 256,
  escalaNuvem = 0.35,
  tamanhoIBL = 256,
  sigmaIBL = 0.04, // espalha o disco solar no env (menos pico especular)
  criarPMREM = null,
  // Tier de qualidade (item 8): objeto de TIERS_CEU
  // (qualidadeAdaptativa.js, fonte única) ou null = padrões acima.
  tier = null,
  } = opcoes;
  if (!scene?.add) throw new Error('criarCeuThree: scene obrigatoria');
  // Fronteira booleana estrita (família URL/save): 'false' truthy não
  // liga nuvem/IBL nem autoriza tocar fog/exposição da cena.
  aplicarExposicao = aplicarExposicao === true;
  aplicarFog = aplicarFog === true;
  ibl = ibl === true;
  nuvens = nuvens === true;
  escalaDomo = numeroNaFaixa(
    escalaDomo, escalaDomoParaFar(camera?.far), Number.MIN_VALUE, 50000);
  distanciaLuzSol = numeroNaFaixa(distanciaLuzSol, 260, Number.MIN_VALUE, 50000);
  escalaNuvem = numeroNaFaixa(escalaNuvem, 0.35, Number.MIN_VALUE, 10);
  sigmaIBL = numeroNaFaixa(sigmaIBL, 0.04, 0, 1);
  tier = tierCanonico(tier); // forjado/inválido = padrões declarados

  // C12: estado anterior da cena/luzes/renderer, fotografado ANTES de
  // aplicar o primeiro estado, p/ o dispose restaurar (como já era
  // feito com scene.environment). Sem isso recriar o céu empilhava
  // fog/fundo/exposição/luzes do céu morto.
  const anterior = {
    fog: scene.fog
      ? { objeto: scene.fog, cor: scene.fog.color?.getHex?.() ?? null,
          near: scene.fog.near, far: scene.fog.far }
      : null,
    background: scene.background?.isColor
      ? { objeto: scene.background, cor: scene.background.getHex() }
      : (scene.background ?? null),
    exposicao: renderer?.toneMappingExposure ?? null,
    luzSol: luzSol ? { posicao: luzSol.position.toArray(),
      cor: luzSol.color.getHex(), intensidade: luzSol.intensity } : null,
    luzHemisferio: luzHemisferio ? { cor: luzHemisferio.color.getHex(),
      intensidade: luzHemisferio.intensity } : null,
  };
  let descartado = false;

  const domo = new Sky();
  domo.name = NOME_CEU_PREETHAM;
  domo.scale.setScalar(escalaDomo ?? escalaDomoParaFar(camera?.far));
  domo.frustumCulled = false;
  domo.renderOrder = -10; // desenha primeiro; depthWrite já é false no addon
  // Reflexo planar deve refletir o domo real (ganho colateral na água):
  // fica na layer 0, fora das listas de exclusão do reflexo-three.
  scene.add(domo);

  // Fog direcional (item 4): uniforms vivos a cada aplicarEstado;
  // materiais entram via aplicarFogMaterial/aplicarFogEmObjeto.
  const fogDirecional = criarFogDirecional();

  // Nuvens (item 5): injeta a camada no fragmento do Sky, antes do
  // tonemapping (mesmo espaço do retColor do Preetham). Âncora
  // ausente (addon mudou) = nuvem inativa DECLARADA, céu intacto.
  let nuvensAtivas = false;
  let erroNuvem = null;
  let texturaRuidoNuvem = null;
  // Tier aplicado (item 8): null = padrões de criação declarados.
  let tierAtual = null;
  let ruidoAtual = { tamanho: tamanhoRuidoNuvem, oitavas: 4 };
  function subirRuidoNuvem({ tamanho: tam, oitavas }) {
    const ruido = gerarRuidoNuvem({ tamanho: tam, oitavas });
    const textura = new THREE.DataTexture(
      ruido.dados, ruido.tamanho, ruido.tamanho, THREE.RGBAFormat);
    textura.wrapS = THREE.RepeatWrapping;
    textura.wrapT = THREE.RepeatWrapping;
    textura.magFilter = THREE.LinearFilter;
    textura.minFilter = THREE.LinearMipmapLinearFilter;
    textura.generateMipmaps = true;
    textura.colorSpace = THREE.NoColorSpace; // dado, não cor
    textura.needsUpdate = true;
    const antiga = texturaRuidoNuvem;
    texturaRuidoNuvem = textura;
    uniformsNuvem.uBoasNuvemRuido.value = textura;
    antiga?.dispose?.();
    ruidoAtual = { tamanho: ruido.tamanho, oitavas: ruido.oitavas };
  }
  let tempoNuvem = 0;
  const uniformsNuvem = {
    uBoasNuvemRuido: { value: null },
    uBoasNuvemAtiva: { value: 1 },
    uBoasNuvemLimiar: { value: 0.5 },
    uBoasNuvemSuavidade: { value: 0.22 },
    uBoasNuvemOpacidade: { value: 0 },
    uBoasNuvemSilver: { value: 0 },
    uBoasNuvemTempo: { value: 0 },
    uBoasNuvemEscala: { value: escalaNuvem },
    uBoasNuvemVento: { value: new THREE.Vector2(0, 0) },
    uBoasNuvemCorClara: { value: new THREE.Color(0xffffff) },
    uBoasNuvemCorSombra: { value: new THREE.Color(0x8fa5b5) },
    uBoasNuvemCorSol: { value: new THREE.Color(0xfff0d5) },
  };
  if (nuvens !== false) {
    if (domo.material.fragmentShader.includes(ANCORA_NUVEM_SKY)) {
      subirRuidoNuvem({ tamanho: tamanhoRuidoNuvem, oitavas: 4 });
      Object.assign(domo.material.uniforms, uniformsNuvem);
      domo.material.fragmentShader = GLSL_NUVENS + domo.material.fragmentShader.replace(
        ANCORA_NUVEM_SKY,
        'retColor = boasNuvens( direction, vSunDirection, retColor );\n\t\t\t'
        + ANCORA_NUVEM_SKY);
      nuvensAtivas = true;
    } else {
      erroNuvem = 'ancora-sky-ausente';
      console.warn('ceu-three: nuvens inativas (ancora do Sky ausente); domo Preetham intacto');
    }
  }

  if (tier && nuvensAtivas
    && (tier.tamanhoRuidoNuvem !== ruidoAtual.tamanho || tier.oitavasNuvem !== ruidoAtual.oitavas)) {
    subirRuidoNuvem({ tamanho: tier.tamanhoRuidoNuvem, oitavas: tier.oitavasNuvem });
  }
  if (tier) tierAtual = { ...tier };

  // --- IBL PMREM -----------------------------------------------------
  // environment anterior (se houver) é de quem chamou: guardado p/
  // restaurar no dispose/desligar, nunca descartado por nós.
  const environmentAnterior = scene.environment ?? null;
  const intensidadeEnvironmentAnterior = scene.environmentIntensity ?? 1;
  let tamanho = normalizarTamanhoIBL(tier?.tamanhoIBL || tamanhoIBL);
  // Opt-out de criação (?ibl=0) é separado do tier: aplicarTierCeu
  // com pmrem=true religava o IBL que o usuário desligou (o main
  // aplica o tier logo após criar). Tier só modula quem permitiu;
  // definirIBLHabilitado explícito muda a permissão.
  let iblPermitido = ibl !== false;
  let iblHabilitado = iblPermitido && tier?.pmrem !== false;
  let pmrem = null;
  let alvoIBL = null; // WebGLRenderTarget nosso (descartar ao trocar)
  let chaveAtualIBL = null;
  let geracoesIBL = 0;
  let erroIBL = null;
  let chaveErroIBL = null; // nao repetir PMREM que ja falhou p/ mesma chave
  let avisouErroIBL = false;
  let texturaInstaladaIBL = null; // identidade do que instalamos

  // Alvo anterior continua valido se uma regeneracao falhar: ativo =
  // tem textura nossa instalada (erro fica declarado no snapshot).
  const iblAtivo = () => Boolean(iblHabilitado && alvoIBL);

  function registrarErroIBL(erro, { avisar = true } = {}) {
    erroIBL = mensagemDeErro(erro);
    if (avisar && !avisouErroIBL) {
      avisouErroIBL = true;
      console.warn(`ceu-three: IBL PMREM inativo (${erroIBL}); vale calibracao sem IBL`);
    }
  }

  // Gera (ou regenera) o PMREM do domo atual. Uniforms do domo já
  // devem estar no estado novo. Retorna true se gerou agora.
  function gerarIBL(estado, { forcar = false } = {}) {
    if (!iblHabilitado) return false;
    const chave = chaveIBL(estado);
    if (!forcar && alvoIBL && chave === chaveAtualIBL) return false;
    if (!forcar && chave === chaveErroIBL) return false;
    if (!criarPMREM && !renderer?.isWebGLRenderer) {
      chaveErroIBL = chave;
      registrarErroIBL('sem-renderer-webgl', { avisar: false }); // headless esperado
      return false;
    }
    try {
      pmrem ??= criarPMREM ? criarPMREM(renderer) : new THREE.PMREMGenerator(renderer);
      // Cena de captura só com clone do domo (material/uniforms
      // compartilhados, escala pequena dentro do far da cube camera):
      // sem cidade, sem nuvens, sem mexer no domo da cena principal.
      const cenaCaptura = new THREE.Scene();
      const domoCaptura = domo.clone();
      domoCaptura.position.set(0, 0, 0);
      domoCaptura.scale.setScalar(50);
      cenaCaptura.add(domoCaptura);
      // Nuvens fora da captura: IBL é do domo limpo (item 3 não
      // muda com o item 5). fromScene é síncrono: desliga e restaura.
      const nuvemAtivaAntes = uniformsNuvem.uBoasNuvemAtiva.value;
      uniformsNuvem.uBoasNuvemAtiva.value = 0;
      let novoAlvo;
      try {
        novoAlvo = pmrem.fromScene(cenaCaptura, sigmaIBL, 0.1, 100, { size: tamanho });
      } finally {
        uniformsNuvem.uBoasNuvemAtiva.value = nuvemAtivaAntes;
      }
      cenaCaptura.remove(domoCaptura); // geometria/material são do domo: não descartar
      if (!novoAlvo?.texture) throw new Error('pmrem-sem-textura');
      const alvoAntigo = alvoIBL;
      alvoIBL = novoAlvo;
      chaveAtualIBL = chave;
      geracoesIBL++;
      erroIBL = null;
      chaveErroIBL = null;
      scene.environment = novoAlvo.texture;
      texturaInstaladaIBL = novoAlvo.texture;
      alvoAntigo?.dispose?.();
      return true;
    } catch (erro) {
      // Falha não derruba o céu: mantém alvo anterior se houver e
      // declara no snapshot; calibração segue a do IBL só se ativo.
      chaveErroIBL = chave;
      registrarErroIBL(erro);
      return false;
    }
  }

  function desligarIBL() {
    alvoIBL?.dispose?.();
    alvoIBL = null;
    chaveAtualIBL = null;
    // So restaura se o vigente ainda for a textura que instalamos:
    // environment trocado por fora depois da instalacao nao e nosso
    // p/ desfazer — o booleano antigo restaurava o anterior por
    // cima do environment/intensidade de terceiro ao desligar/
    // dispose (mesma regua de identidade do fog/fundo no dispose).
    if (texturaInstaladaIBL && scene.environment === texturaInstaladaIBL) {
      scene.environment = environmentAnterior;
      scene.environmentIntensity = intensidadeEnvironmentAnterior;
    }
    texturaInstaladaIBL = null;
  }

  let estadoAtual = null;
  let calibracaoAtual = null;
  // Fog/fundo criados por nós (quando a cena não tinha, ou o anterior
  // sumiu): dispose só desfaz se o objeto vigente ainda for o nosso —
  // troca externa posterior não é nossa p/ apagar. fogNosso/fundoNosso
  // são a identidade que o aplicarEstado pode mutar (anterior da
  // criação ou criado por nós): objeto trocado por fora no meio da
  // vida é de outro dono e não é mutado nem substituído (mesma régua
  // do setClima da vida visual) — antes o definirClima reescrevia
  // cor/near/far do fog externo e trocava a textura de fundo externa
  // por cor, e o dispose "preservava" o objeto já adulterado/perdido.
  let fogCriado = null;
  let fundoCriado = null;
  let fogNosso = anterior.fog?.objeto ?? null;
  let fundoNosso = anterior.background?.objeto ?? anterior.background ?? null;

  function aplicarEstado(estado, opcoes = {}) {
    if (!opcoes || typeof opcoes !== 'object') opcoes = {};
    const { forcarIBL = false, adiarIBL = false } = opcoes;
    // Dispose é terminal: céu morto não volta a escrever fog/fundo/
    // luzes/exposição da cena (definirClima pós-dispose ressuscitava).
    if (descartado) return estadoAtual;
    const validacao = validarEstadoCeu(estado);
    if (!validacao.ok) {
      throw new Error(`criarCeuThree: estado invalido (${validacao.erros.join(', ')})`);
    }
    estadoAtual = estado;
    const u = domo.material.uniforms;
    u.turbidity.value = estado.turbidity;
    u.rayleigh.value = estado.rayleigh;
    u.mieCoefficient.value = estado.mieCoefficient;
    u.mieDirectionalG.value = estado.mieDirectionalG;
    u.sunPosition.value.set(...estado.direcaoSol);

    // IBL depois dos uniforms (captura lê o domo novo) e antes das
    // luzes (calibração depende de o IBL estar ativo de verdade).
    if (!adiarIBL) gerarIBL(estado, { forcar: forcarIBL });
    calibracaoAtual = calibracaoIluminacao(estado, { iblAtivo: iblAtivo() });
    // Intensidade so sobre a nossa textura instalada: environment
    // de terceiro no lugar nao recebe a calibracao do nosso IBL.
    if (iblAtivo() && scene.environment === texturaInstaladaIBL) {
      scene.environmentIntensity = calibracaoAtual.intensidadeIBL;
    }

    // Fundo = cor do horizonte: cobre abaixo do horizonte e qualquer
    // falha do domo sem costura com o fog. Só no fundo nosso (ou na
    // ausência dele, que recria): fundo de terceiro trocado no meio
    // da vida fica intacto. Fundo não-cor da criação (textura) é
    // substituído e devolvido no dispose, como já era.
    if (scene.background === fundoNosso && scene.background?.isColor) {
      scene.background.setHex(estado.corHorizonte);
    } else if (scene.background === fundoNosso || scene.background == null) {
      fundoCriado = new THREE.Color(estado.corHorizonte);
      fundoNosso = fundoCriado;
      scene.background = fundoCriado;
    }

    if (aplicarFog) {
      if (!scene.fog) {
        fogCriado = new THREE.Fog(estado.corFog, estado.fogNear, estado.fogFar);
        fogNosso = fogCriado;
        scene.fog = fogCriado;
      }
      if (scene.fog === fogNosso) {
        scene.fog.color.setHex(estado.corFog);
        scene.fog.near = estado.fogNear;
        scene.fog.far = estado.fogFar;
      }
    }

    if (luzSol) {
      // Mesmo vetor do domo/água/cáusticas: mata os três sóis.
      const alvo = luzSol.target?.position ?? { x: 0, y: 0, z: 0 };
      luzSol.position.set(
        alvo.x + estado.direcaoSol[0] * distanciaLuzSol,
        alvo.y + estado.direcaoSol[1] * distanciaLuzSol,
        alvo.z + estado.direcaoSol[2] * distanciaLuzSol,
      );
      luzSol.color.setHex(estado.corSol);
      luzSol.intensity = calibracaoAtual.intensidadeSol;
    }
    if (luzHemisferio) {
      luzHemisferio.color.setHex(estado.corCeuHemi);
      luzHemisferio.intensity = calibracaoAtual.intensidadeHemi;
      // groundColor fica como quem chamou calibrou (não é do céu) —
      // é o bounce do solo que o hemi residual representa com IBL.
    }
    if (aplicarExposicao && renderer) {
      renderer.toneMappingExposure = calibracaoAtual.exposicao;
    }
    // Fog direcional + nuvens seguem o mesmo estado (vivo: clima,
    // hora e mistura movem os dois sem tocar material/domo de novo).
    fogDirecional.atualizar(estado);
    if (nuvensAtivas) {
      uniformsNuvem.uBoasNuvemLimiar.value = estado.limiarNuvem;
      uniformsNuvem.uBoasNuvemSuavidade.value = estado.suavidadeNuvem;
      uniformsNuvem.uBoasNuvemOpacidade.value = estado.opacidadeNuvem;
      uniformsNuvem.uBoasNuvemSilver.value = estado.forcaSilverLining;
      uniformsNuvem.uBoasNuvemVento.value.set(...estado.ventoNuvem);
      uniformsNuvem.uBoasNuvemCorClara.value.setHex(estado.corNuvemClara);
      uniformsNuvem.uBoasNuvemCorSombra.value.setHex(estado.corNuvemSombra);
      uniformsNuvem.uBoasNuvemCorSol.value.setHex(estado.corSol);
    }
    return estadoAtual;
  }

  aplicarEstado(estadoCeu({ clima, hora, diaDoAno }));

  return {
    objeto: domo,
    estado: () => estadoAtual,
    calibracao: () => ({ ...calibracaoAtual }),

    // Troca de clima/hora: recalcula do núcleo e reaplica tudo (chamar
    // DEPOIS de visualLife.setClima, que ainda escreve fog/fundo da
    // paleta antiga — o céu é a fonte viva, a paleta vira legado).
    // Regenera o PMREM só se a chave mudou (clima sempre muda).
    definirClima(novoClima, opcoes = {}) {
      if (!opcoes || typeof opcoes !== 'object') opcoes = {};
      const { hora: novaHora = null, diaDoAno: novoDia = null } = opcoes;
      // Preserva a hora viva (simétrico a definirHora): trocar clima
      // via settings não pode resetar ?hora/ciclo p/ o preset (C6).
      return aplicarEstado(estadoCeu({
        clima: novoClima,
        hora: Number.isFinite(novaHora) ? novaHora : estadoAtual.hora,
        diaDoAno: novoDia ?? estadoAtual.diaDoAno,
      }));
    },
    definirHora(novaHora, opcoes = {}) {
      if (!opcoes || typeof opcoes !== 'object') opcoes = {};
      const { clima: novoClima = null, diaDoAno: novoDia = null } = opcoes;
      return aplicarEstado(estadoCeu({
        clima: novoClima ?? estadoAtual.clima,
        // Hora inválida preserva a viva (não reseta p/ o preset).
        hora: Number.isFinite(novaHora) ? novaHora : estadoAtual.hora,
        diaDoAno: novoDia ?? estadoAtual.diaDoAno,
      }));
    },
    // Transição suave entre estados (ciclo do dia / troca de clima sem
    // salto): quem chama anima t 0->1. PMREM adiado durante a mistura
    // (hitch por frame não) e regenerado no t final se a chave mudou.
    aplicarMistura(estadoA, estadoB, t) {
      const fim = !(t > 0 && t < 1);
      return aplicarEstado(mesclarEstadosCeu(estadoA, estadoB, t), { adiarIBL: !fim });
    },
    aplicarEstado,

    // Regeneração manual (boot tardio do renderer, troca de tier).
    atualizarIBL(opcoes = {}) {
      if (!opcoes || typeof opcoes !== 'object') opcoes = {};
      const { forcar = true } = opcoes;
      if (descartado) return false;
      const gerou = gerarIBL(estadoAtual, { forcar });
      if (gerou || forcar) aplicarEstado(estadoAtual, { adiarIBL: true });
      return gerou;
    },
    // Liga/desliga o IBL (tier baixo item 8 / debug): desligar
    // restaura environment anterior e a calibração sem IBL.
    // Tier de qualidade (item 8): aplica TIERS_CEU do adaptativo
    // sem recompilar shader — regenera ruído só se tamanho/oitavas
    // mudaram, PMREM liga/desliga e troca de tamanho com geração
    // forçada. mapaSombra volta no retorno p/ o integrador aplicar
    // na luz (item 6); céu não mexe em shadowMap.
    aplicarTierCeu(tierPedido) {
      if (descartado) return tierAtual;
      const novoTier = tierCanonico(tierPedido);
      if (!novoTier) return tierAtual;
      const mudouRuido = nuvensAtivas
        && (novoTier.tamanhoRuidoNuvem !== ruidoAtual.tamanho
          || novoTier.oitavasNuvem !== ruidoAtual.oitavas);
      if (mudouRuido) {
        subirRuidoNuvem({ tamanho: novoTier.tamanhoRuidoNuvem, oitavas: novoTier.oitavasNuvem });
      }
      const tamanhoNovo = novoTier.pmrem === false
        ? tamanho : normalizarTamanhoIBL(novoTier.tamanhoIBL || tamanho);
      const mudouTamanho = tamanhoNovo !== tamanho;
      tamanho = tamanhoNovo;
      tierAtual = { ...novoTier };
      if (novoTier.pmrem === false || !iblPermitido) {
        if (iblHabilitado) { iblHabilitado = false; desligarIBL(); }
        aplicarEstado(estadoAtual, { adiarIBL: true });
      } else {
        iblHabilitado = true;
        aplicarEstado(estadoAtual, { forcarIBL: mudouTamanho });
      }
      return { ...tierAtual, ruido: { ...ruidoAtual }, iblAtivo: iblAtivo() };
    },
    tierCeu: () => (tierAtual ? { ...tierAtual } : null),
    definirIBLHabilitado(habilitado) {
      if (descartado) return false;
      iblPermitido = habilitado === true; // 'false' não religa o IBL
      // Explícito muda a PERMISSÃO, não o tier: com tier media
      // (pmrem:false) religar aqui gerava PMREM 256 no nível que
      // existe p/ desligá-lo (snapshot tier media + IBL ativo).
      // Habilitado = permissão E tier; subir o tier depois religa
      // pela permissão já registrada (aplicarTierCeu).
      iblHabilitado = iblPermitido && tierAtual?.pmrem !== false;
      if (!iblHabilitado) desligarIBL();
      aplicarEstado(estadoAtual, { adiarIBL: !iblHabilitado });
      return iblAtivo();
    },

    // Fog direcional (item 4): registrar material/subárvore nos
    // pontos de criação, clone e streaming da cidade.
    aplicarFogMaterial: (material) => !descartado && fogDirecional.aplicar(material),
    aplicarFogEmObjeto: (raiz) => (descartado ? 0 : fogDirecional.aplicarEmObjeto(raiz)),
    fogDirecional: () => fogDirecional.snapshot(),

    // Liga/desliga a camada de nuvem sem recompilar (tier/debug).
    definirNuvensHabilitadas(habilitado) {
      if (descartado) return false;
      uniformsNuvem.uBoasNuvemAtiva.value = habilitado === true ? 1 : 0;
      return nuvensAtivas && uniformsNuvem.uBoasNuvemAtiva.value === 1;
    },

    // Segue a câmera (xz basta p/ matar parallax/clipping; y junto é
    // inofensivo e cobre top-down alto) e avança a deriva das nuvens
    // com o tempo decorrido (s). Chamar 1×/frame antes do render.
    atualizar(cameraAtual = camera, tempoSegundos = null) {
      if (descartado) return;
      const pos = cameraAtual?.position;
      // Câmera quebrada num quadro (NaN/undefined/string da família
      // save/URL, ou finito absurdo) ia crua p/ o domo: posição NaN
      // apaga o céu inteiro (vértice NaN) e 1e308 o joga p/ fora do
      // far. Só move com coordenada sã nos tetos da câmera (50 km
      // xz, 5 km y); fora disso o domo fica na última posição sã.
      const coordSa = (v, teto) => Number.isFinite(v) && Math.abs(v) <= teto;
      if (pos && coordSa(pos.x, 50000) && coordSa(pos.y, 5000)
          && coordSa(pos.z, 50000)) {
        domo.position.set(pos.x, pos.y, pos.z);
      }
      if (Number.isFinite(tempoSegundos)) {
        // Wrap em 10000 s: vento×10000 é inteiro em todos os presets
        // (textura repete a cada 1 uv), então sem salto visual e sem
        // perder precisão float32 do uniform em sessão longa.
        tempoNuvem = ((tempoSegundos % 10000) + 10000) % 10000;
        uniformsNuvem.uBoasNuvemTempo.value = tempoNuvem;
      }
    },

    // Snapshot p/ gate humano conferir sem abrir o código (relatório §4).
    snapshot: () => ({
      enabled: !descartado,
      clima: estadoAtual.clima,
      hora: estadoAtual.hora,
      diaDoAno: estadoAtual.diaDoAno,
      elevacaoDeg: estadoAtual.elevacaoDeg,
      azimuteDeg: estadoAtual.azimuteDeg,
      direcaoSol: [...estadoAtual.direcaoSol],
      turbidity: estadoAtual.turbidity,
      rayleigh: estadoAtual.rayleigh,
      coberturaNuvem: estadoAtual.coberturaNuvem,
      exposicao: calibracaoAtual.exposicao,
      intensidadeSol: calibracaoAtual.intensidadeSol,
      intensidadeHemi: calibracaoAtual.intensidadeHemi,
      escalaDomo: domo.scale.x,
      fog: {
        near: estadoAtual.fogNear,
        far: estadoAtual.fogFar,
        ...fogDirecional.snapshot(),
      },
      nuvens: {
        ativa: nuvensAtivas && uniformsNuvem.uBoasNuvemAtiva.value === 1,
        cobertura: estadoAtual.coberturaNuvem,
        limiar: estadoAtual.limiarNuvem,
        opacidade: estadoAtual.opacidadeNuvem,
        silverLining: estadoAtual.forcaSilverLining,
        vento: [...estadoAtual.ventoNuvem],
        tempo: tempoNuvem,
        texturaRuido: texturaRuidoNuvem?.image?.width ?? 0,
        erro: erroNuvem,
      },
      tier: tierAtual ? { ...tierAtual, ruido: { ...ruidoAtual } } : null,
      ibl: {
        permitido: iblPermitido,
        habilitado: iblHabilitado,
        ativo: iblAtivo(),
        intensidade: iblAtivo() ? calibracaoAtual.intensidadeIBL : 0,
        tamanho,
        chave: chaveAtualIBL,
        geracoes: geracoesIBL,
        erro: erroIBL,
      },
    }),

    // C12: dispose completo e idempotente — despatcha materiais do
    // fog direcional e restaura fog/fundo/exposição/luzes ao estado
    // anterior à criação (só o que ainda é o objeto que tocamos;
    // troca externa posterior não é nossa p/ desfazer).
    dispose() {
      if (descartado) return;
      descartado = true;
      fogDirecional.removerTodos();
      desligarIBL();
      if (aplicarFog) {
        if (fogCriado && scene.fog === fogCriado) {
          // O vigente é o nosso: volta o anterior (se havia) ou nada.
          scene.fog = anterior.fog?.objeto ?? null;
          if (anterior.fog) {
            if (anterior.fog.cor !== null) scene.fog.color.setHex(anterior.fog.cor);
            scene.fog.near = anterior.fog.near;
            scene.fog.far = anterior.fog.far;
          }
        } else if (anterior.fog && scene.fog === anterior.fog.objeto) {
          if (anterior.fog.cor !== null) scene.fog.color.setHex(anterior.fog.cor);
          scene.fog.near = anterior.fog.near;
          scene.fog.far = anterior.fog.far;
        }
        // Fog vigente de terceiro: preservado, não é nosso p/ apagar.
      }
      if (fundoCriado && scene.background === fundoCriado) {
        scene.background = anterior.background?.objeto
          ?? anterior.background ?? null;
        if (anterior.background?.objeto) {
          scene.background.setHex(anterior.background.cor);
        }
      } else if (anterior.background?.objeto
        && scene.background === anterior.background.objeto) {
        scene.background.setHex(anterior.background.cor);
      }
      // Fundo vigente de terceiro: preservado idem.
      if (aplicarExposicao && renderer && anterior.exposicao !== null) {
        renderer.toneMappingExposure = anterior.exposicao;
      }
      if (luzSol && anterior.luzSol) {
        luzSol.position.set(...anterior.luzSol.posicao);
        luzSol.color.setHex(anterior.luzSol.cor);
        luzSol.intensity = anterior.luzSol.intensidade;
      }
      if (luzHemisferio && anterior.luzHemisferio) {
        luzHemisferio.color.setHex(anterior.luzHemisferio.cor);
        luzHemisferio.intensity = anterior.luzHemisferio.intensidade;
      }
      texturaRuidoNuvem?.dispose?.();
      texturaRuidoNuvem = null;
      pmrem?.dispose?.();
      pmrem = null;
      domo.removeFromParent();
      domo.geometry.dispose();
      domo.material.dispose();
    },
  };
}
