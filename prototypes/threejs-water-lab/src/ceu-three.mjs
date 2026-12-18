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
// Item 2 da pesquisa Reddit (2026-12-18) somou forward-scatter
// (pow do mu tingindo p/ o quente) e fog de altura barato
// (névoa sobre a baía, força por tier em TIERS_CEU.fogAltura).
//
// Dither 1/255 pós-ACES (item 1 da mesma pesquisa): IGN
// (interleaved gradient noise) somado DEPOIS do colorspace no
// domo — mata o banding do gradiente do céu por ~3 ALU, sem
// passe novo. Força por tier (TIERS_CEU.dither, 1 em todos:
// banding é pior na resolução baixa). Água tem o mesmo dither
// no próprio shader (water.js); cidade é textura/detalhe e
// não é superfície lisa de gradiente.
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
  calibracaoIluminacao, campoOpcoesCeu, chaveIBL, estadoCeu,
  gerarRuidoNuvem, mesclarEstadosCeu, normalizarTamanhoRuidoNuvem,
  validarEstadoCeu,
} from './ceu-core.mjs';
import { TIERS_CEU } from './qualidadeAdaptativa.js';
import { mensagemDeErro } from './bootScreen.js';
import { chaveProgramaAnterior } from './espuma-margem.mjs';

// Tier válido é o da tabela SSOT, pelo nome: objeto forjado/velho
// ({}, NaN nos campos) envenenava tierAtual/ruido e devolvia
// mapaSombra NaN p/ o integrador. Desconhecido = recusa sem tocar
// no estado (fail-closed, como tier não-objeto já era). Nível lido
// protegido e só texto: getter hostil/proxy revogado em `nivel`
// lançava o erro cru na criação e no aplicarTierCeu, e nível
// coagido ({toString:()=>'media'}) escolhia tier sem declarar.
const tierCanonico = (tier) => {
  if (!tier || typeof tier !== 'object') return null;
  const nivel = campoOpcoesCeu(tier, 'nivel', null);
  return typeof nivel === 'string' && Object.hasOwn(TIERS_CEU, nivel)
    ? TIERS_CEU[nivel] : null;
};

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

// Fronteira da cena no adaptador: campo que lança (getter hostil,
// proxy revogado) vale ilegível declarado — distinto de ausente —
// e escrita que lança/engole (objeto congelado, setter hostil) vale
// sem aquela marca, sem derrubar a travessia inteira nem o vizinho
// são ao lado. Mesma régua dos adaptadores irmãos (sombra/espuma).
const ILEGIVEL_CEU = Symbol('ilegivel-ceu');
function lerCeu(objeto, chave) {
  try { return objeto?.[chave]; } catch { return ILEGIVEL_CEU; }
}
// Teto de fotografia da lista (mesma régua das listas irmãs):
// children/material esparso com length de dezenas de milhões
// (dado corrompido/hostil) travava a varredura do setor por
// dezenas de segundos fotografando buraco. A leitura para no
// teto — item são dentro dele segue entrando; setor real tem
// ordens de magnitude menos filhos/materiais que isto, em
// qualquer tier (GTX 750 é piso, não teto).
const ITENS_CEU_MAX = 1_000_000;
function itensCeu(valor) {
  let lista;
  try { lista = Array.isArray(valor) ? valor : null; } catch { return null; }
  if (!lista) return null;
  const tamanho = lerCeu(lista, 'length');
  if (!Number.isInteger(tamanho) || tamanho < 0) return null;
  const itens = [];
  const teto = Math.min(tamanho, ITENS_CEU_MAX);
  for (let i = 0; i < teto; i++) itens.push(lerCeu(lista, i));
  return itens;
}
// Travessia própria pelos filhos fotografados: o traverse do Three
// lê name/children crus e um nó hostil (getter em name/children,
// legado congelado) abortava a varredura no meio — o legado são ao
// lado seguia visível e o material são do setor sem fog direcional,
// e no main a exceção ainda desligava o céu inteiro da sessão.
// Nó ilegível vale sem prova e pula só ele/a subárvore dele.
function percorrerCeu(raiz, visitar) {
  const vistos = new Set();
  // Pilha explícita, não recursão: cadeia de filhos profunda
  // (hierarquia corrompida/hostil) estourava a pilha com
  // RangeError escapando da varredura inteira — ocultar legado
  // e fog do setor caíam com o erro cru. Pré-ordem preservada
  // empilhando os filhos ao contrário.
  const pilha = [raiz];
  while (pilha.length > 0) {
    const objeto = pilha.pop();
    if (!objeto || (typeof objeto !== 'object'
      && typeof objeto !== 'function') || vistos.has(objeto)) continue;
    vistos.add(objeto);
    try { visitar(objeto); } catch { /* nó hostil não derruba irmãos */ }
    const filhos = itensCeu(lerCeu(objeto, 'children')) ?? [];
    for (let i = filhos.length - 1; i >= 0; i--) pilha.push(filhos[i]);
  }
}

// Descarte de recurso nosso (alvo PMREM, textura de ruído, domo):
// dispose que lança/ilegível vale sem aquele descarte, nunca aborta
// a transição inteira — desligar o IBL lançava antes de restaurar o
// environment, regenerar declarava erro com o alvo novo já instalado
// e o dispose terminal morria antes de tirar o domo da cena (retry
// era no-op e o céu morto seguia visível).
function descartarCeu(recurso) {
  const descartar = lerCeu(recurso, 'dispose');
  if (typeof descartar !== 'function') return;
  try { descartar.call(recurso); } catch { /* recurso já solto */ }
}
// Bloco de escrita num dono (fog, fundo, luz, renderer): getter/
// setter hostil lançava no meio — no dispose, com descartado já
// virado, o retry era no-op e o domo morto seguia na cena; no
// aplicarEstado, o estado já tinha trocado e os donos sãos depois
// do hostil nunca recebiam o clima novo. Cada bloco vale por si;
// o são ao lado aplica/restaura exato. Retorna se a escrita entrou
// (identidade do que criamos só muda com escrita provada).
function tentarCeu(acao) {
  try { acao(); return true; } catch { return false; }
}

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
  let escondidos = 0;
  percorrerCeu(scene, (objeto) => {
    const nome = lerCeu(objeto, 'name');
    const visible = lerCeu(objeto, 'visible');
    if (!NOMES_CEU_LEGADO.includes(nome) || !visible
      || visible === ILEGIVEL_CEU) return;
    // Só conta o que escondeu de verdade: escrita conferida por
    // releitura, congelado/setter que engole não finge oculto.
    try { objeto.visible = false; } catch { return; }
    if (lerCeu(objeto, 'visible') === false) escondidos++;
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
    // Forward-scatter (Reddit item 2): olhando p/ o sol o fog
    // acende laranja além da mistura quente/fria — pow concentra
    // no azimute do sol sem clarear o resto do horizonte.
    boasFogCor += uBoasFogCorQuente
      * ( pow( max( boasFogMu, 0.0 ), 8.0 ) * 0.35 * uBoasFogForca );
    #ifdef FOG_EXP2
      float boasFogFator = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
    #else
      float boasFogFator = smoothstep( fogNear, fogFar, vFogDepth );
    #endif
    // Fog de altura (Reddit item 2): névoa sobre a baía — fator
    // extra perto do nível da água, decaindo com a altura do
    // fragmento; força por tier (uBoasFogAlturaForca, SSOT
    // TIERS_CEU.fogAltura). Compõe sem passar de 1.
    float boasFogAltura = uBoasFogAlturaForca * 0.35
      * exp( -max( vBoasFogPosMundo.y, 0.0 ) / 45.0 )
      * boasFogFator;
    boasFogFator = 1.0 - ( 1.0 - boasFogFator ) * ( 1.0 - boasFogAltura );
    gl_FragColor.rgb = mix( gl_FragColor.rgb, boasFogCor, boasFogFator );
  #endif
`;

export function criarFogDirecional() {
  const uniforms = {
    uBoasFogDirecaoSol: { value: new THREE.Vector3(0, 1, 0) },
    uBoasFogCorQuente: { value: new THREE.Color(0xff9a4d) },
    uBoasFogCorFria: { value: new THREE.Color(0xc7e3ee) },
    uBoasFogForca: { value: 0 },
    // Fog de altura por tier (TIERS_CEU.fogAltura): nasce no
    // máximo e o aplicarTierCeu ajusta; sem tier, comportamento
    // cheio declarado (escalável: alta gasta, media reduz).
    uBoasFogAlturaForca: { value: 1 },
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
    if (!material || (typeof material !== 'object'
      && typeof material !== 'function')) return false;
    // Campo ilegível é sem prova de elegível: getter hostil em
    // isShaderMaterial/fog lançava o erro cru e derrubava a
    // varredura do setor inteiro, inclusive o material são ao lado.
    const shader = lerCeu(material, 'isShaderMaterial');
    const raw = lerCeu(material, 'isRawShaderMaterial');
    const fog = lerCeu(material, 'fog');
    if (shader === ILEGIVEL_CEU || raw === ILEGIVEL_CEU
      || fog === ILEGIVEL_CEU) return false;
    if (shader === true || raw === true) return false;
    if (fog !== true || aplicados.has(material)) return false;
    // Callback anterior só vale função de verdade: onBeforeCompile/
    // customProgramCacheKey malformados ('false' da família URL/save
    // sombreando o protótipo) lançavam na compilação/no aplicar —
    // e o aplicar registrava/contava ANTES de lançar, deixando o
    // material meio-aplicado e o retry barrado pelo registro.
    // Malformado cai no padrão inócuo; o remover restaura função
    // válida, nunca a string que o renderer chamaria.
    const anteriorBruto = lerCeu(material, 'onBeforeCompile');
    const chaveBruta = lerCeu(material, 'customProgramCacheKey');
    // Callback ilegível não vira padrão inócuo: aplicar por cima
    // perderia o callback de quem chamou sem declaração.
    if (anteriorBruto === ILEGIVEL_CEU
      || chaveBruta === ILEGIVEL_CEU) return false;
    const anterior = typeof anteriorBruto === 'function'
      ? anteriorBruto : () => {};
    let chaveAnterior = typeof chaveBruta === 'function'
      ? chaveBruta : () => '';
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
uniform float uBoasFogAlturaForca;
` + shader.fragmentShader).replace(
        '#include <fog_fragment>', GLSL_FOG_DIRECIONAL);
    };
    // Programa próprio: sem isto o cache do three reusa shader sem
    // a injeção p/ material igual sem fog direcional. O retorno da
    // chave anterior é fronteira igual ao getter (régua SSOT
    // chaveProgramaAnterior, a mesma de espuma/caústicas): função
    // que lança, Symbol/sem-protótipo/toString hostil derrubava a
    // consulta do cache no render pelo template cru, e chave
    // gigante inchava o cache a cada consulta. Ilegível vale base
    // vazia declarada; texto são segue exato e gigante vira
    // comprimento+hash, sem colidir prefixo igual. Bind de função
    // revogada lançava já no aplicar: vale o padrão inócuo, que é
    // também o que o remover restaura.
    let chaveBase = null;
    try { chaveBase = chaveAnterior.bind(material); } catch {
      chaveAnterior = () => '';
    }
    const chaveLigada = () => `${chaveProgramaAnterior(chaveBase)}|boas-fog-direcional`;
    // Atômico: material congelado/setter que lança não registra nem
    // conta, e o que já foi trocado volta ao anterior — sem isso o
    // snapshot declarava aplicado um fog que nunca entrou (e o
    // retry era barrado pelo registro fantasma).
    try {
      material.onBeforeCompile = ligado;
      material.customProgramCacheKey = chaveLigada;
      material.needsUpdate = true;
      // Setter que engole sem lançar também não finge aplicado:
      // sem a escrita conferida, desfaz e não registra.
      if (lerCeu(material, 'onBeforeCompile') !== ligado
        || lerCeu(material, 'customProgramCacheKey') !== chaveLigada) {
        throw new Error('escrita nao conferida');
      }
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
      if (lerCeu(material, 'onBeforeCompile') !== registro.anterior
        || lerCeu(material, 'customProgramCacheKey')
          !== registro.chaveAnterior) {
        throw new Error('escrita nao conferida');
      }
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
    percorrerCeu(raiz, (objeto) => {
      // Material ilegível/índice hostil no array pula só ele: o
      // são ao lado no mesmo setor segue recebendo o fog.
      const material = lerCeu(objeto, 'material');
      const materiais = itensCeu(material) ?? [material];
      for (const item of materiais) {
        if (item && item !== ILEGIVEL_CEU && aplicar(item)) novos++;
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
    // Uniforms da fotografia que o gate conferiu, sem reler o
    // objeto cru (getter mutante validava um estado e gravava outro).
    const validacao = validarEstadoCeu(estado);
    if (!validacao.ok) return false;
    const foto = validacao.estado;
    uniforms.uBoasFogDirecaoSol.value.set(...foto.direcaoSol);
    uniforms.uBoasFogCorQuente.value.setHex(foto.corFogQuente);
    uniforms.uBoasFogCorFria.value.setHex(foto.corFogFria);
    uniforms.uBoasFogForca.value = foto.forcaFogDirecional;
    return true;
  }

  // Força do fog de altura por tier de qualidade (0..1): fora
  // do domínio não mexe (uniforme anterior intacto, sem NaN no
  // fragmento de todo material com fog).
  function definirForcaAltura(valor) {
    if (typeof valor !== 'number' || !Number.isFinite(valor)
      || valor < 0 || valor > 1) return false;
    uniforms.uBoasFogAlturaForca.value = valor;
    return true;
  }

  return {
    uniforms,
    aplicar,
    aplicarEmObjeto,
    remover,
    removerTodos,
    atualizar,
    definirForcaAltura,
    snapshot: () => ({
      materiais: total,
      forca: uniforms.uBoasFogForca.value,
      forcaAltura: uniforms.uBoasFogAlturaForca.value,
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
  // Getter hostil nas opções derrubava a criação do hook (o resumo
  // hostil já era protegido, a fronteira não): campo a campo pela
  // régua única do núcleo, ilegível vale ausente e o são ao lado vale.
  const obterCeu = campoOpcoesCeu(opcoes, 'obterCeu', null);
  const resumo = campoOpcoesCeu(opcoes, 'resumo', null);
  const aoCarregarSetor = campoOpcoesCeu(opcoes, 'aoCarregarSetor', null);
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

// Dither 1/255 pós-ACES (Reddit item 1): IGN somado depois do
// colorspace — o gradiente do céu é a maior superfície lisa da
// cena e é onde o banding de 8 bits aparece primeiro. Amplitude
// de 1 LSB: some a faixa sem virar grão visível. Fora da captura
// PMREM (uniform zerado durante o fromScene, como as nuvens).
const GLSL_DITHER_CEU = /* glsl */`
uniform float uBoasDitherForca;
float boasDitherIGN( vec2 fragCoord ) {
  return fract( 52.9829189
    * fract( dot( fragCoord, vec2( 0.06711056, 0.00583715 ) ) ) );
}
`;
const ANCORA_COLORSPACE_SKY = '#include <colorspace_fragment>';

export function criarCeuThree(opcoes = {}) {
  if (!opcoes || typeof opcoes !== 'object') opcoes = {};
  // Getter hostil em qualquer opção (clima, ibl, tier...) derrubava
  // a criação inteira na desestruturação, apagando a scene sã ao
  // lado: campo a campo pela régua única do núcleo, uma vez cada,
  // ilegível vale o padrão declarado dele (scene ilegível = ausente,
  // e o erro nomeado abaixo continua sendo o contrato).
  const campo = (chave, padrao) => campoOpcoesCeu(opcoes, chave, padrao);
  const scene = campo('scene', null);
  const renderer = campo('renderer', null);
  const camera = campo('camera', null);
  const luzSol = campo('luzSol', null);
  const luzHemisferio = campo('luzHemisferio', null);
  const clima = campo('clima', 'dia');
  const hora = campo('hora', null);
  const diaDoAno = campo('diaDoAno', 351);
  let escalaDomo = campo('escalaDomo', null);
  let distanciaLuzSol = campo('distanciaLuzSol', 260);
  let aplicarExposicao = campo('aplicarExposicao', true);
  let aplicarFog = campo('aplicarFog', true);
  // IBL (item 3). ibl=false desliga (tier baixo/debug ?ibl=0 na
  // integração); criarPMREM injetável p/ teste headless sem WebGL.
  let ibl = campo('ibl', true);
  // Nuvens fbm 2D (item 5). nuvens=false nem injeta o shader (zero
  // custo, domo idêntico ao item 2); tamanhoRuidoNuvem 128 é o
  // degrau de boot/tier baixo.
  let nuvens = campo('nuvens', true);
  // Normalizado na leitura (SSOT do núcleo): sem gerar a textura
  // (nuvens desligadas/âncora ausente) o pedido cru ficava no
  // ruidoAtual e vazava p/ o snapshot do tier — BigInt quebrava
  // o JSON do diagnóstico, 1e308/texto declarava tamanho fingido.
  const tamanhoRuidoNuvem = normalizarTamanhoRuidoNuvem(
    campo('tamanhoRuidoNuvem', 256));
  let escalaNuvem = campo('escalaNuvem', 0.35);
  const tamanhoIBL = campo('tamanhoIBL', 256);
  let sigmaIBL = campo('sigmaIBL', 0.04); // espalha o disco no env
  // Fábrica não-função ('false' de save/URL/config) vale ausente e
  // cai no PMREMGenerator/renderer, mesma régua da fábrica do
  // barramento de áudio: truthy cru lançava 'criarPMREM is not a
  // function' a cada chave e barrava o caminho são p/ sempre.
  const criarPMREMBruto = campo('criarPMREM', null);
  const criarPMREM = typeof criarPMREMBruto === 'function'
    ? criarPMREMBruto : null;
  // Tier de qualidade (item 8): objeto de TIERS_CEU
  // (qualidadeAdaptativa.js, fonte única) ou null = padrões acima.
  let tier = campo('tier', null);
  // scene.add/camera.far fotografados uma vez e protegidos: getter
  // hostil lançava o erro cru na criação, antes de qualquer estado,
  // apagando os donos sãos ao lado. add ilegível vale ausente e o
  // erro nomeado continua sendo o contrato; far ilegível vale o
  // padrão de escalaDomoParaFar.
  const adicionarNaCena = lerCeu(scene, 'add');
  if (typeof adicionarNaCena !== 'function') {
    throw new Error('criarCeuThree: scene obrigatoria');
  }
  const farCamera = lerCeu(camera, 'far');
  // Fronteira booleana estrita (família URL/save): 'false' truthy não
  // liga nuvem/IBL nem autoriza tocar fog/exposição da cena.
  aplicarExposicao = aplicarExposicao === true;
  aplicarFog = aplicarFog === true;
  ibl = ibl === true;
  nuvens = nuvens === true;
  escalaDomo = numeroNaFaixa(
    escalaDomo, escalaDomoParaFar(farCamera), Number.MIN_VALUE, 50000);
  distanciaLuzSol = numeroNaFaixa(distanciaLuzSol, 260, Number.MIN_VALUE, 50000);
  escalaNuvem = numeroNaFaixa(escalaNuvem, 0.35, Number.MIN_VALUE, 10);
  sigmaIBL = numeroNaFaixa(sigmaIBL, 0.04, 0, 1);
  tier = tierCanonico(tier); // forjado/inválido = padrões declarados

  // C12: estado anterior da cena/luzes/renderer, fotografado ANTES de
  // aplicar o primeiro estado, p/ o dispose restaurar (como já era
  // feito com scene.environment). Sem isso recriar o céu empilhava
  // fog/fundo/exposição/luzes do céu morto. Fotografia campo a
  // campo, uma leitura por campo e protegida (mesma régua do
  // aplicarEstado/dispose): dono hostil já na criação lançava o
  // erro cru e o céu nem nascia, apagando o vizinho são ao lado.
  // Campo ilegível/fora do domínio vale sem aquela restauração
  // declarada (null), nunca exceção nem valor inventado; ilegível
  // também não é ausência — fog/fundo ilegíveis não são recriados
  // por cima no aplicarEstado, que relê o dono protegido.
  const numeroFoto = (valor) => (Number.isFinite(valor) ? valor : null);
  const corFoto = (cor) => {
    const getHex = lerCeu(cor, 'getHex');
    if (typeof getHex !== 'function') return null;
    let hex;
    try { hex = getHex.call(cor); } catch { return null; }
    return Number.isInteger(hex) && hex >= 0 && hex <= 0xffffff
      ? hex : null;
  };
  const posicaoFoto = (posicao) => {
    const x = numeroFoto(lerCeu(posicao, 'x'));
    const y = numeroFoto(lerCeu(posicao, 'y'));
    const z = numeroFoto(lerCeu(posicao, 'z'));
    return x === null || y === null || z === null ? null : [x, y, z];
  };
  const fogAnterior = lerCeu(scene, 'fog');
  const fundoAnterior = lerCeu(scene, 'background');
  const fundoEhCor = fundoAnterior && fundoAnterior !== ILEGIVEL_CEU
    && lerCeu(fundoAnterior, 'isColor') === true;
  const corFundoAnterior = fundoEhCor ? corFoto(fundoAnterior) : null;
  const anterior = {
    fog: fogAnterior && fogAnterior !== ILEGIVEL_CEU
      ? { objeto: fogAnterior,
          cor: corFoto(lerCeu(fogAnterior, 'color')),
          near: numeroFoto(lerCeu(fogAnterior, 'near')),
          far: numeroFoto(lerCeu(fogAnterior, 'far')) }
      : null,
    background: !fundoAnterior || fundoAnterior === ILEGIVEL_CEU
      ? null
      : (corFundoAnterior !== null
        ? { objeto: fundoAnterior, cor: corFundoAnterior }
        : fundoAnterior),
    exposicao: numeroFoto(lerCeu(renderer, 'toneMappingExposure')),
    luzSol: luzSol ? {
      posicao: posicaoFoto(lerCeu(luzSol, 'position')),
      cor: corFoto(lerCeu(luzSol, 'color')),
      intensidade: numeroFoto(lerCeu(luzSol, 'intensity')),
    } : null,
    luzHemisferio: luzHemisferio ? {
      cor: corFoto(lerCeu(luzHemisferio, 'color')),
      intensidade: numeroFoto(lerCeu(luzHemisferio, 'intensity')),
    } : null,
  };
  let descartado = false;

  const domo = new Sky();
  domo.name = NOME_CEU_PREETHAM;
  domo.scale.setScalar(escalaDomo);
  domo.frustumCulled = false;
  domo.renderOrder = -10; // desenha primeiro; depthWrite já é false no addon
  // Reflexo planar deve refletir o domo real (ganho colateral na água):
  // fica na layer 0, fora das listas de exclusão do reflexo-three.
  adicionarNaCena.call(scene, domo);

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
  // Ruído nasce já no tier de criação: gerar o padrão cheio
  // (256/4) e regenerar no tier media (128/2) fazia criar o céu
  // no piso GTX 750 custar MAIS que no alta (~205 ms contra
  // ~113 ms medidos na VM) — o tier existe p/ cortar esse custo
  // de geração, não p/ pagá-lo duas vezes. Sem tier, padrões de
  // criação declarados (opção tamanhoRuidoNuvem, 4 oitavas).
  let ruidoAtual = {
    tamanho: tier?.tamanhoRuidoNuvem ?? tamanhoRuidoNuvem,
    oitavas: tier?.oitavasNuvem ?? 4,
  };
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
    descartarCeu(antiga);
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
      subirRuidoNuvem(ruidoAtual);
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

  // Dither pós-ACES no domo (Reddit item 1), independente das
  // nuvens: âncora ausente = dither inativo DECLARADO no
  // snapshot, céu intacto. Força nasce 1 (tier ajusta depois).
  const uniformsDither = { uBoasDitherForca: { value: 1 } };
  let ditherAtivo = false;
  if (domo.material.fragmentShader.includes(ANCORA_COLORSPACE_SKY)) {
    Object.assign(domo.material.uniforms, uniformsDither);
    domo.material.fragmentShader = GLSL_DITHER_CEU
      + domo.material.fragmentShader.replace(
        ANCORA_COLORSPACE_SKY,
        `${ANCORA_COLORSPACE_SKY}\n\t\t\tgl_FragColor.rgb += ( boasDitherIGN( gl_FragCoord.xy ) - 0.5 )`
        + ' * ( uBoasDitherForca / 255.0 );');
    ditherAtivo = true;
  }
  // Forças escaláveis do tier (Reddit itens 1–2): dither e fog
  // de altura seguem TIERS_CEU; campo ausente/fora do domínio
  // mantém o vigente (tier velho sem os campos não zera efeito).
  function aplicarForcasTier(t) {
    if (!t) return;
    if (typeof t.dither === 'number' && Number.isFinite(t.dither)
      && t.dither >= 0 && t.dither <= 1) {
      uniformsDither.uBoasDitherForca.value = t.dither;
    }
    fogDirecional.definirForcaAltura(t.fogAltura);
  }
  aplicarForcasTier(tier);

  if (tier && nuvensAtivas
    && (tier.tamanhoRuidoNuvem !== ruidoAtual.tamanho || tier.oitavasNuvem !== ruidoAtual.oitavas)) {
    subirRuidoNuvem({ tamanho: tier.tamanhoRuidoNuvem, oitavas: tier.oitavasNuvem });
  }
  if (tier) tierAtual = { ...tier };

  // --- IBL PMREM -----------------------------------------------------
  // environment anterior (se houver) é de quem chamou: guardado p/
  // restaurar no dispose/desligar, nunca descartado por nós.
  // Environment anterior pela mesma fotografia protegida: getter
  // hostil lançava na criação; ilegível fica marcado p/ o desligar
  // não apagar por cima do que não deu p/ ler.
  const environmentAnteriorBruto = lerCeu(scene, 'environment');
  const environmentAnterior = environmentAnteriorBruto === undefined
    ? null : environmentAnteriorBruto;
  const intensidadeEnvironmentAnterior = numeroFoto(
    lerCeu(scene, 'environmentIntensity')) ?? 1;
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
    // Teto de 160 do snapshot saneado (mesma régua do bus/chuva/
    // água): PMREM que lança mensagem de megabytes ia cru p/ o
    // snapshot e p/ o console.warn, inchando o diagnóstico.
    erroIBL = mensagemDeErro(erro).slice(0, 160);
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
    // Renderer lido protegido e só `true` de verdade: getter
    // hostil em isWebGLRenderer lançava na criação (antes de
    // qualquer estado) e 'false' truthy fingia WebGL p/ o
    // PMREMGenerator quebrar depois. Ilegível = sem WebGL provado.
    if (!criarPMREM && lerCeu(renderer, 'isWebGLRenderer') !== true) {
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
      // Dither também fora da captura: ruído de 1 LSB não entra
      // no IBL (é correção de saída 8 bits, não luz da cena).
      const ditherAntes = uniformsDither.uBoasDitherForca.value;
      uniformsDither.uBoasDitherForca.value = 0;
      let novoAlvo;
      try {
        novoAlvo = pmrem.fromScene(cenaCaptura, sigmaIBL, 0.1, 100, { size: tamanho });
      } finally {
        uniformsNuvem.uBoasNuvemAtiva.value = nuvemAtivaAntes;
        uniformsDither.uBoasDitherForca.value = ditherAntes;
      }
      cenaCaptura.remove(domoCaptura); // geometria/material são do domo: não descartar
      // Textura fotografada uma vez e instalação conferida ANTES
      // de trocar alvo/chave/gerações: setter hostil/que engole em
      // scene.environment lançava (ou fingia) com alvoIBL já
      // trocado — snapshot declarava IBL ativo + calibração com
      // IBL (hemi cortada) sem environment instalado nenhum, e o
      // alvo velho vazava sem descarte. Sem instalação provada o
      // novo alvo é descartado, o anterior segue valendo e o erro
      // fica declarado (mesma régua atômica do fog/fundo).
      const texturaNova = lerCeu(novoAlvo, 'texture');
      if (!texturaNova || texturaNova === ILEGIVEL_CEU) {
        descartarCeu(novoAlvo);
        throw new Error('pmrem-sem-textura');
      }
      const instalou = tentarCeu(() => {
        scene.environment = texturaNova;
      }) && lerCeu(scene, 'environment') === texturaNova;
      if (!instalou) {
        // Desfaz uma instalação parcial (setter que grava mas o
        // getter não prova): volta o vigente anterior conhecido
        // antes de descartar o alvo novo.
        const vigenteAnterior = texturaInstaladaIBL
          ?? (environmentAnterior !== ILEGIVEL_CEU
            ? environmentAnterior : null);
        tentarCeu(() => { scene.environment = vigenteAnterior; });
        descartarCeu(novoAlvo);
        throw new Error('environment-nao-instalou');
      }
      const alvoAntigo = alvoIBL;
      alvoIBL = novoAlvo;
      chaveAtualIBL = chave;
      geracoesIBL++;
      erroIBL = null;
      chaveErroIBL = null;
      texturaInstaladaIBL = texturaNova;
      descartarCeu(alvoAntigo);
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
    const alvo = alvoIBL;
    alvoIBL = null;
    chaveAtualIBL = null;
    // So restaura se o vigente ainda for a textura que instalamos:
    // environment trocado por fora depois da instalacao nao e nosso
    // p/ desfazer — o booleano antigo restaurava o anterior por
    // cima do environment/intensidade de terceiro ao desligar/
    // dispose (mesma regua de identidade do fog/fundo no dispose).
    if (texturaInstaladaIBL
      && lerCeu(scene, 'environment') === texturaInstaladaIBL) {
      if (environmentAnterior !== ILEGIVEL_CEU) {
        tentarCeu(() => { scene.environment = environmentAnterior; });
      }
      tentarCeu(() => {
        scene.environmentIntensity = intensidadeEnvironmentAnterior;
      });
    }
    texturaInstaladaIBL = null;
    descartarCeu(alvo); // por último: lançar aqui não segura a restauração
  }

  let estadoAtual = null;
  let calibracaoAtual = null;
  // Saída pública é fotografia, nunca o estadoAtual vivo: mutar o
  // retorno de estado()/aplicarEstado envenenava o estado interno
  // (snapshot declarando elevação 999/direção NaN) e o próximo
  // aplicarTierCeu/definirIBLHabilitado lançava 'estado invalido'
  // ao reaplicar o próprio estado — mesma régua do retorno do
  // tier. Cópia rasa + os dois vetores da foto validada; custo
  // trivial por chamada, em qualquer tier (GTX 750 é piso).
  const copiarEstadoAtual = () => (estadoAtual ? {
    ...estadoAtual,
    direcaoSol: [...estadoAtual.direcaoSol],
    ventoNuvem: [...estadoAtual.ventoNuvem],
  } : estadoAtual);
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
    // Getter hostil nas opções dos métodos derrubava a chamada,
    // apagando o campo são ao lado: régua única do núcleo do céu.
    // Booleano estrito (família URL/save, mesma régua de
    // definirIBLHabilitado/nuvens): 'false' truthy forçava PMREM
    // novo a cada aplicarEstado (hitch no tier que o IBL existe
    // p/ poupar) e adiarIBL 'false' adiava p/ sempre, deixando
    // o PMREM do clima anterior com o estado já trocado.
    const forcarIBL = campoOpcoesCeu(opcoes, 'forcarIBL', false) === true;
    const adiarIBL = campoOpcoesCeu(opcoes, 'adiarIBL', false) === true;
    // Dispose é terminal: céu morto não volta a escrever fog/fundo/
    // luzes/exposição da cena (definirClima pós-dispose ressuscitava).
    if (descartado) return copiarEstadoAtual();
    const validacao = validarEstadoCeu(estado);
    if (!validacao.ok) {
      throw new Error(`criarCeuThree: estado invalido (${validacao.erros.join(', ')})`);
    }
    // Daqui p/ baixo só a fotografia conferida: reler o objeto cru
    // gravava o que o getter mutante entregasse na segunda leitura
    // (turbidity NaN no uniforme) e estadoAtual vivo mudava sozinho.
    estado = validacao.estado;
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
    if (iblAtivo() && lerCeu(scene, 'environment') === texturaInstaladaIBL) {
      tentarCeu(() => {
        scene.environmentIntensity = calibracaoAtual.intensidadeIBL;
      });
    }

    // Fundo = cor do horizonte: cobre abaixo do horizonte e qualquer
    // falha do domo sem costura com o fog. Só no fundo nosso (ou na
    // ausência dele, que recria): fundo de terceiro trocado no meio
    // da vida fica intacto. Fundo não-cor da criação (textura) é
    // substituído e devolvido no dispose, como já era.
    // Donos fotografados uma vez e escritos bloco a bloco: fundo/
    // fog/luz ilegível vale sem aquela escrita declarada, nunca
    // exceção com o estado já trocado nem vizinho são apagado.
    // Ilegível também não é ausência: não recria por cima do que
    // não deu p/ ler (pode ser fundo/fog de terceiro).
    const fundoAtual = lerCeu(scene, 'background');
    if (fundoAtual === fundoNosso
      && lerCeu(fundoAtual, 'isColor') === true) {
      tentarCeu(() => fundoAtual.setHex(estado.corHorizonte));
    } else if (fundoAtual === fundoNosso || fundoAtual == null) {
      const novoFundo = new THREE.Color(estado.corHorizonte);
      if (tentarCeu(() => { scene.background = novoFundo; })) {
        fundoCriado = novoFundo;
        fundoNosso = novoFundo;
      }
    }

    if (aplicarFog) {
      let fogAtual = lerCeu(scene, 'fog');
      if (fogAtual == null) {
        const novoFog = new THREE.Fog(
          estado.corFog, estado.fogNear, estado.fogFar);
        if (tentarCeu(() => { scene.fog = novoFog; })) {
          fogCriado = novoFog;
          fogNosso = novoFog;
          fogAtual = novoFog;
        }
      }
      if (fogAtual === fogNosso) {
        const corFog = lerCeu(fogAtual, 'color');
        tentarCeu(() => corFog.setHex(estado.corFog));
        tentarCeu(() => { fogAtual.near = estado.fogNear; });
        tentarCeu(() => { fogAtual.far = estado.fogFar; });
      }
    }

    if (luzSol) {
      // Mesmo vetor do domo/água/cáusticas: mata os três sóis.
      // Alvo ilegível/coordenada não-finita vale origem declarada,
      // como luz sem target já valia.
      const posAlvo = lerCeu(lerCeu(luzSol, 'target'), 'position');
      const coordAlvo = (chave) => {
        const valor = lerCeu(posAlvo, chave);
        return Number.isFinite(valor) ? valor : 0;
      };
      const posSol = lerCeu(luzSol, 'position');
      tentarCeu(() => posSol.set(
        coordAlvo('x') + estado.direcaoSol[0] * distanciaLuzSol,
        coordAlvo('y') + estado.direcaoSol[1] * distanciaLuzSol,
        coordAlvo('z') + estado.direcaoSol[2] * distanciaLuzSol,
      ));
      const corSol = lerCeu(luzSol, 'color');
      tentarCeu(() => corSol.setHex(estado.corSol));
      tentarCeu(() => { luzSol.intensity = calibracaoAtual.intensidadeSol; });
    }
    if (luzHemisferio) {
      const corHemi = lerCeu(luzHemisferio, 'color');
      tentarCeu(() => corHemi.setHex(estado.corCeuHemi));
      tentarCeu(() => {
        luzHemisferio.intensity = calibracaoAtual.intensidadeHemi;
      });
      // groundColor fica como quem chamou calibrou (não é do céu) —
      // é o bounce do solo que o hemi residual representa com IBL.
    }
    if (aplicarExposicao && renderer) {
      tentarCeu(() => {
        renderer.toneMappingExposure = calibracaoAtual.exposicao;
      });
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
    return copiarEstadoAtual();
  }

  aplicarEstado(estadoCeu({ clima, hora, diaDoAno }));

  return {
    objeto: domo,
    estado: copiarEstadoAtual,
    calibracao: () => ({ ...calibracaoAtual }),

    // Troca de clima/hora: recalcula do núcleo e reaplica tudo (chamar
    // DEPOIS de visualLife.setClima, que ainda escreve fog/fundo da
    // paleta antiga — o céu é a fonte viva, a paleta vira legado).
    // Regenera o PMREM só se a chave mudou (clima sempre muda).
    definirClima(novoClima, opcoes = {}) {
      if (!opcoes || typeof opcoes !== 'object') opcoes = {};
      const novaHora = campoOpcoesCeu(opcoes, 'hora', null);
      const novoDia = campoOpcoesCeu(opcoes, 'diaDoAno', null);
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
      const novoClima = campoOpcoesCeu(opcoes, 'clima', null);
      const novoDia = campoOpcoesCeu(opcoes, 'diaDoAno', null);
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
      // t normalizado UMA vez, na mesma régua do mesclarEstadosCeu
      // (só número finito, clamp 0..1; resto vale 0): decidir o
      // adiamento pelo t cru divergia da mistura aplicada —
      // '0.5'/[0.5] coagiam nas comparações e fingiam meio de
      // transição (IBL adiado p/ sempre, PMREM do clima anterior
      // com o estado já no extremo) e Symbol/valueOf hostil
      // lançava o erro cru antes de a mistura sanear.
      const tt = Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : 0;
      const fim = !(tt > 0 && tt < 1);
      return aplicarEstado(mesclarEstadosCeu(estadoA, estadoB, tt), { adiarIBL: !fim });
    },
    aplicarEstado,

    // Regeneração manual (boot tardio do renderer, troca de tier).
    atualizarIBL(opcoes = {}) {
      if (!opcoes || typeof opcoes !== 'object') opcoes = {};
      // Ausente/ilegível vale o forçado manual declarado; presente
      // só o true de verdade força — 'false' truthy regenerava o
      // PMREM contra o pedido (mesma régua do aplicarEstado).
      const forcar = campoOpcoesCeu(opcoes, 'forcar', true) === true;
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
      // Retorno é fotografia, nunca o tierAtual vivo: na recusa/
      // dispose ele vazava por referência e o chamador podia
      // mutar nivel/pmrem/fogAltura/mapaSombra por fora da tabela
      // SSOT — snapshot declarava alta/fog 99 com uniforme media
      // e definirIBLHabilitado furava o pmrem:false do media.
      const retornoTierAtual = () => (tierAtual
        ? { ...tierAtual, ruido: { ...ruidoAtual }, iblAtivo: iblAtivo() }
        : null);
      if (descartado) return retornoTierAtual();
      const novoTier = tierCanonico(tierPedido);
      if (!novoTier) return retornoTierAtual();
      const mudouRuido = nuvensAtivas
        && (novoTier.tamanhoRuidoNuvem !== ruidoAtual.tamanho
          || novoTier.oitavasNuvem !== ruidoAtual.oitavas);
      if (mudouRuido) {
        subirRuidoNuvem({ tamanho: novoTier.tamanhoRuidoNuvem, oitavas: novoTier.oitavasNuvem });
      } else if (!nuvensAtivas) {
        // Sem textura gerada (nuvens desligadas/âncora ausente) o
        // ruidoAtual é só a declaração do pedido: acompanha o
        // tier em vez de declarar 256/4 com tier media aplicado
        // (texturaRuido: 0 segue declarando que nada foi gerado).
        ruidoAtual = {
          tamanho: novoTier.tamanhoRuidoNuvem,
          oitavas: novoTier.oitavasNuvem,
        };
      }
      const tamanhoNovo = novoTier.pmrem === false
        ? tamanho : normalizarTamanhoIBL(novoTier.tamanhoIBL || tamanho);
      const mudouTamanho = tamanhoNovo !== tamanho;
      tamanho = tamanhoNovo;
      tierAtual = { ...novoTier };
      aplicarForcasTier(novoTier);
      if (novoTier.pmrem === false || !iblPermitido) {
        if (iblHabilitado) { iblHabilitado = false; desligarIBL(); }
        aplicarEstado(estadoAtual, { adiarIBL: true });
      } else {
        iblHabilitado = true;
        aplicarEstado(estadoAtual, { forcarIBL: mudouTamanho });
      }
      return retornoTierAtual();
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
      // Câmera quebrada num quadro (NaN/undefined/string da família
      // save/URL, ou finito absurdo) ia crua p/ o domo: posição NaN
      // apaga o céu inteiro (vértice NaN) e 1e308 o joga p/ fora do
      // far. Só move com coordenada sã nos tetos da câmera (50 km
      // xz, 5 km y); fora disso o domo fica na última posição sã.
      // Getter hostil em position/coordenada lançava o erro cru no
      // frame e nem a deriva das nuvens avançava: fotografia
      // protegida campo a campo, uma leitura por coordenada
      // (mutante conferido é o gravado), ilegível vale sem mover.
      const pos = lerCeu(cameraAtual, 'position');
      const coordSa = (v, teto) => Number.isFinite(v) && Math.abs(v) <= teto;
      const x = lerCeu(pos, 'x');
      const y = lerCeu(pos, 'y');
      const z = lerCeu(pos, 'z');
      if (coordSa(x, 50000) && coordSa(y, 5000) && coordSa(z, 50000)) {
        domo.position.set(x, y, z);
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
        texturaRuido: (() => {
          const largura = lerCeu(lerCeu(texturaRuidoNuvem, 'image'), 'width');
          return Number.isFinite(largura) ? largura : 0;
        })(),
        erro: erroNuvem,
      },
      dither: { ativo: ditherAtivo, forca: uniformsDither.uBoasDitherForca.value },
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
      // Restauração campo a campo sobre a fotografia: campo que a
      // criação não provou (null) não é restaurado nem inventado, e
      // escrita hostil num campo não apaga o são ao lado.
      if (aplicarFog) {
        const restaurarFogAnterior = () => {
          if (!anterior.fog) return;
          const fog = anterior.fog.objeto;
          if (anterior.fog.cor !== null) {
            const cor = lerCeu(fog, 'color');
            tentarCeu(() => cor.setHex(anterior.fog.cor));
          }
          if (anterior.fog.near !== null) {
            tentarCeu(() => { fog.near = anterior.fog.near; });
          }
          if (anterior.fog.far !== null) {
            tentarCeu(() => { fog.far = anterior.fog.far; });
          }
        };
        const fogVigente = lerCeu(scene, 'fog');
        if (fogCriado && fogVigente === fogCriado) {
          // O vigente é o nosso: volta o anterior (se havia) ou nada.
          if (tentarCeu(() => {
            scene.fog = anterior.fog?.objeto ?? null;
          }) && lerCeu(scene, 'fog') === (anterior.fog?.objeto ?? null)) {
            restaurarFogAnterior();
          }
        } else if (anterior.fog && fogVigente === anterior.fog.objeto) {
          restaurarFogAnterior();
        }
        // Fog vigente de terceiro/ilegível: preservado, não é nosso.
      }
      {
        const fundoVigente = lerCeu(scene, 'background');
        if (fundoCriado && fundoVigente === fundoCriado) {
          const destino = anterior.background?.objeto
            ?? anterior.background ?? null;
          if (tentarCeu(() => { scene.background = destino; })
            && anterior.background?.objeto
            && lerCeu(scene, 'background') === destino) {
            tentarCeu(() => destino.setHex(anterior.background.cor));
          }
        } else if (anterior.background?.objeto
          && fundoVigente === anterior.background.objeto) {
          tentarCeu(() => fundoVigente.setHex(anterior.background.cor));
        }
        // Fundo vigente de terceiro/ilegível: preservado idem.
      }
      tentarCeu(() => {
        if (aplicarExposicao && renderer && anterior.exposicao !== null) {
          renderer.toneMappingExposure = anterior.exposicao;
        }
      });
      if (luzSol && anterior.luzSol) {
        if (anterior.luzSol.posicao) {
          const posicao = lerCeu(luzSol, 'position');
          tentarCeu(() => posicao.set(...anterior.luzSol.posicao));
        }
        if (anterior.luzSol.cor !== null) {
          const cor = lerCeu(luzSol, 'color');
          tentarCeu(() => cor.setHex(anterior.luzSol.cor));
        }
        if (anterior.luzSol.intensidade !== null) {
          tentarCeu(() => {
            luzSol.intensity = anterior.luzSol.intensidade;
          });
        }
      }
      if (luzHemisferio && anterior.luzHemisferio) {
        if (anterior.luzHemisferio.cor !== null) {
          const cor = lerCeu(luzHemisferio, 'color');
          tentarCeu(() => cor.setHex(anterior.luzHemisferio.cor));
        }
        if (anterior.luzHemisferio.intensidade !== null) {
          tentarCeu(() => {
            luzHemisferio.intensity = anterior.luzHemisferio.intensidade;
          });
        }
      }
      descartarCeu(texturaRuidoNuvem);
      texturaRuidoNuvem = null;
      descartarCeu(pmrem);
      pmrem = null;
      tentarCeu(() => {
        const remover = lerCeu(domo, 'removeFromParent');
        if (typeof remover === 'function') remover.call(domo);
      });
      descartarCeu(domo.geometry);
      descartarCeu(domo.material);
    },
  };
}
