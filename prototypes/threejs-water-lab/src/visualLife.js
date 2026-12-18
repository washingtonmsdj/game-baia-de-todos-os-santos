import * as THREE from 'three';
import { createFacadeWindows, collectBuildingBoxes,
  boundsCaixasJanela } from './facadeWindows.js';
import { ORCAMENTO_JANELAS, tetoJanelasPorDistancia, distanciaBoundsXZ,
  ordenarPorDistancia, deveTrocarOrcamento,
  listaLegivel, comprimentoLista } from './janelasOrcamentoCore.mjs';
import { amostradorMalhas, amostradorPista, streamingAtivoDoc } from './authoredStreets.js';
import { CLIMAS, climaValido, resolverClima, escalaLuzVida } from './clima.js';
import { campoOpcoesCeu } from './ceu-core.mjs';
import { COORD_MAX_M, CAMPO_ILEGIVEL, lerCampo, ehLista, itensLista }
  from './geometriaQuadCore.mjs';

// Passe de vida visual barato (padrão ligado, ?vida=0 desliga): céu em
// gradiente + sol + nuvens instanciadas, névoa quente, mar visível a oeste,
// cor determinística nas fachadas e props instanciados (árvores, postes,
// floreiras, balizadores) ao longo das rotas. Tudo somado são ~10 draw
// calls; nada aqui aprova terreno/fachada — é vida de protótipo declarada.
const FACADE_PALETTE = [0xf6c453, 0xef8354, 0x7fb069, 0x4ea8de, 0xf28482,
  0xffd6a5, 0x90be6d, 0x43aa8b, 0xf9c74f, 0xe07a5f, 0x81b29a, 0xf2cc8f];
const FACADE_NAME = /(reboco|fachada|volumes osm|edificios identificados|edifícios identificados|predio|prédio|building|mercado|casarao|casarão)/i;
const PROTECTED_NAME = /(terreno|asfalto|guia|cais|contencao|fundo|areia|water|foam|halo|escada|inox|vidro|telha|madeira)/i;

function hashText(text) {
  let hash = 2166136261;
  for (const char of String(text || '')) { hash ^= char.codePointAt(0); hash = Math.imul(hash, 16777619); }
  return (hash >>> 0) / 4294967295;
}
function seeded(seed) {
  let value = seed >>> 0;
  return () => { value = (Math.imul(value, 1664525) + 1013904223) >>> 0; return value / 4294967296; };
}

// Identidade das fontes do mesh fundido (merge de cidade), régua
// única do tint e do molhável: lista presente mas esparsa ou com
// fonte não-texto é identidade quebrada (false) — every() pula
// buraco de array esparso e o grupo aprovava por vacuidade, tingindo/
// molhando fonte desconhecida (podia ser escada/terreno) junto.
// Sem identidade declarada (ausente/vazia/não-lista) devolve null e
// quem chama segue na regra antiga do nome/material.
// Fronteira da cena no tint/molhável: campo que lança (getter
// hostil, proxy revogado) vale ilegível declarado — distinto de
// ausente — e só texto vale nome. Nome Symbol/hostil de mesh ou
// material lançava na interpolação e derrubava o tint do setor
// inteiro, inclusive o prédio são ao lado (mesma régua da coleta
// de espuma/janelas).
const ILEGIVEL_VIDA = Symbol('ilegivel-vida');
function lerVida(objeto, chave) {
  try { return objeto?.[chave]; } catch { return ILEGIVEL_VIDA; }
}
// Nome sem teto de texto: material/objeto/fonte com nome corrompido
// de megabytes era concatenado e varrido pelas regex de fachada/
// protegido/molhável (e pelo hashText da paleta) a cada mesh do
// setor — 20 MB custava ~880 ms num mesh só e ~690 ms em 20 meshes
// com o mesmo material de 5 MB, travando a entrada do setor. Nome
// real de GLB tem dezenas de caracteres; acima do teto (mesma régua
// do nome de objeto da espuma) vale identidade quebrada (null):
// não tinge nem molha, sem truncar fingindo que o token protegido
// além do prefixo não existe. Teto é de sanidade do dado, não de
// qualidade — cidade maior escala por mais setores em qualquer
// tier (GTX 750 é piso, não teto).
const NOME_VIDA_MAX = 1024;
const nomeVida = (valor) => (typeof valor !== 'string' ? ''
  : valor.length > NOME_VIDA_MAX ? null : valor);
function listaVida(valor) {
  try { return Array.isArray(valor) ? valor : null; } catch { return null; }
}
function itensVida(valor) {
  const lista = listaVida(valor);
  if (!lista) return null;
  // Mesmo teto de contagem da régua de listas do tema
  // (comprimentoLista): sourceNames/material esparso com length
  // de 50 milhões fotografava buraco por ~6,8 s no tint do setor
  // (sonda), embora balde/setor real tenha ordens de magnitude
  // menos fontes/materiais em qualquer tier. Acima do teto vale
  // ilegível (null); quem decide identidade trata à parte.
  const tamanho = comprimentoLista(lista);
  if (tamanho === null) return null;
  const itens = [];
  for (let i = 0; i < tamanho; i++) itens.push(lerVida(lista, i));
  return itens;
}

function fontesDoFundido(object) {
  const userData = lerVida(object, 'userData');
  if (userData === ILEGIVEL_VIDA) return false;
  const fundido = lerVida(userData, 'boasRuntimeMerged');
  if (fundido === ILEGIVEL_VIDA) return false;
  if (!fundido) return null;
  const fontesBrutas = lerVida(userData, 'sourceNames');
  // Lista presente mas acima do teto/ilegível é identidade
  // quebrada (false), não ausência: cair na regra do nome/
  // material tingia/molhava fonte desconhecida junto.
  if (listaVida(fontesBrutas) &&
      comprimentoLista(fontesBrutas) === null) return false;
  const fontes = itensVida(fontesBrutas);
  if (!fontes || !fontes.length) return null;
  for (const fonte of fontes) {
    // Fonte acima do teto de nome idem: identidade quebrada, sem
    // concatenar/varrer megabytes por fonte no tint/molhável.
    if (typeof fonte !== 'string' || fonte.length > NOME_VIDA_MAX) {
      return false;
    }
  }
  return fontes;
}

// C4: cache por material de origem (Map<uuidOriginal, {clone, owners}>).
// Antes `seen` devolvia o material ORIGINAL ao 2º mesh com o mesmo
// material: só o primeiro prédio de cada reboco ganhava cor (patchwork).
// Agora todos os meshes compartilham o mesmo clone tintado; owners
// rastreia os setores donos p/ poda no unload (cache não vaza por ciclo
// de streaming). Clone marcado: replay de tintSector não clona de novo
// nem tinge duas vezes. Material não-fachada não entra no cache (nome do
// objeto decide; outro mesh com o mesmo material pode ser fachada).
export function tintFacadeMaterials(root, cache = new Map()) {
  // Cache fora do contrato (null de config/save, objeto sem get/set)
  // lançava TypeError ao ler .get em vez de cair no padrão declarado
  // (mesma régua das opções null dos outros temas). Registro quebrado
  // no cache (sem clone com cor ou sem owners Set) idem: derrubava
  // no owners.add ou entrava como material inválido no mesh — vale
  // como ausente e é substituído pelo registro são. Getter/método
  // do cache que lança idem: get ilegível vale ausente, set que
  // lança não derruba o tint já aplicado no mesh.
  if (typeof lerVida(cache, 'get') !== 'function'
      || typeof lerVida(cache, 'set') !== 'function') cache = new Map();
  const cacheGet = (chave) => {
    try { return cache.get(chave); } catch { return undefined; }
  };
  const cacheSet = (chave, valor) => {
    try { cache.set(chave, valor); } catch { /* sem registro declarado */ }
  };
  const registroValido = (registro) => {
    if (!registro || typeof registro !== 'object') return false;
    const clone = lerVida(registro, 'clone');
    if (!clone || clone === ILEGIVEL_VIDA) return false;
    const cor = lerVida(clone, 'color');
    return !!cor && cor !== ILEGIVEL_VIDA
      && lerVida(registro, 'owners') instanceof Set;
  };
  const registrarDono = (registro) => {
    try { lerVida(registro, 'owners').add(root); } catch { /* idem */ }
  };
  let tinted = 0;
  const traverse = lerVida(root, 'traverse');
  if (typeof traverse !== 'function') return 0;
  try {
    traverse.call(root, (object) => {
      const isMesh = lerVida(object, 'isMesh');
      if (!isMesh || isMesh === ILEGIVEL_VIDA) return;
      const materialBruto = lerVida(object, 'material');
      if (materialBruto === ILEGIVEL_VIDA) return;
      const materiaisLista = itensVida(materialBruto);
      const wasArray = materiaisLista !== null;
      const materials = wasArray ? materiaisLista : [materialBruto];
      let novos = 0;
      const mapped = materials.map((material) => {
        if (!material || material === ILEGIVEL_VIDA) return material;
        const cor = lerVida(material, 'color');
        if (!cor || cor === ILEGIVEL_VIDA) return material;
        const origemBruta = lerVida(lerVida(material, 'userData'),
          'boasTintOrigem');
        const origem = typeof origemBruta === 'string' && origemBruta
          ? origemBruta : null;
        if (origem) {
          // Replay depois da poda do unload: o clone segue no mesh mas
          // saiu do cache — sem re-registrar, o próximo mesh com o
          // material original criava um segundo clone (patchwork de
          // volta) e este clone escapava do dispose.
          const registro = cacheGet(origem);
          if (registroValido(registro)) registrarDono(registro);
          else cacheSet(origem, { clone: material, owners: new Set([root]) });
          return material;
        }
        const nomeMaterial = nomeVida(lerVida(material, 'name'));
        const nomeObjeto = nomeVida(lerVida(object, 'name'));
        // Nome acima do teto: identidade quebrada, não tinge (o
        // vizinho são segue na travessia).
        if (nomeMaterial === null || nomeObjeto === null) return material;
        const name = `${nomeMaterial} ${nomeObjeto}`;
        // Elegibilidade antes do cache: material neutro compartilhado
        // (concreto do prédio e da escada/terreno) tingia o mesh não-
        // fachada se o prédio viesse primeiro na travessia — resultado
        // dependia da ordem dos filhos no GLB.
        // Fundido do merge de cidade tem nome sintético ("merged
        // runtime ... <material>"): quem decide fachada é o nome de
        // cada fonte (sourceNames), senão prédio em material neutro
        // (concreto) perdia o tint que teria solto. Só tinge se TODAS
        // as fontes forem fachada: grupo misto prédio+escada no mesmo
        // material/balde segue sem tint em vez de tingir a escada.
        const fontes = fontesDoFundido(object);
        if (fontes === false) return material; // identidade quebrada: não tinge
        const elegivel = Array.isArray(fontes) && fontes.length
          ? fontes.every((fonte) =>
              FACADE_NAME.test(`${nomeMaterial} ${fonte}`))
          : FACADE_NAME.test(name);
        // Protegido vence o material de fachada: escada/terreno em
        // reboco ganhava cor de prédio (a proteção só olhava o nome do
        // material) e o grupo fundido prédio+escada em reboco tingia a
        // escada junto — a proteção do grupo misto só valia em material
        // neutro. Nome do objeto/fonte protegido não tinge, como o
        // SKIP das janelas; fonte genérica em reboco segue tingindo
        // pelo material.
        const protegido = PROTECTED_NAME.test(nomeMaterial) ||
          (Array.isArray(fontes) && fontes.length
            ? fontes.some((fonte) => PROTECTED_NAME.test(fonte))
            : PROTECTED_NAME.test(nomeObjeto));
        if (!elegivel || protegido) return material;
        const uuid = lerVida(material, 'uuid');
        if (typeof uuid !== 'string' || !uuid) return material;
        const cached = cacheGet(uuid);
        if (registroValido(cached)) {
          registrarDono(cached);
          return lerVida(cached, 'clone');
        }
        const clonar = lerVida(material, 'clone');
        if (typeof clonar !== 'function') return material;
        let clone;
        try { clone = clonar.call(material); } catch { return material; }
        const corClone = lerVida(clone, 'color');
        const misturar = lerVida(corClone, 'lerp');
        if (!clone || typeof clone !== 'object'
          || !corClone || corClone === ILEGIVEL_VIDA
          || typeof misturar !== 'function') return material;
        // Cor fora do domínio era o elo restante da régua já
        // fechada no aplicarMolhadoMaterial: componente NaN/
        // infinito/texto virava NaN (ou texto) no lerp e o clone
        // quebrado entrava no cache compartilhado p/ todo prédio
        // do mesmo reboco; finito absurdo (1e308/-50) seguia
        // estourado após a mistura. Finito satura em [0,1] (o
        // domínio da cor difusa do GLB) antes do lerp; ilegível
        // não tinge nem registra clone, o são ao lado segue.
        const componentes = ['r', 'g', 'b'].map(
          (canal) => lerVida(corClone, canal));
        if (!componentes.every((v) => Number.isFinite(v))) return material;
        const palette = new THREE.Color(FACADE_PALETTE[Math.floor(hashText(name) * FACADE_PALETTE.length)]);
        // Mistura com a cor autoral: ganha vida sem apagar o material do Blender.
        try {
          corClone.r = Math.min(1, Math.max(0, componentes[0]));
          corClone.g = Math.min(1, Math.max(0, componentes[1]));
          corClone.b = Math.min(1, Math.max(0, componentes[2]));
          misturar.call(corClone, palette, 0.55);
        } catch { return material; }
        const roughness = lerVida(clone, 'roughness');
        try {
          // Piso 0 idem: roughness negativo finito passava cru
          // pelo teto 0,92 e ficava fora do domínio p/ sempre.
          clone.roughness = Math.max(0, Math.min(0.92,
            Number.isFinite(roughness) ? roughness : 0.85));
        } catch { /* clone congelado: cor já misturada segue */ }
        const userDataClone = lerVida(clone, 'userData');
        try {
          clone.userData = {
            ...(userDataClone && typeof userDataClone === 'object'
              ? userDataClone : {}),
            boasTintOrigem: uuid,
          };
        } catch {
          try { clone.userData = { boasTintOrigem: uuid }; } catch { /* idem */ }
        }
        cacheSet(uuid, { clone, owners: new Set([root]) });
        novos++;
        return clone;
      });
      // Mesh congelado/setter que lança não finge tint aplicado:
      // conta só o que entrou, vizinho são segue na travessia.
      try {
        object.material = wasArray ? mapped : mapped[0];
        tinted += novos;
      } catch { /* sem escrita declarada neste mesh */ }
    });
  } catch { /* travessia que lança: vale o já aplicado */ }
  return tinted;
}

// Poda registros cujo dono saiu da cena (unload do setor remove o root
// do pai) ou dono nomeado; registro com outro dono vivo permanece.
// `permanente` (cena inicial) nunca poda. Devolve quantos saíram.
export function podarRegistrosPorDono(registros, opcoes = {}) {
  // Opções não-objeto (null de save/URL/config) lançavam TypeError
  // opaco na desestruturação; fora do contrato vale o padrão
  // inteiro declarado (mesma régua de planoCsm2/configSombra).
  if (!opcoes || typeof opcoes !== 'object') opcoes = {};
  // Getter hostil nas opções derrubava a poda inteira na
  // desestruturação: régua única do tema, campo ilegível vale o
  // padrão dele e o são ao lado segue valendo.
  const dono = campoOpcoesCeu(opcoes, 'dono', null);
  const permanente = campoOpcoesCeu(opcoes, 'permanente', null);
  // Registro quebrado no mesmo cache que o tint já tolera (sem
  // owners Set, getter hostil em owners/parent) lançava aqui e
  // derrubava a poda inteira: o registro são ao lado nunca podava
  // e o cache vazava a cada unload. Sem dono provado o registro
  // sai (clone no mesh re-registra no replay, como no tint);
  // parent ilegível vale sem pai provado. Registros fora do
  // contrato (sem iterador/delete legível) valem poda vazia.
  const apagarRegistro = lerVida(registros, 'delete');
  const iterador = lerVida(registros, Symbol.iterator);
  if (typeof apagarRegistro !== 'function'
      || typeof iterador !== 'function') return 0;
  let removidos = 0;
  let entradas;
  try { entradas = iterador.call(registros); } catch { return 0; }
  for (;;) {
    let passo;
    try { passo = entradas.next(); } catch { break; }
    if (!passo || typeof passo !== 'object'
        || lerVida(passo, 'done')) break;
    const entrada = lerVida(passo, 'value');
    let chave; let registro;
    try {
      if (!Array.isArray(entrada)) continue;
      [chave, registro] = entrada;
    } catch { continue; }
    const ownersBrutos = lerVida(registro, 'owners');
    let owners = null;
    try {
      if (ownersBrutos instanceof Set) owners = ownersBrutos;
    } catch { owners = null; }
    let algumVivo = false;
    if (owners) {
      // Fotografia com teto: owners real é setor (dezenas); acima
      // do teto de contagem do tema vale identidade quebrada, sem
      // espalhar conjunto gigante a cada unload.
      const foto = [];
      let quebrado = false;
      try {
        for (const owner of owners) {
          if (foto.length >= 1_000_000) { quebrado = true; break; }
          foto.push(owner);
        }
      } catch { quebrado = true; }
      if (!quebrado) {
        for (const owner of foto) {
          if (owner === permanente) { algumVivo = true; continue; }
          const pai = dono ? null : lerVida(owner, 'parent');
          const sai = dono ? owner === dono
            : !pai || pai === ILEGIVEL_VIDA;
          if (!sai) { algumVivo = true; continue; }
          try { owners.delete(owner); } catch { /* dono morto segue fora da conta */ }
        }
      }
    }
    if (!algumVivo) {
      try {
        if (apagarRegistro.call(registros, chave) !== false) removidos++;
      } catch { /* sem poda declarada neste registro */ }
    }
  }
  return removidos;
}

function routePoints(config, roadNetwork) {
  // Fronteira do config/rede candidatos: era o elo restante cru do
  // arquivo — routes/edges/ponto revogado, getter hostil em
  // routes/points/spawn/crossing e coordenada Symbol/BigInt
  // lançavam aqui e desligavam a vida visual inteira na criação
  // (o main captura e a sessão perde céu/props/janelas), inclusive
  // com a rota sã ao lado; lista esparsa gigante idem no for-of.
  // Fotografia única pelas réguas SSOT do tema (lerCampo/ehLista/
  // itensLista, com o teto de contagem dela): campo ilegível vale
  // ausente (o próximo nome do mesmo dado segue valendo), lista
  // acima do teto vale ilegível inteira e coordenada só vale
  // número finito no teto SSOT — texto coagido/Symbol não vira
  // âncora. Teto é de sanidade do dado, não de qualidade: cidade
  // maior escala por mais setores em qualquer tier (GTX 750 é
  // piso, não teto).
  const points = [];
  const lista = (v) => {
    const itens = ehLista(v) ? itensLista(v) : [];
    return ehLista(itens) ? itens : [];
  };
  // Primeira lista legível entre os nomes do mesmo dado: getter
  // hostil, lista revogada ou acima do teto vale ausente e o nome
  // irmão são (path/arestas) segue valendo; lista vazia legível é
  // escolha declarada e não cai no irmão, como antes.
  const primeiraLista = (obj, chaves) => {
    for (const chave of chaves) {
      const valor = lerCampo(obj, chave);
      if (!valor || valor === CAMPO_ILEGIVEL || !ehLista(valor)) continue;
      const itens = itensLista(valor);
      if (ehLista(itens)) return itens;
    }
    return [];
  };
  const coordOk = (v) => Number.isFinite(v) && Math.abs(v) <= COORD_MAX_M;
  const fotoPonto = (point, aceita2 = false, aceitaObjeto = false) => {
    if (ehLista(point)) {
      const itens = itensLista(point);
      if (!ehLista(itens)) return null;
      if (itens.length >= 3 && coordOk(itens[0]) && coordOk(itens[2])) {
        return [itens[0], Number.isFinite(itens[1]) ? itens[1] : 0, itens[2]];
      }
      if (aceita2 && itens.length === 2
        && coordOk(itens[0]) && coordOk(itens[1])) {
        return [itens[0], 0, itens[1]];
      }
      return null;
    }
    if (aceitaObjeto && point && typeof point === 'object') {
      const x = lerCampo(point, 'x');
      const z = lerCampo(point, 'z');
      if (coordOk(x) && coordOk(z)) {
        const y = lerCampo(point, 'y') || 0;
        return [x, Number.isFinite(y) ? y : 0, z];
      }
    }
    return null;
  };
  for (const route of lista(lerCampo(config, 'routes'))) {
    const pts = primeiraLista(route, ['points', 'path', 'waypoints']);
    for (const point of pts) {
      const foto = fotoPonto(point, false, true);
      if (foto) points.push(foto);
    }
  }
  const edges = primeiraLista(roadNetwork, ['edges', 'arestas']);
  for (const edge of edges) {
    const pts = primeiraLista(edge, ['points', 'geometry', 'path']);
    for (const point of pts) {
      const foto = fotoPonto(point, true);
      if (foto) points.push(foto);
    }
  }
  for (const chave of ['spawn', 'junction']) {
    const foto = fotoPonto(lerCampo(config, chave));
    if (foto) points.push(foto);
  }
  const crossing = lerCampo(config, 'crossing');
  for (const point of lista(lerCampo(crossing, 'points'))) {
    const foto = fotoPonto(point);
    if (foto) points.push(foto);
  }
  return points;
}

function propPlacements(config, roadNetwork, sampleGround) {
  const random = seeded(20261214);
  const anchors = routePoints(config, roadNetwork);
  const placements = { trees: [], lamps: [], planters: [], bollards: [] };
  if (!anchors.length) return placements;
  const seen = new Set();
  let cursor = 0;
  for (let i = 0; i < anchors.length; i++) {
    const a = anchors[i];
    const b = anchors[(i + 1) % anchors.length];
    const dx = b[0] - a[0], dz = b[2] - a[2];
    const length = Math.hypot(dx, dz);
    if (!Number.isFinite(length) || length < 4 || length > 260) continue;
    const steps = Math.max(1, Math.floor(length / 16));
    for (let step = 0; step < steps; step++) {
      cursor++;
      const t = (step + 0.5) / steps;
      const side = cursor % 2 ? 1 : -1;
      const offset = 5.2 + random() * 1.6;
      const x = a[0] + dx * t + (-dz / length) * offset * side;
      const z = a[2] + dz * t + (dx / length) * offset * side;
      const key = `${Math.round(x / 7)},${Math.round(z / 7)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      // Callback do chamador que lança (ou não-função) vale sem
      // chão provado, mesma régua do grounding do veículo: cai no
      // y da âncora declarado abaixo, sem desligar a vida visual
      // inteira (céu/props/janelas) por uma amostra quebrada.
      let ground = null;
      try {
        ground = typeof sampleGround === 'function'
          ? sampleGround(x, z) : null;
      } catch { ground = null; }
      const y = Number.isFinite(ground) ? ground : a[1];
      if (!Number.isFinite(y) || y < 2 || y > 95) continue;
      const item = { x, y, z, scale: 0.85 + random() * 0.45, rotation: random() * Math.PI * 2 };
      if (cursor % 3 === 0) placements.lamps.push(item);
      else if (cursor % 5 === 0) placements.planters.push(item);
      else placements.trees.push(item);
      if (cursor % 4 === 0) placements.bollards.push({ ...item, x: x - (-dz / length) * 2.2 * side, z: z - (dx / length) * 2.2 * side });
    }
  }
  placements.trees = placements.trees.slice(0, 110);
  placements.lamps = placements.lamps.slice(0, 70);
  placements.planters = placements.planters.slice(0, 50);
  placements.bollards = placements.bollards.slice(0, 80);
  return placements;
}

// Props nas calcadas REAIS da rede autoral (rev.5): grade deterministica
// sobre os bounds da malha visual role=sidewalk; ponto so entra se o
// amostrador de calcada confirmar chao ali, longe da pista (>=1,1 m),
// fora de rampa de travessia, fora de pegada de predio candidata e sem
// degrau forte ao redor. Sem calcada no dado = sem prop (nada inventado).
export function authoredSidewalkPlacements(doc, opcoes = {}) {
  if (!opcoes || typeof opcoes !== 'object') opcoes = {};
  const spacingBruto = campoOpcoesCeu(opcoes, 'spacing', 15);
  const focoPontos = campoOpcoesCeu(opcoes, 'focoPontos', null);
  // Fronteira do doc candidato (mesma régua já aplicada a
  // building_collision/streaming): meshes/decals/navigation fora
  // do formato lançavam TypeError e derrubavam a vida visual
  // inteira, em vez de a fonte quebrada simplesmente não gerar
  // prop/travessia. Só lista de verdade e item objeto entram;
  // malha sem positions/indices não é calcada utilizável, e
  // spacing fora do domínio volta ao padrão declarado (NaN
  // colapsava todos os candidatos numa célula só).
  const spacing = Number.isFinite(spacingBruto) && spacingBruto > 0
    ? spacingBruto : 15;
  // A checagem de tipo crua também lançava: doc/meshes/malha/
  // positions revogados (ou getter hostil) derrubavam a função
  // antes de a fonte quebrada virar "sem calcada" — inclusive a
  // malha sã ao lado. Fotografia única pela régua SSOT da
  // geometria (lerCampo/ehLista/itensLista, com o teto de
  // contagem dela): campo ilegível vale ausente, lista acima do
  // teto vale ilegível inteira (nunca truncar fingindo rede
  // completa) e o restante da função só lê a fotografia.
  const lista = (v) => {
    const itens = ehLista(v) ? itensLista(v) : [];
    return ehLista(itens) ? itens : [];
  };
  const listaNumericaFoto = (v) => {
    if (ArrayBuffer.isView(v)) return v;
    const itens = ehLista(v) ? itensLista(v) : null;
    return ehLista(itens) ? itens : null;
  };
  const meshes = lista(lerCampo(doc, 'meshes')).map((m) => {
    if (!m || typeof m !== 'object') return null;
    const positions = listaNumericaFoto(lerCampo(m, 'positions'));
    const indices = listaNumericaFoto(lerCampo(m, 'indices'));
    if (!positions || !indices) return null;
    return { layer: lerCampo(m, 'layer'), role: lerCampo(m, 'role'),
      positions, indices };
  }).filter(Boolean);
  const calcadas = meshes.filter((m) => m.layer === 'visual' && m.role === 'sidewalk');
  if (!calcadas.length) return null;
  const rampas = meshes.filter((m) => m.layer === 'visual' && m.role === 'ramp');
  const amostraCalcada = amostradorMalhas(calcadas);
  const amostraRampa = rampas.length ? amostradorMalhas(rampas) : () => null;
  const amostraPista = amostradorPista({ meshes });
  // Triângulo só vale com índice inteiro dentro da malha e
  // coordenada no teto SSOT (mesma régua do amostrador): índice
  // quebrado/absurdo gerava centroide NaN e borda inventada.
  const trianguloValido = (p, idx, i) => [idx[i], idx[i + 1], idx[i + 2]]
    .every((k) => Number.isInteger(k) && k >= 0 && k * 3 + 2 < p.length
      && [0, 1, 2].every((d) => Number.isFinite(p[k * 3 + d])
        && Math.abs(p[k * 3 + d]) <= COORD_MAX_M));
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const m of calcadas) { const p = m.positions;
    for (let i = 0; i + 2 < p.length; i += 3) {
      if (!Number.isFinite(p[i]) || Math.abs(p[i]) > COORD_MAX_M
        || !Number.isFinite(p[i + 2]) || Math.abs(p[i + 2]) > COORD_MAX_M) continue;
      if (p[i] < minX) minX = p[i]; if (p[i] > maxX) maxX = p[i];
      if (p[i + 2] < minZ) minZ = p[i + 2]; if (p[i + 2] > maxZ) maxZ = p[i + 2]; } }
  // Pegadas candidatas de predio (building_collision) indexadas em grade.
  // Fronteira do dado candidato: obstacles nao-lista lancava no
  // forEach e bounds string/esparso/invertido entrava cru na grade.
  // Bounds finito gigante (ex.: +-10.000 km) fazia a indexacao
  // iterar bilhoes de celulas e travava a criacao da vida visual
  // sem excecao p/ o catch do chamador. So bounds numerico ordenado
  // entra, e a grade indexa apenas a intersecao com a area das
  // calcadas (+ margem das sondas de borda): o teste ponto-dentro
  // segue usando os bounds inteiros, entao pegada enorme legitima
  // continua rejeitando prop sem custar a area dela em celulas.
  const boundsObstaculoValidos = (b) => ehLista(b)
    && ehLista(b[0]) && ehLista(b[1])
    && [0, 1, 2].every((i) => Number.isFinite(b[0][i])
      && Number.isFinite(b[1][i]) && b[0][i] <= b[1][i]);
  const obstaculos = lista(lerCampo(
    lerCampo(doc, 'building_collision'), 'obstacles'))
    .map((o) => {
      if (!o || typeof o !== 'object') return null;
      const boundsBrutos = lista(lerCampo(o, 'bounds'));
      const vertices = lista(lerCampo(o, 'vertices'));
      return { bounds: [lista(boundsBrutos[0]), lista(boundsBrutos[1])],
        vertices: vertices.length ? vertices : undefined };
    })
    .filter((o) => o && boundsObstaculoValidos(o.bounds));
  const gradeObs = new Map(); const csObs = 32;
  const gxMinArea = Math.floor((minX - 2) / csObs);
  const gxMaxArea = Math.floor((maxX + 2) / csObs);
  const gzMinArea = Math.floor((minZ - 2) / csObs);
  const gzMaxArea = Math.floor((maxZ + 2) / csObs);
  obstaculos.forEach((o, idx) => { const b = o.bounds;
    const gx0 = Math.max(Math.floor(b[0][0] / csObs), gxMinArea);
    const gx1 = Math.min(Math.floor(b[1][0] / csObs), gxMaxArea);
    const gz0 = Math.max(Math.floor(b[0][2] / csObs), gzMinArea);
    const gz1 = Math.min(Math.floor(b[1][2] / csObs), gzMaxArea);
    for (let gx = gx0; gx <= gx1; gx++)
      for (let gz = gz0; gz <= gz1; gz++) {
        const k = gx + ',' + gz; if (!gradeObs.has(k)) gradeObs.set(k, []); gradeObs.get(k).push(idx); } });
  const dentroDePredio = (x, y, z) => {
    for (const idx of gradeObs.get(Math.floor(x / csObs) + ',' + Math.floor(z / csObs)) || []) {
      const b = obstaculos[idx].bounds;
      if (x >= b[0][0] - 0.6 && x <= b[1][0] + 0.6 && z >= b[0][2] - 0.6 && z <= b[1][2] + 0.6
        && y >= b[0][1] - 1 && y <= b[1][1]) return true; }
    return false; };
  // Pegada exata: ponto-no-poligono dos vertices da pegada candidata
  // (o AABB de predio diagonal cobre calcada/rua e rejeita prop em
  // calcada confirmada). Sem vertices no dado = AABB conservador.
  const dentroDePredioExato = (x, y, z) => {
    for (const o of obstaculos) { const b = o.bounds; if (!b) continue;
      if (x < b[0][0] - 0.6 || x > b[1][0] + 0.6
        || z < b[0][2] - 0.6 || z > b[1][2] + 0.6
        || y < b[0][1] - 1 || y > b[1][1]) continue;
      const v = o.vertices;
      if (!Array.isArray(v) || v.length < 9) return true;
      let dentro = false;
      for (let i = 0, j = v.length - 3; i < v.length; j = i, i += 3) {
        const xi = v[i], zi = v[i + 2], xj = v[j], zj = v[j + 2];
        if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / (zj - zi) + xi))
          dentro = !dentro;
      }
      if (dentro) return true;
    }
    return false; };
  const random = seeded(20261215);
  const placements = { trees: [], lamps: [], planters: [], bollards: [] };
  // Sob streaming (onda 2 nº 9) placements nascem só dos setores
  // residentes do boot: parcial declarado no snapshot, não fingido
  // rede inteira. Sombras de prédio vêm do building_collision global
  // residente e não são parciais. Quem decide é a régua única do
  // authoredStreets: ativo cru ('false' truthy, true declarado no
  // dado sem controlador) declarava parcial e stats() ausente/que
  // lança derrubava a vida visual inteira na criação.
  const streaming = lerCampo(doc, 'streaming');
  const parcialStreaming = streamingAtivoDoc({ streaming });
  let setoresResidentes = null;
  if (parcialStreaming) {
    try {
      const statsFn = lerCampo(streaming, 'stats');
      const residentes = lerCampo(
        typeof statsFn === 'function' ? statsFn.call(streaming) : null,
        'residentes');
      setoresResidentes = Number.isInteger(residentes) && residentes >= 0
        ? residentes : null;
    } catch { setoresResidentes = null; }
  }
  const stats = { candidatos: 0, aceitos: 0, semCalcada: 0, pertoDaPista: 0,
    emRampa: 0, emPredio: 0, degrau: 0, respiro: 0, bounds: { minX, maxX, minZ, maxZ },
    parcialStreaming, setoresResidentes };
  // Candidatos = centroides dos triangulos da calcada (dentro dela por
  // construcao), deduplicados em grade de `spacing` m e embaralhados com
  // semente fixa p/ nao enviesar p/ os primeiros setores do pacote.
  const celulas = new Map();
  for (const m of calcadas) { const p = m.positions, idx = m.indices;
    for (let i = 0; i + 2 < idx.length; i += 3) {
      if (!trianguloValido(p, idx, i)) continue;
      const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
      const x = (p[a] + p[b] + p[c]) / 3, z = (p[a + 2] + p[b + 2] + p[c + 2]) / 3;
      const k = Math.round(x / spacing) + ',' + Math.round(z / spacing);
      if (!celulas.has(k)) celulas.set(k, [x, z]); } }
  const candidatos = [...celulas.values()];
  for (let i = candidatos.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [candidatos[i], candidatos[j]] = [candidatos[j], candidatos[i]]; }
  for (const [x, z] of candidatos) {
      stats.candidatos++;
      const y = amostraCalcada(x, z);
      if (!Number.isFinite(y) || y < 2 || y > 95) { stats.semCalcada++; continue; }
      const yr = amostraRampa(x, z);
      if (Number.isFinite(yr) && Math.abs(yr - y) < 0.35) { stats.emRampa++; continue; }
      let rejeita = false;
      for (const [dx, dz] of [[1.1, 0], [-1.1, 0], [0, 1.1], [0, -1.1]]) {
        const yp = amostraPista(x + dx, z + dz);
        if (Number.isFinite(yp) && yp > y - 0.45) { rejeita = true; break; } }
      if (rejeita) { stats.pertoDaPista++; continue; }
      if (dentroDePredio(x, y, z)) { stats.emPredio++; continue; }
      for (const [dx, dz] of [[1.2, 0], [-1.2, 0], [0, 1.2], [0, -1.2]]) {
        const yc = amostraCalcada(x + dx, z + dz);
        if (Number.isFinite(yc) && Math.abs(yc - y) > 0.4) { rejeita = true; break; } }
      if (rejeita) { stats.degrau++; continue; }
      const r = random();
      if (r < 0.18) { stats.respiro++; continue; }
      const item = { x, y, z, scale: 0.85 + random() * 0.45, rotation: random() * Math.PI * 2 };
      if (r < 0.62) placements.trees.push(item);
      else if (r < 0.86) placements.lamps.push(item);
      else placements.planters.push(item);
      stats.aceitos++;
  }
  // Balizadores na borda calcada/pista derivada da geometria: aresta de
  // fronteira da malha de calcada (usada por 1 triangulo) com pista
  // confirmada do outro lado e abaixo do meio-fio. Sem borda com pista
  // no dado = sem balizador (nada inventado); direcao = angulo da aresta.
  const contagemAresta = new Map(); const arestas = new Map();
  const chaveVertice = (x, z) => Math.round(x * 20) + ',' + Math.round(z * 20);
  for (const m of calcadas) { const p = m.positions, idx = m.indices;
    for (let i = 0; i + 2 < idx.length; i += 3) {
      if (!trianguloValido(p, idx, i)) continue;
      const vs = [idx[i], idx[i + 1], idx[i + 2]].map((v) => [p[v * 3], p[v * 3 + 2]]);
      for (let e = 0; e < 3; e++) {
        const a = vs[e], b = vs[(e + 1) % 3];
        const ka = chaveVertice(a[0], a[1]), kb = chaveVertice(b[0], b[1]);
        if (ka === kb) continue;
        const k = ka < kb ? ka + '|' + kb : kb + '|' + ka;
        contagemAresta.set(k, (contagemAresta.get(k) || 0) + 1);
        if (!arestas.has(k)) arestas.set(k, [a, b]);
      } } }
  stats.bordasCalcada = 0; stats.bordaSemPista = 0;
  const celulaBalizador = new Set();
  for (const [k, [a, b]] of arestas) {
    if (contagemAresta.get(k) !== 1) continue;
    const dx = b[0] - a[0], dz = b[1] - a[1], comp = Math.hypot(dx, dz);
    if (comp < 0.3) continue;
    stats.bordasCalcada++;
    const nx = -dz / comp, nz = dx / comp;
    const passos = Math.max(1, Math.floor(comp / 12));
    for (let s = 0; s < passos; s++) {
      const t = (s + 0.5) / passos, mx = a[0] + dx * t, mz = a[1] + dz * t;
      const celula = Math.round(mx / 9) + ',' + Math.round(mz / 9);
      if (celulaBalizador.has(celula)) continue;
      let colocado = false;
      for (const lado of [1, -1]) {
        const x = mx + nx * lado * 0.45, z = mz + nz * lado * 0.45;
        const y = amostraCalcada(x, z);
        if (!Number.isFinite(y) || y < 2 || y > 95) continue;
        // Pista do outro lado da borda, abaixo do meio-fio (sonda a
        // 1,6 m e 2,6 m p/ atravessar a guia); sem pista, nao e borda
        // de rua (pode ser fundo de lote/setor) e nao entra.
        let pistaAbaixo = false;
        for (const d of [1.6, 2.6]) {
          const yp = amostraPista(mx - nx * lado * d, mz - nz * lado * d);
          if (Number.isFinite(yp) && yp <= y - 0.05) { pistaAbaixo = true; break; } }
        if (!pistaAbaixo) continue;
        const ypDentro = amostraPista(x, z);
        if (Number.isFinite(ypDentro) && ypDentro > y - 0.45) continue;
        const yr = amostraRampa(x, z);
        if (Number.isFinite(yr) && Math.abs(yr - y) < 0.35) continue;
        if (dentroDePredio(x, y, z)) continue;
        placements.bollards.push({ x, y, z, scale: 1, rotation: Math.atan2(dz, dx) });
        celulaBalizador.add(celula); colocado = true; break;
      }
      if (!colocado) stats.bordaSemPista++;
    }
  }
  // Braco do poste voltado p/ a pista: sonda radial no amostrador de
  // pista (dado real) em 16 direcoes e raios crescentes; a media das
  // direcoes com pista confirmada abaixo da calcada define o rumo do
  // braco. Sem pista em ate 6,4 m = poste simetrico, sem braco
  // inventado (rotation segue aleatoria e a luz fica sobre o poste).
  stats.postesComBraco = 0; stats.postesSemPistaPerto = 0;
  for (const lamp of placements.lamps) {
    let dir = null;
    for (const raio of [2.2, 3.4, 4.8, 6.4]) {
      let somaX = 0, somaZ = 0, achados = 0;
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2, dx = Math.cos(a), dz = Math.sin(a);
        const yp = amostraPista(lamp.x + dx * raio, lamp.z + dz * raio);
        if (Number.isFinite(yp) && yp <= lamp.y - 0.05) { somaX += dx; somaZ += dz; achados++; }
      }
      if (achados) { const m = Math.hypot(somaX, somaZ);
        if (m > 0.01) dir = [somaX / m, somaZ / m]; break; }
    }
    if (dir) { lamp.braco = true; lamp.rotation = Math.atan2(-dir[1], dir[0]);
      stats.postesComBraco++; }
    else stats.postesSemPistaPerto++;
  }
  // Travessias reais do dado autoral: zebra dos decals + centroides
  // das rampas de travessia (malha role=ramp) + arestas de travessia
  // da navegacao pedestre, deduplicados em grade de 14 m. Balizador a
  // <=11 m de uma travessia vira REFORCADO (mais alto, emissivo) em
  // mesh proprio; sem travessia no dado, nenhum reforco inventado.
  const pontosTravessia=[];const celTravessia=new Set();
  const fontesTravessia={zebra:0,rampas:0,navegacao:0};
  const addTravessia=(x,z,fonte)=>{
    if(!Number.isFinite(x)||!Number.isFinite(z))return;
    const k=Math.round(x/14)+','+Math.round(z/14);
    if(celTravessia.has(k))return;
    celTravessia.add(k);pontosTravessia.push([x,z]);fontesTravessia[fonte]++;};
  const itensDecal=lista(lerCampo(lerCampo(doc,'decals'),'items'))
    .filter((item)=>item&&typeof item==='object')
    .map((item)=>({kind:lerCampo(item,'kind'),
      crossing:lerCampo(item,'crossing'),
      quad:lista(lerCampo(item,'quad')).map((p)=>lista(p))}));
  const pontosQuad=(item)=>item.quad
    .filter((p)=>Number.isFinite(p[0])&&Number.isFinite(p[2]));
  for(const item of itensDecal){
    if(item.kind!=='zebra')continue;
    const pts=pontosQuad(item);
    if(!pts.length)continue;
    addTravessia(pts.reduce((a,p)=>a+p[0],0)/pts.length,
      pts.reduce((a,p)=>a+p[2],0)/pts.length,'zebra');}
  for(const m of rampas){const p=m.positions,idx=m.indices;
    for(let i=0;i+2<idx.length;i+=3){
      if(!trianguloValido(p,idx,i))continue;
      const a=idx[i]*3,b=idx[i+1]*3,c=idx[i+2]*3;
      addTravessia((p[a]+p[b]+p[c])/3,(p[a+2]+p[b+2]+p[c+2])/3,'rampas');}}
  const navegacao=lerCampo(doc,'navigation');
  const nosNav=new Map(lista(lerCampo(navegacao,'nodes'))
    .filter((n)=>n&&typeof n==='object')
    .map((n)=>[lerCampo(n,'id'),lista(lerCampo(n,'position'))])
    .filter(([,posicao])=>Number.isFinite(posicao[0])
      &&Number.isFinite(posicao[2])));
  const arestasNav=lista(lerCampo(navegacao,'edges'))
    .filter((e)=>e&&typeof e==='object')
    .map((e)=>({kind:lerCampo(e,'kind'),from:lerCampo(e,'from'),
      to:lerCampo(e,'to'),crossing:lerCampo(e,'crossing')}))
    .filter((e)=>typeof e.kind==='string');
  for(const e of arestasNav){
    if(!/cross|travess/i.test(e.kind))continue;
    const a=nosNav.get(e.from),b=nosNav.get(e.to);
    if(a&&b)addTravessia((a[0]+b[0])/2,(a[2]+b[2])/2,'navegacao');}
  stats.travessiasDetectadas=pontosTravessia.length;
  stats.fontesTravessia=fontesTravessia;
  if(pontosTravessia.length){
    const gradeTrav=new Map();
    for(const [x,z] of pontosTravessia){
      const k=Math.floor(x/22)+','+Math.floor(z/22);
      if(!gradeTrav.has(k))gradeTrav.set(k,[]);gradeTrav.get(k).push([x,z]);}
    for(const b of placements.bollards){
      let perto=false;
      for(let gx=Math.floor(b.x/22)-1;gx<=Math.floor(b.x/22)+1&&!perto;gx++)
        for(let gz=Math.floor(b.z/22)-1;gz<=Math.floor(b.z/22)+1&&!perto;gz++)
          for(const [x,z] of gradeTrav.get(gx+','+gz)??[])
            if(Math.hypot(b.x-x,b.z-z)<=11){perto=true;break;}
      if(perto)b.travessia=true;
    }
    // Reforcado sobrevive ao teto: ordena travessia primeiro (estavel).
    placements.bollards.sort((a,b)=>(b.travessia?1:0)-(a.travessia?1:0));
  }
  // Par flanqueando a boca da zebra: listras agrupadas por crossing,
  // eixo e bocas da aresta de travessia da navegacao (mesmo crossing
  // ou a mais perto do centro da zebra, <=6 m). Cada boca ganha DOIS
  // balizadores reforcados, um de cada lado da faixa (afastamento =
  // meia-largura real da zebra + 0,55 m), recuando p/ dentro da
  // calcada. Lado so entra se o amostrador confirmar calcada ali,
  // fora de rampa/predio e sem pista embaixo; par so entra INTEIRO —
  // um lado sem calcada no dado = nenhum dos dois, declarado nas
  // stats. Balizador existente a <=1,1 m do ponto conta como o lado
  // (vira reforcado de boca, sem duplicar). Mesmo mesh laranja da
  // rodada 5: nenhum draw call novo.
  stats.bocasZebra=0;stats.bocasZebraConfirmadas=0;stats.bocasZebraSemPar=0;
  stats.balizadoresBocaZebra=0;
  stats.bocasZebraMotivos={semCalcada:0,emRampa:0,pista:0,predio:0};
  const zebrasPorCrossing=new Map();
  for(const item of itensDecal){
    if(item.kind!=='zebra'||!pontosQuad(item).length)continue;
    const id=item.crossing??'sem-crossing';
    if(!zebrasPorCrossing.has(id))zebrasPorCrossing.set(id,[]);
    zebrasPorCrossing.get(id).push(item);
  }
  for(const [crossingId,itens] of zebrasPorCrossing){
    const pts=itens.flatMap(i=>pontosQuad(i));
    if(pts.length<4)continue;
    const cx=pts.reduce((a,p)=>a+p[0],0)/pts.length;
    const cz=pts.reduce((a,p)=>a+p[2],0)/pts.length;
    let eixo=null;
    for(const e of arestasNav){
      if(!/cross|travess/i.test(e.kind))continue;
      const a=nosNav.get(e.from),b=nosNav.get(e.to);
      if(!a||!b)continue;
      const d=Math.hypot((a[0]+b[0])/2-cx,(a[2]+b[2])/2-cz);
      const mesmo=e.crossing===crossingId;
      if(mesmo){eixo={a,b};break;}
      if(d<=6&&(!eixo||d<eixo.d))eixo={a,b,d};
    }
    if(!eixo){stats.bocasZebraSemPar+=2;continue;}
    const dx=eixo.b[0]-eixo.a[0],dz=eixo.b[2]-eixo.a[2];
    const comp=Math.hypot(dx,dz);
    if(comp<1)continue;
    const ux=dx/comp,uz=dz/comp,px=-uz,pz=ux;
    // Min/max por laço, sem spread: listras duplicadas/corrompidas
    // do mesmo crossing (40 mil decals = 160 mil pontos, dentro do
    // teto de contagem das listas) estouravam a pilha no
    // Math.max(...proj) com RangeError e derrubavam a criação da
    // vida visual inteira, inclusive a zebra sã. Cidade maior
    // escala por mais setores/crossings em qualquer tier; o laço
    // é O(pontos) como o map já era (GTX 750 é piso, não teto).
    let projMin=Infinity,projMax=-Infinity;
    for(const p of pts){
      const proj=(p[0]-cx)*px+(p[2]-cz)*pz;
      if(proj<projMin)projMin=proj;
      if(proj>projMax)projMax=proj;
    }
    const meiaLargura=(projMax-projMin)/2;
    for(const boca of [eixo.a,eixo.b]){
      stats.bocasZebra++;
      const fora=Math.sign((boca[0]-cx)*ux+(boca[2]-cz)*uz)||1;
      const lados=[];
      for(const lado of [1,-1]){
        let achado=null;
        for(const recuo of [0.25,0.85,1.45,2.05]){
          for(const extra of [0,0.6,1.2,1.8]){
            const afastamento=meiaLargura+0.55+extra;
            const x=boca[0]+px*lado*afastamento+ux*fora*recuo;
            const z=boca[2]+pz*lado*afastamento+uz*fora*recuo;
            const existente=placements.bollards
              .find(b=>Math.hypot(b.x-x,b.z-z)<=1.1);
            if(existente){achado={existente};break;}
            const y=amostraCalcada(x,z);
            if(!Number.isFinite(y)||y<2||y>95){stats.bocasZebraMotivos.semCalcada++;continue;}
            const yr=amostraRampa(x,z);
            if(Number.isFinite(yr)&&Math.abs(yr-y)<0.35){stats.bocasZebraMotivos.emRampa++;continue;}
            const yp=amostraPista(x,z);
            if(Number.isFinite(yp)&&yp>y-0.45){stats.bocasZebraMotivos.pista++;continue;}
            if(dentroDePredioExato(x,y,z)){stats.bocasZebraMotivos.predio++;continue;}
            achado={x,y,z,scale:1,rotation:Math.atan2(uz,ux),
              travessia:true,bocaZebra:true};
            break;
          }
          if(achado)break;
        }
        lados.push(achado);
      }
      if(lados.every(Boolean)){
        stats.bocasZebraConfirmadas++;
        for(const l of lados){
          if(l.existente){l.existente.travessia=true;l.existente.bocaZebra=true;}
          else placements.bollards.push(l);
          stats.balizadoresBocaZebra++;
        }
      }else stats.bocasZebraSemPar++;
    }
  }
  // Par nas bocas de travessia SEM zebra (crossing_unmarked da
  // navegacao): mesmo par inteiro da zebra, mas sem largura de faixa
  // no dado — o afastamento lateral e BUSCA por calcada confirmada
  // (1,0-2,8 m), nunca largura inventada. Boca duplicada (<=8 m de
  // outra ja vista) e travessia ja com zebra perto (<=14 m do centro)
  // nao ganham par novo. TETO PROPRIO de 24 bocas (48 balizadores).
  // Com foco do corredor (spawn/rotas do config, dado do jogo):
  // metade do teto vai p/ as bocas mais perto do corredor e metade
  // segue espalhada (stride) pelo resto da rede; sem foco, stride
  // puro como na rodada 7. Fora do teto fica declarado nas stats.
  // Mesmo mesh laranja: nenhum draw call novo.
  const TETO_BOCAS_SEM_ZEBRA=24;
  stats.arestasSemZebra=0;stats.bocasSemZebra=0;
  stats.bocasSemZebraCandidatas=0;stats.bocasSemZebraConfirmadas=0;
  stats.bocasSemZebraSemPar=0;stats.bocasSemZebraForaDoTeto=0;
  stats.bocasSemZebraDuplicadas=0;stats.bocasSemZebraComZebra=0;
  stats.balizadoresBocaSemZebra=0;stats.tetoBocasSemZebra=TETO_BOCAS_SEM_ZEBRA;
  stats.bocasSemZebraMotivos={semCalcada:0,emRampa:0,pista:0,predio:0};
  const centrosZebra=[...zebrasPorCrossing.values()].map(itens=>{
    const pts=itens.flatMap(i=>pontosQuad(i));
    return pts.length?[pts.reduce((a,p)=>a+p[0],0)/pts.length,
      pts.reduce((a,p)=>a+p[2],0)/pts.length]:null;}).filter(Boolean);
  const paresSemZebra=[];const bocasSemZebraVistas=[];
  const existentesReivindicados=new Set();
  for(const e of arestasNav){
    if(!/cross/i.test(e.kind)||!/unmarked|sem.?zebra/i.test(e.kind))continue;
    const a=nosNav.get(e.from),b=nosNav.get(e.to);
    if(!a||!b)continue;
    stats.arestasSemZebra++;
    const dx=b[0]-a[0],dz=b[2]-a[2],comp=Math.hypot(dx,dz);
    if(comp<3||comp>80)continue;
    const mx=(a[0]+b[0])/2,mz=(a[2]+b[2])/2;
    if(centrosZebra.some(c=>Math.hypot(c[0]-mx,c[1]-mz)<=14)){
      stats.bocasSemZebraComZebra++;continue;}
    const ux=dx/comp,uz=dz/comp,px=-uz,pz=ux;
    for(const boca of [a,b]){
      if(bocasSemZebraVistas.some(v=>Math.hypot(v[0]-boca[0],v[2]-boca[2])<=8)){
        stats.bocasSemZebraDuplicadas++;continue;}
      bocasSemZebraVistas.push(boca);
      stats.bocasSemZebra++;
      const fora=Math.sign((boca[0]-mx)*ux+(boca[2]-mz)*uz)||1;
      const lados=[];
      for(const lado of [1,-1]){
        let achado=null;
        for(const recuo of [0.25,0.85,1.45,2.05]){
          for(const afastamento of [1.0,1.6,2.2,2.8]){
            const x=boca[0]+px*lado*afastamento+ux*fora*recuo;
            const z=boca[2]+pz*lado*afastamento+uz*fora*recuo;
            const existente=placements.bollards
              .find(bb=>Math.hypot(bb.x-x,bb.z-z)<=1.1);
            if(existente){
              if(existente.bocaZebra||existentesReivindicados.has(existente))continue;
              achado={existente};break;}
            if(paresSemZebra.some(par=>par.lados.some(l=>!l.existente
              &&Math.hypot(l.x-x,l.z-z)<=1.1)))continue;
            const y=amostraCalcada(x,z);
            if(!Number.isFinite(y)||y<2||y>95){stats.bocasSemZebraMotivos.semCalcada++;continue;}
            const yr=amostraRampa(x,z);
            if(Number.isFinite(yr)&&Math.abs(yr-y)<0.35){stats.bocasSemZebraMotivos.emRampa++;continue;}
            const yp=amostraPista(x,z);
            if(Number.isFinite(yp)&&yp>y-0.45){stats.bocasSemZebraMotivos.pista++;continue;}
            if(dentroDePredioExato(x,y,z)){stats.bocasSemZebraMotivos.predio++;continue;}
            achado={x,y,z,scale:1,rotation:Math.atan2(uz,ux),
              travessia:true,bocaSemZebra:true};
            break;
          }
          if(achado)break;
        }
        lados.push(achado);
      }
      if(lados.every(Boolean)){
        for(const l of lados)if(l.existente)existentesReivindicados.add(l.existente);
        paresSemZebra.push({lados,boca:[boca[0],boca[2]]});
      }else stats.bocasSemZebraSemPar++;
    }
  }
  stats.bocasSemZebraCandidatas=paresSemZebra.length;
  const foco=lista(focoPontos)
    .map(q=>[lerCampo(q,0),lerCampo(q,1),lerCampo(q,2)])
    .filter(q=>Number.isFinite(q[0])&&Number.isFinite(q[2]));
  stats.focoCorredorPontos=foco.length;
  stats.bocasSemZebraPertoCorredor=0;
  stats.bocasSemZebraDistFocoMax=null;
  let paresSemZebraSel;
  if(paresSemZebra.length<=TETO_BOCAS_SEM_ZEBRA)paresSemZebraSel=paresSemZebra;
  else if(foco.length){
    // Idem sem spread: foco do corredor com pontos demais (rota
    // longa/duplicada, dentro do teto de contagem) estourava a
    // pilha no Math.min(...foco) e derrubava a vida visual.
    for(const par of paresSemZebra){
      let distFoco=Infinity;
      for(const q of foco){
        const d=Math.hypot(par.boca[0]-q[0],par.boca[1]-q[2]);
        if(d<distFoco)distFoco=d;
      }
      par.distFoco=distFoco;
    }
    const metadePerto=Math.ceil(TETO_BOCAS_SEM_ZEBRA/2);
    const perto=[...paresSemZebra].sort((a,b)=>a.distFoco-b.distFoco)
      .slice(0,metadePerto);
    const resto=paresSemZebra.filter(par=>!perto.includes(par));
    const espalhadas=Array.from(
      {length:TETO_BOCAS_SEM_ZEBRA-perto.length},(_,i)=>
        resto[Math.floor(i*resto.length/(TETO_BOCAS_SEM_ZEBRA-perto.length))]);
    paresSemZebraSel=[...perto,...espalhadas];
    stats.bocasSemZebraPertoCorredor=perto.length;
    stats.bocasSemZebraDistFocoMax=Math.round(
      Math.max(...perto.map(par=>par.distFoco))*10)/10;
  }else paresSemZebraSel=Array.from({length:TETO_BOCAS_SEM_ZEBRA},(_,i)=>
      paresSemZebra[Math.floor(i*paresSemZebra.length/TETO_BOCAS_SEM_ZEBRA)]);
  stats.bocasSemZebraConfirmadas=paresSemZebraSel.length;
  stats.bocasSemZebraForaDoTeto=paresSemZebra.length-paresSemZebraSel.length;
  for(const par of paresSemZebraSel)for(const l of par.lados){
    if(l.existente){l.existente.travessia=true;l.existente.bocaSemZebra=true;}
    else placements.bollards.push(l);
    stats.balizadoresBocaSemZebra++;
  }
  if(stats.balizadoresBocaZebra||stats.balizadoresBocaSemZebra)
    placements.bollards.sort((a,b)=>
      ((b.bocaZebra?3:b.bocaSemZebra?2:b.travessia?1:0)
        -(a.bocaZebra?3:a.bocaSemZebra?2:a.travessia?1:0)));
  const cap = (lista, teto) => lista.length <= teto ? lista
    : lista.filter((_, i) => i % Math.ceil(lista.length / teto) === 0).slice(0, teto);
  placements.trees = cap(placements.trees, 420);
  placements.lamps = cap(placements.lamps, 300);
  placements.planters = cap(placements.planters, 160);
  // Teto sem derrubar o par da boca: boca entra primeiro, o resto
  // (reforcado de travessia + comum) volta ao stride da rodada 5 —
  // priorizar todo o reforcado enchia os 260 so de laranja.
  const prioritarios=placements.bollards.filter((b)=>b.bocaZebra||b.bocaSemZebra);
  const restoBalizadores=placements.bollards.filter((b)=>!b.bocaZebra&&!b.bocaSemZebra);
  placements.bollards=placements.bollards.length<=260?placements.bollards
    :[...prioritarios,...cap(restoBalizadores,Math.max(0,260-prioritarios.length))].slice(0,260);
  stats.balizadores = placements.bollards.length;
  stats.balizadoresTravessia = placements.bollards.filter((b) => b.travessia).length;
  stats.balizadoresBocaZebra = placements.bollards.filter((b) => b.bocaZebra).length;
  stats.balizadoresBocaSemZebra = placements.bollards.filter((b) => b.bocaSemZebra).length;
  stats.postesComBraco = placements.lamps.filter((l) => l.braco).length;
  return { placements, stats };
}

function instanced(geometry, material, items, place) {
  if (!items.length) return null;
  const mesh = new THREE.InstancedMesh(geometry, material, items.length);
  const matrix = new THREE.Matrix4(), quaternion = new THREE.Quaternion(),
    euler = new THREE.Euler(), scale = new THREE.Vector3(), position = new THREE.Vector3();
  items.forEach((item, index) => {
    place(item, position, euler, scale);
    quaternion.setFromEuler(euler);
    matrix.compose(position, quaternion, scale);
    mesh.setMatrixAt(index, matrix);
  });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere?.();
  mesh.frustumCulled = true;
  return mesh;
}

// Copa por trecho de rua (rodada 11): o placement nao carrega nome
// de rua, entao a familia da copa vem da celula espacial de 70 m
// (trecho/quadra) — arvores do mesmo trecho compartilham familia,
// como plantio de rua, e o tom varia por arvore. Familia florida
// (ipe) e rara de proposito. Deterministico, sem inventar especie
// por rua nomeada que o dado nao traz no placement.
// Congelada como MOLHADO_CLIMA/REFLEXO_MOLHADO_OPACIDADE:
// familiaCopaArvore devolve a entrada da tabela, e mutar o
// retorno (nome/tons) envenenava a copa de todo o trecho —
// tons esvaziado fazia corCopaArvore devolver undefined p/
// a cor da instância, sem restauração.
const FAMILIAS_COPA = Object.freeze([
  { nome: 'verde-vivo', tons: [0x2e7d32, 0x43a047, 0x388e3c] },
  { nome: 'verde-escuro', tons: [0x1b5e20, 0x2e7d32, 0x33691e] },
  { nome: 'verde-claro', tons: [0x66bb6a, 0x81c784, 0x558b2f] },
  { nome: 'amarelado', tons: [0x9e9d24, 0xafb42b, 0x827717] },
  { nome: 'florido', tons: [0xec7fa5, 0xf2c230, 0xe58bb1] },
].map((familia) => Object.freeze({
  nome: familia.nome, tons: Object.freeze(familia.tons),
})));
// Fotografia protegida do placement, campo a campo e uma vez só:
// getter hostil em x/z derrubava copa/sombra/poça/reflexo inteiros
// (inclusive o prop são ao lado) e getter mutante validava uma
// coordenada e publicava outra (sombra a 1000 m do ponto conferido).
// Campo ilegível vale ausente; a fotografia manda na validação e
// no desenho, sem reler o item cru.
const lerCampoProp = (item, chave) => {
  try { return item?.[chave]; } catch { return undefined; }
};
const fotografarProp = (item) => (item != null && typeof item === 'object' ? {
  x: lerCampoProp(item, 'x'),
  y: lerCampoProp(item, 'y'),
  z: lerCampoProp(item, 'z'),
  scale: lerCampoProp(item, 'scale'),
  braco: lerCampoProp(item, 'braco'),
  travessia: lerCampoProp(item, 'travessia'),
  rotation: lerCampoProp(item, 'rotation'),
} : null);
const familiaCopaDeFoto = (foto) => {
  const cx = Math.round((foto?.x ?? 0) / 70), cz = Math.round((foto?.z ?? 0) / 70);
  const h = hashText(`copa-trecho:${cx},${cz}`);
  if (h > 0.93) return FAMILIAS_COPA[4];
  return FAMILIAS_COPA[Math.floor(h / 0.93 * 4) % 4];
};
export function familiaCopaArvore(item) {
  return familiaCopaDeFoto(fotografarProp(item));
}
export function corCopaArvore(item) {
  const foto = fotografarProp(item);
  const familia = familiaCopaDeFoto(foto);
  const h = hashText(`copa-arvore:${Math.round((foto?.x ?? 0) * 10)},${Math.round((foto?.z ?? 0) * 10)}`);
  return familia.tons[Math.floor(h * familia.tons.length) % familia.tons.length];
}
// Sombra de contato falsa dos props (rodada 11): nao ha shadowMap no
// jogo (lane 5 provou desligado), entao cada prop ganha um disco
// escuro achatado no chao confirmado do placement, deslocado p/ o
// lado oposto ao sol da cena (-520,-620 -> sombra p/ +x/+z), raio
// pela altura/tipo. 1 InstancedMesh p/ todos os props.
const SOMBRA_DIR = (() => { const m = Math.hypot(520, 620); return [520 / m, 620 / m]; })();
// Régua única dos placements que sombra/poça/reflexo consomem: lista
// não-array, item nulo ou coordenada/escala fora do domínio não vira
// matriz instanciada NaN nem derruba a vida visual — o prop sai, os
// sãos ficam. Produtores geram escala 0,85–1,3; teto generoso 10.
const ALTURA_PROP_MAX_M = 5000;
const ESCALA_PROP_MAX = 10;
const listaProps = (placements, chave) => {
  // Lista ilegível (getter hostil em placements.trees etc.) vale
  // lista ausente, sem derrubar as demais categorias.
  const lista = lerCampoProp(placements, chave);
  // Mesmo teto de contagem: lista esparsa gigante travava o
  // for-of de sombra/poça/reflexo fotografando buraco; produtor
  // real gera centenas de props por categoria em qualquer tier.
  // A checagem de tipo e a leitura de cada índice também são
  // protegidas (listaLegivel, régua única do tema): lista
  // revogada lançava no Array.isArray cru e índice hostil no
  // .map, derrubando sombra/poça/reflexo inteiros — inclusive a
  // categoria sã ao lado. Ilegível vale ausente, item são fica.
  const total = listaLegivel(lista) === true
    ? comprimentoLista(lista) : null;
  if (total === null) return [];
  const fotos = [];
  for (let i = 0; i < total; i++) {
    fotos.push(fotografarProp(lerCampoProp(lista, i)));
  }
  return fotos;
};
const propValido = (item) => item != null
  && Number.isFinite(item.x) && Math.abs(item.x) <= COORD_MAX_M
  && Number.isFinite(item.y) && Math.abs(item.y) <= ALTURA_PROP_MAX_M
  && Number.isFinite(item.z) && Math.abs(item.z) <= COORD_MAX_M;
const escalaProp = (item) => {
  const escala = item.scale ?? 1;
  return Number.isFinite(escala) && escala > 0 && escala <= ESCALA_PROP_MAX
    ? escala : null;
};
export function sombrasContatoProps(placements) {
  const lista = [];
  const add = (item, tipo, raio, altura) => lista.push({
    x: item.x + SOMBRA_DIR[0] * altura * 0.22, y: item.y + 0.03,
    z: item.z + SOMBRA_DIR[1] * altura * 0.22,
    raio, alongamento: 1.35, rotacao: Math.atan2(SOMBRA_DIR[1], SOMBRA_DIR[0]), tipo });
  for (const t of listaProps(placements, 'trees')) {
    const escala = propValido(t) ? escalaProp(t) : null;
    if (escala != null) add(t, 'arvore', 1.85 * escala, 3.55 * escala);
  }
  for (const l of listaProps(placements, 'lamps')) {
    if (propValido(l)) add(l, 'poste', 0.55, 4.6);
  }
  for (const f of listaProps(placements, 'planters')) {
    const escala = propValido(f) ? escalaProp(f) : null;
    if (escala != null) add(f, 'floreira', 1.0 * escala, 0.55);
  }
  for (const b of listaProps(placements, 'bollards')) {
    if (propValido(b)) add(b, 'balizador', 0.34, b.travessia === true ? 1.05 : 0.75);
  }
  return lista;
}
// Pocas da chuva (rodada 11): so sobre calcada confirmada — derivam
// de floreiras/balizadores ja validados no placement, subconjunto
// deterministico, teto 140. So visiveis no clima chuva (+1 draw
// call declarado so ai, alem do Points da chuva).
export function pocasChuvaProps(placements) {
  const base = [...listaProps(placements, 'planters'),
    ...listaProps(placements, 'bollards')];
  const lista = [];
  for (const item of base) {
    if (!propValido(item)) continue;
    const h = hashText(`poca:${Math.round(item.x * 10)},${Math.round(item.z * 10)}`);
    if (h > 0.38) continue;
    lista.push({ x: item.x + (h - 0.19) * 3, y: item.y + 0.035,
      z: item.z + (0.19 - h) * 2.4, raio: 0.7 + h * 1.9,
      alongamento: 1.5 + h, rotacao: h * Math.PI });
    if (lista.length >= 140) break;
  }
  return lista;
}

// Reflexo de luz no chao molhado (rodadas 13-14): faixa emissiva
// alongada sob a luz do poste com braco (pista confirmada na sonda)
// e sob o balizador de travessia (1 InstancedMesh aditivo p/ todos,
// +1 draw call declarado so onde visivel). Poste sem braco nao
// ganha faixa: sem pista confirmada, direcao seria inventada. E
// brilho falso declarado, nao reflexo planar. Opacidade por clima:
// chuva calibrada 0,30 -> 0,24 (aditivo sobre asfalto escurecido +
// pocas ja somava brilho; -20% declarado, playtest confirma);
// crepusculo opt-in fraco, metade da chuva (0,12) — so aparece se o
// dono escolher esse clima; dia sem faixa (0). Rodada 15: nevoa
// opt-in ainda mais fraca (0,06 = metade do crepusculo, quarto da
// chuva) — umidade no chao sem fingir chuva; +1 draw call declarado
// so na nevoa, intensidade final e do playtest do dono.
// Congelada como TIERS_CEU/ORCAMENTO_JANELAS: tabela SSOT
// exportada mutável dessincronizava o clima em silêncio —
// opacidade 1e308/NaN gravada por qualquer importador ia crua
// ao material aditivo em todo setClima seguinte, em qualquer tier.
export const REFLEXO_MOLHADO_OPACIDADE = Object.freeze({
  dia: 0, crepusculo: 0.12, nevoa: 0.06, chuva: 0.24,
});
export function reflexoMolhadoOpacidade(clima) {
  // climaValido (SSOT clima.js), nao acesso cru a tabela: chave
  // herdada do prototipo ('constructor'/'__proto__'/'toString')
  // devolvia funcao/objeto como "opacidade" em vez do 0 declarado.
  return climaValido(clima) ? REFLEXO_MOLHADO_OPACIDADE[clima] : 0;
}
export function reflexosMolhadosProps(placements) {
  const lista = [];
  for (const l of listaProps(placements, 'lamps')) {
    // braco/travessia só valem booleanos: 'false' coagido desenhava
    // faixa onde a pista não foi confirmada.
    if (!propValido(l) || l.braco !== true || !Number.isFinite(l.rotation)) continue;
    const dx = Math.cos(l.rotation), dz = -Math.sin(l.rotation);
    lista.push({ x: l.x + dx * 2.35, y: l.y + 0.045, z: l.z + dz * 2.35,
      raio: 0.22, alongamento: 6, rotacao: Math.atan2(dz, dx),
      tipo: 'poste', cor: 0xffc95c });
  }
  for (const b of listaProps(placements, 'bollards')) {
    if (!propValido(b) || b.travessia !== true) continue;
    const rotacao = b.rotation ?? 0;
    if (!Number.isFinite(rotacao)) continue;
    lista.push({ x: b.x, y: b.y + 0.045, z: b.z,
      raio: 0.16, alongamento: 4, rotacao,
      tipo: 'balizador-travessia', cor: 0xff8c1a });
  }
  return lista;
}


// Brilho molhado (rodada 12): chuva escurece e baixa a rugosidade
// das superficies de rua (pista/sarjeta/calcada/meio-fio/decal do
// dado autoral + asfalto da cidade por nome), entao o sol/luz da
// cena desenha o brilho especular de asfalto molhado. Sem material
// novo alem do clone de registro, nenhum draw call novo; voltar ao
// dia restaura roughness/cor originais exatos. Nevoa/crepusculo
// molham de leve (umidade declarada), nada finge clima real.
// Idem REFLEXO_MOLHADO_OPACIDADE, inclusive aninhada:
// roughness NaN/escurecer 1e308 gravados na entrada da chuva
// envenenavam todo material molhável (roughness NaN e cor
// estourada p/ sempre, sem o dia restaurar).
export const MOLHADO_CLIMA = Object.freeze({
  dia: Object.freeze({ roughness: 1, escurecer: 0 }),
  crepusculo: Object.freeze({ roughness: 0.94, escurecer: 0.02 }),
  nevoa: Object.freeze({ roughness: 0.82, escurecer: 0.05 }),
  chuva: Object.freeze({ roughness: 0.42, escurecer: 0.2 }),
});
export function molhadoPorClima(clima) {
  // Idem reflexoMolhadoOpacidade: 'constructor' herdado nao tem
  // roughness/escurecer e aplicarMolhadoMaterial gravava NaN nos
  // dois (material preto/quebrado p/ sempre, sem fallback).
  return climaValido(clima) ? MOLHADO_CLIMA[clima] : MOLHADO_CLIMA.dia;
}
const ROLE_MOLHAVEL = new Set(['pista', 'sarjeta', 'calcada', 'meio_fio', 'decal']);
function nomeMolhavel(nomeObjeto, nomesMateriais) {
  const nome = `${nomeObjeto || ''} ${nomesMateriais}`;
  if (/(terreno|ground|chao|chão|water|agua|água|mar-baia|fachada|reboco|vidro|telha)/i.test(nome)) return false;
  return /(asfalto|paralelep|pista|calcada|calçada)/i.test(nome);
}
export function superficieMolhavel(object) {
  const isMesh = lerVida(object, 'isMesh');
  if (!isMesh || isMesh === ILEGIVEL_VIDA) return false;
  if (ROLE_MOLHAVEL.has(lerVida(lerVida(object, 'userData'), 'role'))) return true;
  const materialBruto = lerVida(object, 'material');
  const mats = itensVida(materialBruto) ?? [materialBruto];
  const nomesLista = mats.map((m) => nomeVida(lerVida(m, 'name')));
  // Nome acima do teto: identidade quebrada, não molha (mesma
  // régua do tint; role autoral acima segue decidindo sozinho).
  if (nomesLista.includes(null)) return false;
  const nomesMateriais = nomesLista.join(' ');
  // Fundido do merge de cidade tem nome sintético ("merged runtime
  // ... <material>"): quem decide é o nome de cada fonte
  // (sourceNames), como no tint/janelas — calçada em material neutro
  // ("percurso pedonal") perdia o molhável que o mesh solto tinha.
  // Só molha se TODAS as fontes forem molháveis: grupo misto segue
  // seco em vez de molhar a fonte protegida junto.
  const fontes = fontesDoFundido(object);
  if (fontes === false) return false; // identidade quebrada: não molha
  if (Array.isArray(fontes) && fontes.length) {
    return fontes.every((fonte) => nomeMolhavel(fonte, nomesMateriais));
  }
  const nomeObjeto = nomeVida(lerVida(object, 'name'));
  if (nomeObjeto === null) return false;
  return nomeMolhavel(nomeObjeto, nomesMateriais);
}
export function aplicarMolhadoMaterial(material, clima, original = null) {
  if (!material || typeof material !== 'object') return original;
  // Original só vale no domínio do material: roughness NaN/string
  // era capturado cru, a chuva gravava NaN e voltar ao dia nunca
  // restaurava (comparação/clamp com NaN segue NaN); cor original
  // não-cor ('red' de userData/registro velho) ia ao copy() e a cor
  // do material virava NaN p/ sempre. Finito satura em [0,1] (o
  // domínio do roughness e da cor difusa do GLB/clone tintado),
  // ilegível cai no padrão declarado 0,9 e cor sem componentes
  // finitos vale ausente (não escurece, em vez de envenenar).
  // Componente finito absurdo (1e308/negativo) idem: era capturado
  // cru, a chuva gravava 8e307 e o dia "restaurava" o absurdo p/
  // sempre. Válido segue exato: dia restaura o original.
  const ler = (objeto, campo) => {
    try { return objeto?.[campo]; } catch { return undefined; }
  };
  const bruto = original ?? { roughness: ler(material, 'roughness'),
    color: ler(material, 'color') };
  const roughnessBruta = ler(bruto, 'roughness');
  const corBruta = ler(bruto, 'color');
  const componentes = [ler(corBruta, 'r'), ler(corBruta, 'g'), ler(corBruta, 'b')];
  const orig = {
    roughness: Number.isFinite(roughnessBruta)
      ? Math.min(1, Math.max(0, roughnessBruta)) : 0.9,
    color: componentes.every((v) => Number.isFinite(v))
      ? new THREE.Color(...componentes.map(
        (v) => Math.min(1, Math.max(0, v)))) : null,
  };
  const m = molhadoPorClima(clima);
  // Material congelado/setter que lança não derruba o setClima
  // inteiro (os demais registros seguem molhando): este fica como
  // está e o original normalizado volta declarado p/ o registro.
  try {
    material.roughness = Math.min(1, Math.max(0.16, orig.roughness * m.roughness));
  } catch { /* material ilegível p/ escrita */ }
  const corMaterial = ler(material, 'color');
  if (orig.color && typeof corMaterial?.copy === 'function'
      && typeof corMaterial?.lerp === 'function') {
    try {
      corMaterial.copy(orig.color).lerp(new THREE.Color(0x2c3840), m.escurecer);
    } catch { /* idem */ }
  }
  return orig;
}
// Sombra de contato dos predios (rodada 12): pegada candidata do
// building_collision (approved=false, declarada) deslocada p/ o lado
// oposto ao sol, deslocamento pela altura (teto 6 m), escala 1,03
// sobre o centro. Sem pegada no dado = sem sombra inventada; teto
// de 400 maiores pegadas, resto declarado no snapshot.
// Tetos generosos da pegada candidata (prédio do corredor tem
// dezenas de metros): só barram o absurdo que inventava sombra de
// quilômetros e roubava o teto das pegadas reais na ordenação.
const LADO_PREDIO_MAX_M = 2000;
const ALTURA_PREDIO_MAX_M = 1000;
export function sombrasPredioContato(doc, opcoes = {}) {
  // Teto só vale inteiro >= 0: Infinity furava o teto declarado,
  // negativo cortava do fim e NaN/string iam crus ao slice. Getter
  // hostil em teto/doc/building_collision e lista revogada também
  // derrubavam a vida visual inteira: leitura protegida campo a
  // campo (réguas do tema), ilegível vale o padrão/ausente dele e
  // o prédio são ao lado segue gerando sombra.
  const tetoPedido = campoOpcoesCeu(opcoes ?? {}, 'teto', 400);
  const teto = Number.isInteger(tetoPedido) && tetoPedido >= 0 ? tetoPedido : 400;
  // Fotografia única da lista, índice a índice: elemento/coordenada
  // hostil vale ausente e mutante é lido 1× (o conferido é o usado
  // na pegada, sem validar um bounds e deslocar outro).
  const fotoLista = (valor) => {
    // Mesmo teto de contagem da régua de listas do tema
    // (comprimentoLista): obstacles/vertices esparso com length
    // de 50 milhões fotografava buraco por ~19 s na criação da
    // vida visual, mesmo com o prédio são no índice 0 — era o elo
    // restante já fechado em itensVida/listaProps. Acima do teto
    // vale ilegível (null): obstacles vira ausente e vertices cai
    // no retângulo dos bounds, como o dado malformado. Teto é de
    // sanidade do dado, não de qualidade: cidade maior escala por
    // mais setores em qualquer tier (GTX 750 é piso, não teto).
    if (listaLegivel(valor) !== true) return null;
    const n = comprimentoLista(valor);
    if (n === null) return null;
    const foto = new Array(n);
    for (let i = 0; i < n; i++) foto[i] = lerCampoProp(valor, i);
    return foto;
  };
  // obstacles não-lista lançava no for-of e derrubava a vida visual
  // inteira por um dado candidato quebrado (mesma régua do
  // authoredStreets: só Array.isArray entra).
  const obstaculos = fotoLista(
    lerCampoProp(lerCampoProp(doc, 'building_collision'), 'obstacles')) ?? [];
  const lista = [];
  for (const o of obstaculos) {
    const boundsFoto = fotoLista(lerCampoProp(o, 'bounds'));
    const b = boundsFoto
      ? [fotoLista(boundsFoto[0]), fotoLista(boundsFoto[1])] : [null, null];
    if (!b[0] || !b[1]) continue;
    // Coordenada só vale número no domínio (COORD_MAX_M/altura do
    // prop, réguas do arquivo): string coagida inventava pegada
    // deslocada e baseY/altura absurdos iam crus ao snapshot/malha.
    const coordOk = (valor, tetoCoord) =>
      Number.isFinite(valor) && Math.abs(valor) <= tetoCoord;
    if (!coordOk(b[0][0], COORD_MAX_M) || !coordOk(b[1][0], COORD_MAX_M)
      || !coordOk(b[0][2], COORD_MAX_M) || !coordOk(b[1][2], COORD_MAX_M)
      || !coordOk(b[0][1], ALTURA_PROP_MAX_M)
      || !coordOk(b[1][1], ALTURA_PROP_MAX_M)) continue;
    const altura = b[1][1] - b[0][1];
    const largura = b[1][0] - b[0][0];
    const profundidade = b[1][2] - b[0][2];
    // Bounds é [min, max]: invertido ou lado absurdo é dado quebrado,
    // não pegada — sombra gigante ordenava na frente das reais.
    if (altura < 2.5 || altura > ALTURA_PREDIO_MAX_M
      || largura < 0 || largura > LADO_PREDIO_MAX_M
      || profundidade < 0 || profundidade > LADO_PREDIO_MAX_M) continue;
    let pontos = [];
    const v = fotoLista(lerCampoProp(o, 'vertices'));
    if (v && v.length >= 9) {
      // Vértice malformado/esparso ou fora dos bounds invalida a
      // pegada exata inteira e cai no retângulo dos bounds (fallback
      // já declarado p/ <3 pontos): pular o ponto ligava os vizinhos
      // com segmento inventado e vértice absurdo esticava a sombra
      // p/ fora do prédio que os bounds declaram.
      let verticesOk = v.length % 3 === 0;
      for (let i = 0; verticesOk && i + 2 < v.length; i += 3) {
        const x = v[i], y = v[i + 1], z = v[i + 2];
        if (!coordOk(x, COORD_MAX_M) || !coordOk(z, COORD_MAX_M)
          || !coordOk(y, ALTURA_PROP_MAX_M)
          || x < b[0][0] - 0.01 || x > b[1][0] + 0.01
          || z < b[0][2] - 0.01 || z > b[1][2] + 0.01) {
          verticesOk = false;
          break;
        }
        const ult = pontos[pontos.length - 1];
        if (!ult || Math.hypot(x - ult[0], z - ult[1]) > 0.01) pontos.push([x, z]);
      }
      if (!verticesOk) pontos = [];
      if (pontos.length > 1) {
        const [fx, fz] = pontos[0], [lx, lz] = pontos[pontos.length - 1];
        if (Math.hypot(fx - lx, fz - lz) <= 0.01) pontos.pop();
      }
    }
    if (pontos.length < 3) {
      pontos = [[b[0][0], b[0][2]], [b[1][0], b[0][2]],
        [b[1][0], b[1][2]], [b[0][0], b[1][2]]];
    }
    let area2 = 0;
    for (let i = 0, j = pontos.length - 1; i < pontos.length; j = i++) {
      area2 += (pontos[j][0] + pontos[i][0]) * (pontos[j][1] - pontos[i][1]);
    }
    const area = Math.abs(area2) / 2;
    if (!Number.isFinite(area) || area < 12) continue;
    const centro = [pontos.reduce((a, q) => a + q[0], 0) / pontos.length,
      pontos.reduce((a, q) => a + q[1], 0) / pontos.length];
    const deslocamento = Math.min(6, Math.max(0.8, altura * 0.28));
    lista.push({ altura, area, centro, baseY: b[0][1], deslocamento,
      pontos: pontos.map(([x, z]) => [
        centro[0] + (x - centro[0]) * 1.03 + SOMBRA_DIR[0] * deslocamento,
        centro[1] + (z - centro[1]) * 1.03 + SOMBRA_DIR[1] * deslocamento]) });
  }
  lista.sort((a, b2) => (b2.area - a.area)
    || (a.centro[0] - b2.centro[0]) || (a.centro[1] - b2.centro[1]));
  return { lista: lista.slice(0, teto), total: lista.length, teto };
}

export const CLIMAS_VIDA = CLIMAS; // reexport do SSOT (clima.js)
const PALETAS_CLIMA = {
  dia: { bg: 0x9fd3e8, fog: 0xc7e3ee, fogNear: 220, fogFar: 900, top: 0x3f8fd2, horizon: 0xd9f0f7, warm: 0xffd9a0,
    sun: 0xffe9a8, sunY: 330, sunScale: 1, sunOpacity: 0.95, cloud: 0xffffff, cloudOpacity: 0.82,
    sea: 0x147d9e, seaEmissive: 0x06394d, seaEmissiveI: 0.55, lampI: 1.5, bollardI: 0.55, sombraI: 0.34, sombraPredioI: 0.26 },
  crepusculo: { bg: 0x5b6fa6, fog: 0xd9a37e, fogNear: 220, fogFar: 900, top: 0x2e4370, horizon: 0xf2b27d, warm: 0xff9a4d,
    sun: 0xffb35c, sunY: 95, sunScale: 46 / 34, sunOpacity: 0.95, cloud: 0xf6c9a8, cloudOpacity: 0.7,
    sea: 0x1a5f7d, seaEmissive: 0x8a4a1d, seaEmissiveI: 0.35, lampI: 2.6, bollardI: 1.1, sombraI: 0.3, sombraPredioI: 0.24 },
  nevoa: { bg: 0xc9d6da, fog: 0xd4dee0, fogNear: 55, fogFar: 430, top: 0x8fb2c4, horizon: 0xe6eeee, warm: 0xf2e3c2,
    sun: 0xfff2d0, sunY: 240, sunScale: 1.2, sunOpacity: 0.35, cloud: 0xe8eeee, cloudOpacity: 0.9,
    sea: 0x4d7d8c, seaEmissive: 0x2c4a52, seaEmissiveI: 0.3, lampI: 2.2, bollardI: 0.9, sombraI: 0.16, sombraPredioI: 0.12 },
  chuva: { bg: 0x7e939e, fog: 0x9db2ba, fogNear: 90, fogFar: 620, top: 0x4d6a7d, horizon: 0xb9c8cc, warm: 0xc9bfa8,
    sun: 0xe8e2cc, sunY: 260, sunScale: 1, sunOpacity: 0.18, cloud: 0x9fb2b8, cloudOpacity: 0.95,
    sea: 0x2c5f73, seaEmissive: 0x173c47, seaEmissiveI: 0.35, lampI: 2.4, bollardI: 1.0, sombraI: 0.12, sombraPredioI: 0.09 },
};

export function createVisualLife(scene, opcoes = {}) {
  if (!opcoes || typeof opcoes !== 'object') opcoes = {};
  // Getter hostil em qualquer opção (clima/config/...) derrubava a
  // criação inteira na desestruturação, apagando os campos sãos ao
  // lado: leitura campo a campo pela régua única do tema.
  let config = campoOpcoesCeu(opcoes, 'config', null);
  let roadNetwork = campoOpcoesCeu(opcoes, 'roadNetwork', null);
  let cityObject = campoOpcoesCeu(opcoes, 'cityObject', null);
  let sampleGround = campoOpcoesCeu(opcoes, 'sampleGround', null);
  let authoredDoc = campoOpcoesCeu(opcoes, 'authoredDoc', null);
  let authoredFonte = campoOpcoesCeu(opcoes, 'authoredFonte', null);
  let lightScale = campoOpcoesCeu(opcoes, 'lightScale', 0);
  let clima = campoOpcoesCeu(opcoes, 'clima', null);
  // Clima e passe visual OPT-IN declarado (?clima=/?crepusculo=1 no
  // main, via clima.js): nao ha sistema de hora no dado, entao o
  // padrao segue o dia e nada aqui finge horario real de Salvador.
  // Invalido declara fallback no snapshot, nao cai em dia calado.
  const climaResolvido = resolverClima(clima);
  let climaAtual = climaResolvido.clima;
  let climaFallback = climaResolvido.fallback && clima != null ? climaResolvido.pedido : null;
  const paleta = () => PALETAS_CLIMA[climaAtual];
  const group = new THREE.Group();
  group.name = 'vida-visual';
  const random = seeded(731);
  const tintCache = new Map();
  let tintedMaterials = tintFacadeMaterials(cityObject, tintCache);

  // Fundo/fog anteriores guardados p/ dispose restaurar só se ainda
  // forem os nossos (céu pode ter assumido depois — não atropela).
  const fundoAnterior = scene.background ?? null;
  const fogAnterior = scene.fog ?? null;
  scene.background = new THREE.Color(paleta().bg);
  scene.fog = new THREE.Fog(paleta().fog, paleta().fogNear, paleta().fogFar);
  const fundoNosso = scene.background;
  const fogNosso = scene.fog;
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(980, 24, 12),
    new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { top: { value: new THREE.Color(paleta().top) },
        horizon: { value: new THREE.Color(paleta().horizon) },
        warm: { value: new THREE.Color(paleta().warm) } },
      vertexShader: 'varying vec3 vP; void main(){ vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
      // Includes de tonemapping/colorspace: sem eles o ShaderMaterial
      // escreve linear cru no framebuffer sRGB/ACES e o ceu fica mais
      // escuro que a cidade (mesmo defeito corrigido na agua, lane 6).
      fragmentShader: `varying vec3 vP; uniform vec3 top; uniform vec3 horizon; uniform vec3 warm;
        void main(){ float h=normalize(vP).y; vec3 c=mix(horizon,top,smoothstep(0.02,0.55,h));
        c=mix(warm,c,smoothstep(-0.08,0.16,h)); gl_FragColor=vec4(c,1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        }`,
    }));
  sky.name = 'ceu-gradiente';
  sky.frustumCulled = false;
  group.add(sky);

  const sun = new THREE.Mesh(new THREE.CircleGeometry(34, 28),
    new THREE.MeshBasicMaterial({ color: paleta().sun, fog: false, transparent: true, opacity: paleta().sunOpacity }));
  // Nome do contrato de ocultarCeuLegado (ceu-three): sem ele o
  // disco legado seguia visível ao lado do Sky Preetham (dois sóis)
  // — só o gradiente, nomeado, era escondido.
  sun.name = 'sol-disco';
  sun.position.set(-520, paleta().sunY, -620);
  sun.scale.setScalar(paleta().sunScale);
  sun.lookAt(0, 70, 0);
  group.add(sun);
  // Luz: o main ja tem hemi 2.5 + sol 2.8; somar hemi 0.55 + sol 1.15 aqui
  // lavava a cena (A/B rodada 2). Padrao sem luz duplicada; ?luzvida=1
  // religa na intensidade antiga, ?luzvida=0.5 metade (escala declarada).
  const escalaLuz = escalaLuzVida(lightScale); // teto [0,2] do SSOT (#6)
  if (escalaLuz > 0) {
    const sunLight = new THREE.DirectionalLight(0xffe3b3, 1.15 * escalaLuz);
    sunLight.position.set(-180, 260, -140);
    group.add(sunLight);
    group.add(new THREE.HemisphereLight(0xcfeaff, 0x8a7a5c, 0.55 * escalaLuz));
  }

  const clouds = [];
  for (let i = 0; i < 42; i++) clouds.push({ x: -650 + random() * 1300, y: 190 + random() * 130,
    z: -650 + random() * 1300, scale: 18 + random() * 34, rotation: random() * Math.PI });
  const cloudMesh = instanced(new THREE.SphereGeometry(1, 10, 7),
    new THREE.MeshStandardMaterial({ color: paleta().cloud, roughness: 1, transparent: true, opacity: paleta().cloudOpacity }),
    clouds, (item, position, euler, scale) => {
      position.set(item.x, item.y, item.z); euler.set(0, item.rotation, 0);
      scale.set(item.scale, item.scale * 0.24, item.scale * 0.55);
    });
  if (cloudMesh) { cloudMesh.name = 'nuvens-instanciadas'; group.add(cloudMesh); }

  const sea = new THREE.Mesh(new THREE.PlaneGeometry(620, 1050, 1, 1),
    new THREE.MeshStandardMaterial({ color: paleta().sea, roughness: 0.28, metalness: 0.05,
      emissive: paleta().seaEmissive, emissiveIntensity: paleta().seaEmissiveI, transparent: true, opacity: 0.96 }));
  sea.rotation.x = -Math.PI / 2;
  sea.position.set(-575, 0.3, -90);
  sea.name = 'mar-baia-visivel';
  group.add(sea);

  const autoral = authoredDoc ? authoredSidewalkPlacements(authoredDoc,
    { focoPontos: routePoints(config, null) }) : null;
  const usaAutoral = Boolean(autoral && autoral.stats.aceitos >= 20);
  const placements = usaAutoral ? autoral.placements
    : propPlacements(config, roadNetwork, sampleGround);
  const propsSource = usaAutoral
    ? (authoredFonte === 'rede' ? 'rede-autoral-calcadas' : 'corredor-autoral-calcadas')
    : 'rotas-corredor';
  const trunk = instanced(new THREE.CylinderGeometry(0.14, 0.22, 2.6, 7),
    new THREE.MeshStandardMaterial({ color: 0x6b4423, roughness: 0.95 }), placements.trees,
    (item, position, euler, scale) => { position.set(item.x, item.y + 1.3 * item.scale, item.z);
      euler.set(0, item.rotation, 0); scale.setScalar(item.scale); });
  const copasFamilias = {};
  for (const t of placements.trees) {
    const f = familiaCopaArvore(t).nome;
    copasFamilias[f] = (copasFamilias[f] ?? 0) + 1;
  }
  const canopy = instanced(new THREE.IcosahedronGeometry(1.55, 1),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, flatShading: true }), placements.trees,
    (item, position, euler, scale) => { position.set(item.x, item.y + 3.55 * item.scale, item.z);
      euler.set(0, item.rotation, 0); scale.set(item.scale, item.scale * 1.18, item.scale); });
  if (canopy) placements.trees.forEach((item, index) =>
    canopy.setColorAt(index, new THREE.Color(corCopaArvore(item))));
  if (canopy?.instanceColor) canopy.instanceColor.needsUpdate = true;
  const pole = instanced(new THREE.CylinderGeometry(0.07, 0.1, 4.6, 7),
    new THREE.MeshStandardMaterial({ color: 0x263238, roughness: 0.65 }), placements.lamps,
    (item, position, euler, scale) => { position.set(item.x, item.y + 2.3, item.z);
      euler.set(0, item.rotation, 0); scale.setScalar(1); });
  // Braco (1 InstancedMesh) so p/ poste com pista confirmada na sonda;
  // geometria ao longo de +X local, rotation mira a pista, luz na ponta.
  const lampsComBraco = placements.lamps.filter((item) => item.braco);
  const lampArm = instanced(new THREE.BoxGeometry(1.7, 0.09, 0.09).translate(0.85, 0, 0),
    new THREE.MeshStandardMaterial({ color: 0x263238, roughness: 0.65 }), lampsComBraco,
    (item, position, euler, scale) => { position.set(item.x, item.y + 4.58, item.z);
      euler.set(0, item.rotation, 0); scale.setScalar(1); });
  const lampHead = instanced(new THREE.SphereGeometry(0.24, 10, 8),
    new THREE.MeshStandardMaterial({ color: 0xfff3c4, emissive: 0xffc95c, emissiveIntensity: paleta().lampI }),
    placements.lamps,
    (item, position, euler, scale) => {
      const dx = item.braco ? Math.cos(item.rotation) * 1.65 : 0;
      const dz = item.braco ? -Math.sin(item.rotation) * 1.65 : 0;
      position.set(item.x + dx, item.y + (item.braco ? 4.62 : 4.72), item.z + dz);
      euler.set(0, 0, 0); scale.setScalar(1); });
  const planter = instanced(new THREE.BoxGeometry(1.5, 0.55, 0.65),
    new THREE.MeshStandardMaterial({ color: 0xb5542d, roughness: 0.85 }), placements.planters,
    (item, position, euler, scale) => { position.set(item.x, item.y + 0.3, item.z);
      euler.set(0, item.rotation, 0); scale.setScalar(item.scale); });
  const bollardsComuns = placements.bollards.filter((item) => !item.travessia);
  const bollardsTravessia = placements.bollards.filter((item) => item.travessia);
  const bollard = instanced(new THREE.CylinderGeometry(0.13, 0.13, 0.75, 9),
    new THREE.MeshStandardMaterial({ color: 0xf2c230, roughness: 0.55 }), bollardsComuns,
    (item, position, euler, scale) => { position.set(item.x, item.y + 0.38, item.z);
      euler.set(0, item.rotation, 0); scale.setScalar(1); });
  // Reforcado de travessia: mais alto/grosso e emissivo laranja p/
  // marcar a boca da travessia de longe (1 draw call a mais, so se
  // houver travessia real perto de balizador no dado).
  const bollardTravessia = instanced(new THREE.CylinderGeometry(0.16, 0.16, 1.05, 9),
    new THREE.MeshStandardMaterial({ color: 0xff8c1a, roughness: 0.45,
      emissive: 0xcc5500, emissiveIntensity: paleta().bollardI }), bollardsTravessia,
    (item, position, euler, scale) => { position.set(item.x, item.y + 0.53, item.z);
      euler.set(0, item.rotation, 0); scale.setScalar(1); });
  for (const [mesh, name] of [[trunk, 'arvores-troncos'], [canopy, 'arvores-copas'],
    [pole, 'postes'], [lampArm, 'postes-bracos'], [lampHead, 'postes-luzes'], [planter, 'floreiras'], [bollard, 'balizadores'], [bollardTravessia, 'balizadores-travessia']]) {
    if (mesh) { mesh.name = name; group.add(mesh); }
  }

  // Sombra de contato (1 InstancedMesh, +1 draw call declarado) e
  // pocas da chuva (1 InstancedMesh, so visivel na chuva). Fora do
  // reflexo planar (boasSemReflexo, contrato da lane 6).
  const sombrasLista = sombrasContatoProps(placements);
  const discoChao = (lista, material, nome) => {
    const mesh = instanced(new THREE.CircleGeometry(1, 20), material, lista,
      (item, position, euler, scale) => {
        position.set(item.x, item.y, item.z);
        euler.set(-Math.PI / 2, 0, item.rotacao);
        scale.set(item.raio * item.alongamento, item.raio, 1);
      });
    if (mesh) {
      mesh.name = nome;
      mesh.renderOrder = 1;
      mesh.userData.boasSemReflexo = true;
      group.add(mesh);
    }
    return mesh;
  };
  const sombrasContato = discoChao(sombrasLista,
    new THREE.MeshBasicMaterial({ color: 0x10202a, transparent: true,
      opacity: paleta().sombraI, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -1 }),
    'sombras-contato-props');
  const pocasLista = pocasChuvaProps(placements);
  const pocas = discoChao(pocasLista,
    new THREE.MeshBasicMaterial({ color: 0xa8c8d4, transparent: true,
      opacity: 0.5, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2 }),
    'pocas-chuva');
  if (pocas) pocas.visible = climaAtual === 'chuva';
  const reflexosLista = reflexosMolhadosProps(placements);
  const reflexosMolhados = discoChao(reflexosLista,
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true,
      opacity: reflexoMolhadoOpacidade(climaAtual), depthWrite: false, blending: THREE.AdditiveBlending,
      polygonOffset: true, polygonOffsetFactor: -3 }),
    'reflexos-molhados-props');
  if (reflexosMolhados) {
    reflexosLista.forEach((item, index) =>
      reflexosMolhados.setColorAt(index, new THREE.Color(item.cor)));
    if (reflexosMolhados.instanceColor) reflexosMolhados.instanceColor.needsUpdate = true;
    reflexosMolhados.renderOrder = 2;
    reflexosMolhados.visible = reflexoMolhadoOpacidade(climaAtual) > 0;
  }

  // Sombra de contato dos predios: 1 malha mesclada das pegadas
  // candidatas deslocadas do sol (+1 draw call declarado), y
  // amostrado no chao autoral (calcada/pista) com clamp na base do
  // predio; fora do reflexo planar.
  const sombrasPredioInfo = authoredDoc
    ? sombrasPredioContato(authoredDoc) : { lista: [], total: 0, teto: 400 };
  let sombrasPredio = null;
  if (sombrasPredioInfo.lista.length) {
    // Fronteira do doc candidato, mesma régua já aplicada em
    // authoredSidewalkPlacements/sombrasPredioContato: meshes
    // crua (getter hostil, lista revogada/acima do teto, malha
    // null ou layer/role hostil) lançava aqui e derrubava a
    // criação inteira da vida visual, inclusive com a malha de
    // chão sã ao lado. Fotografia única pelas réguas SSOT do
    // tema (lerCampo/ehLista/itensLista, com o teto de contagem
    // dela): ilegível vale ausente só naquela malha — sem chão
    // provado a sombra usa a baseY declarada, como já fazia sem
    // amostra — e a sã segue amostrando. Teto é de sanidade do
    // dado, não de qualidade: cidade maior escala por mais
    // setores em qualquer tier (GTX 750 é piso, não teto).
    const meshesBrutas = lerCampo(authoredDoc, 'meshes');
    const meshesFoto = ehLista(meshesBrutas)
      ? itensLista(meshesBrutas) : null;
    const amostraChaoAutoral = amostradorMalhas(
      (ehLista(meshesFoto) ? meshesFoto : [])
        .filter((m) => m && typeof m === 'object'
          && lerCampo(m, 'layer') === 'visual'
          && ['carriageway', 'intersection', 'gutter', 'sidewalk',
            'ramp', 'transition'].includes(lerCampo(m, 'role'))));
    const posicoes = [], indices = [];
    for (const sombra of sombrasPredioInfo.lista) {
      const contorno = sombra.pontos.map(([x, z]) => new THREE.Vector2(x, z));
      let faces = [];
      try { faces = THREE.ShapeUtils.triangulateShape(contorno, []); } catch { faces = []; }
      if (!faces.length) continue;
      const base = posicoes.length / 3;
      for (const [x, z] of sombra.pontos) {
        const yAmostrado = amostraChaoAutoral(x, z);
        const y = Number.isFinite(yAmostrado)
          ? Math.min(sombra.baseY + 2, Math.max(sombra.baseY - 1.5, yAmostrado))
          : sombra.baseY;
        posicoes.push(x, y + 0.04, z);
      }
      for (const face of faces) indices.push(base + face[0], base + face[1], base + face[2]);
    }
    if (indices.length) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(posicoes, 3));
      geo.setIndex(indices);
      sombrasPredio = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
        color: 0x10202a, transparent: true, opacity: paleta().sombraPredioI,
        depthWrite: false, side: THREE.DoubleSide,
        polygonOffset: true, polygonOffsetFactor: -1 }));
      sombrasPredio.name = 'sombras-contato-predios';
      sombrasPredio.renderOrder = 1;
      sombrasPredio.userData.boasSemReflexo = true;
      group.add(sombrasPredio);
    }
  }
  // Superficies molhaveis registradas (clone por material p/ nao
  // vazar o molhado p/ material compartilhado de fachada/terreno).
  // C4: chave é o uuid de ORIGEM (antes gravava clone.uuid e a guarda
  // consultava o original: cada mesh gerava clone+registro novos) e
  // owners rastreia o setor dono p/ poda no unload — ciclo
  // load/unload/load não acumula registro morto nem itera no setClima.
  const superficiesMolhaveis = new Map(); // uuidOriginal -> registro
  const molhavelPorClone = new Map(); // uuidClone -> uuidOriginal
  const registrarMolhaveis = (root, excluir = null) => {
    const visitar = (object) => {
      if (!object || object === excluir) return;
      if (!superficieMolhavel(object)) return;
      const eraArray = Array.isArray(object.material);
      const mats = eraArray ? object.material : [object.material];
      const mapeados = mats.map((material) => {
        if (!material) return material;
        const origem = molhavelPorClone.get(material.uuid);
        if (origem) {
          superficiesMolhaveis.get(origem)?.owners.add(root);
          return material;
        }
        // Replay depois da poda do unload: o clone molhado segue no
        // mesh mas saiu do registro — clonar de novo capturava o
        // valor já molhado como "original" (chuva 0,378 -> 0,16 no
        // replay e o dia restaurava p/ o molhado, nunca p/ o seco).
        // Origem+original vão guardados no clone (JSON-safe: o
        // clone de material serializa userData) e o replay só
        // re-registra o mesmo clone reaplicando o clima do original.
        const guardado = material.userData?.boasMolhavelOriginal;
        const origemGuardada = material.userData?.boasMolhavelOrigem;
        if (typeof origemGuardada === 'string' && origemGuardada &&
            Number.isFinite(guardado?.roughness)) {
          const existente = superficiesMolhaveis.get(origemGuardada);
          if (existente) { existente.owners.add(root); return existente.material; }
          const cor = guardado.color;
          const original = { roughness: guardado.roughness,
            color: cor && [cor.r, cor.g, cor.b].every(Number.isFinite)
              ? new THREE.Color(cor.r, cor.g, cor.b) : null };
          aplicarMolhadoMaterial(material, climaAtual, original);
          superficiesMolhaveis.set(origemGuardada,
            { material, role: object.userData?.role ?? null, object,
              owners: new Set([root]), original });
          molhavelPorClone.set(material.uuid, origemGuardada);
          return material;
        }
        const existente = superficiesMolhaveis.get(material.uuid);
        if (existente) { existente.owners.add(root); return existente.material; }
        const clone = material.clone ? material.clone() : material;
        const original = aplicarMolhadoMaterial(clone, climaAtual);
        if (clone.userData) {
          clone.userData.boasMolhavel = true;
          clone.userData.boasMolhavelOrigem = material.uuid;
          clone.userData.boasMolhavelOriginal = { roughness: original.roughness,
            color: original.color
              ? { r: original.color.r, g: original.color.g, b: original.color.b }
              : null };
        }
        const registro = { material: clone, role: object.userData?.role ?? null,
          object, owners: new Set([root]), original };
        superficiesMolhaveis.set(material.uuid, registro);
        molhavelPorClone.set(clone.uuid, material.uuid);
        return clone;
      });
      object.material = eraArray ? mapeados : mapeados[0];
    };
    const andar = (object) => {
      if (!object || object === excluir) return;
      visitar(object);
      for (const filho of object.children || []) andar(filho);
    };
    andar(root);
  };
  // Boot: cena sem a cidade — setor entra pelo replay de tintSector com
  // o setor como dono (podável no unload), não como registro permanente.
  registrarMolhaveis(scene, cityObject);
  // Poda (#7/C4): setor descarregado sai da cena; sem poda o registro
  // (e os clones) crescia sem teto e setClima iterava material morto.
  // Clone compartilhado entre setores só sai quando o último dono sai
  // (owners), nunca pelo primeiro objeto registrado.
  const pruneMolhaveis = (dono = null) => {
    const antes = new Set(superficiesMolhaveis.keys());
    const removidos = podarRegistrosPorDono(superficiesMolhaveis,
      { dono, permanente: scene });
    for (const chave of antes) {
      if (!superficiesMolhaveis.has(chave)) {
        for (const [cloneUuid, origem] of molhavelPorClone) {
          if (origem === chave) molhavelPorClone.delete(cloneUuid);
        }
      }
    }
    return removidos;
  };

  const birdPositions = new Float32Array(36 * 3);
  const birdGeometry = new THREE.BufferGeometry();
  birdGeometry.setAttribute('position', new THREE.BufferAttribute(birdPositions, 3));
  const birds = new THREE.Points(birdGeometry,
    new THREE.PointsMaterial({ color: 0x17323f, size: 1.7, sizeAttenuation: true }));
  birds.name = 'passaros';
  birds.frustumCulled = false;
  group.add(birds);

  // Chuva leve opt-in: 1 Points (900 gotas) sobre corredor/baia,
  // so visivel no clima chuva (+1 draw call declarado so ai).
  const CHUVA_PONTOS = 900;
  const chuvaPositions = new Float32Array(CHUVA_PONTOS * 3);
  for (let i = 0; i < CHUVA_PONTOS; i++) {
    chuvaPositions[i * 3] = -380 + random() * 560;
    chuvaPositions[i * 3 + 1] = random() * 70;
    chuvaPositions[i * 3 + 2] = -480 + random() * 660;
  }
  const chuvaGeometry = new THREE.BufferGeometry();
  chuvaGeometry.setAttribute('position', new THREE.BufferAttribute(chuvaPositions, 3));
  const chuva = new THREE.Points(chuvaGeometry,
    new THREE.PointsMaterial({ color: 0xcfe4ee, size: 0.55, transparent: true, opacity: 0.65 }));
  chuva.name = 'chuva-leve';
  chuva.frustumCulled = false;
  chuva.visible = climaAtual === 'chuva';
  group.add(chuva);
  scene.add(group);

  // Foco do clima (#8): chuva/passaros/ceu/sol/nuvens seguem o
  // jogador (update recebe a posicao); sem foco, origem declarada.
  // Declarado antes das janelas: o orcamento delas rateia pela
  // distancia deste foco (posicao do jogador) a cada setor.
  const focoClima = { x: 0, z: 0 };

  // Janelas de fachada (agente3): vidro+moldura instanciados, orcamento
  // total compartilhado entre os setores e rateado por distancia ao
  // jogador (janelasOrcamentoCore): setor perto recebe o teto cheio,
  // longe so a fracao minima; pendente entra do mais perto e, com o
  // orcamento cheio, toma o lugar do janelado mais longe (histerese).
  // Um unico dono por setor (C1): o grupo nasce filho do setor via
  // tintSector — o replay de setSectorHooks cobre os setores do boot —
  // e morre com ele no unload. Sem grupo permanente sobre a cidade:
  // duplicava as janelas dos setores iniciais e ficava flutuando apos
  // o unload, queimando o orcamento.
  let windowCount = 0, litWindows = 0, windowGroups = 0;
  const windowedRoots = new Map(); // uuid -> {root,count,lit,object,bounds,teto}
  const pendingWindowRoots = new Map(); // uuid -> {root,bounds}, sem orcamento
  // Bounds do rateio = caixas de prédio elegíveis a janela, não a
  // geometria inteira do setor: mesh absurdo solto (terreno gigante,
  // prédio rejeitado) esticava o setFromObject até o jogador e o
  // setor longe recebia o teto cheio de perto.
  const boundsDoSetor = (boxes) => boundsCaixasJanela(boxes);
  const distanciaDoSetor = (bounds) => distanciaBoundsXZ(focoClima, bounds);
  const liberarJanelas = (uuid, rec) => {
    windowCount -= rec.count; litWindows -= rec.lit;
    if (rec.count > 0) windowGroups--;
    // Destaca do setor: se o mesmo objeto voltar a cena, nao ressuscita
    // grupo velho nem duplica com o novo addWindows. Dispose sempre:
    // no unload o disposeScene do setor ja descartou (dispose duplo e
    // seguro), mas root destacado sem disposeScene vazava GPU.
    rec.object?.removeFromParent();
    rec.object?.traverse((o) => {
      o.geometry?.dispose?.();
      for (const m of (Array.isArray(o.material) ? o.material : [o.material])) m?.dispose?.();
    });
    windowedRoots.delete(uuid);
    return rec.count;
  };
  // Pendentes do mais perto para o mais longe enquanto houver saldo.
  const tentarPendentes = () => {
    const fila = ordenarPorDistancia([...pendingWindowRoots.values()]
      .map((rec) => ({ ...rec, distanciaM: distanciaDoSetor(rec.bounds) })));
    for (const { root, bounds } of fila) {
      if (ORCAMENTO_JANELAS.total - windowCount <= 0) break;
      if (!root.parent) { pendingWindowRoots.delete(root.uuid); continue; }
      pendingWindowRoots.delete(root.uuid);
      addWindows(root, bounds);
    }
  };
  // Setor descarregado sai da cena (disposeScene removeFromParent):
  // devolve o orcamento para os proximos setores nao ficarem sem janela.
  const pruneWindows = () => {
    let freed = 0;
    for (const [uuid, rec] of [...windowedRoots]) {
      if (rec.root.parent) continue;
      freed += liberarJanelas(uuid, rec);
    }
    for (const [uuid, rec] of [...pendingWindowRoots]) {
      if (!rec.root.parent) pendingWindowRoots.delete(uuid);
    }
    if (freed > 0) tentarPendentes();
    return freed;
  };
  // Rebalanceio no tick de poda (1 s): jogador andou, o rateio segue.
  // Pendente perto toma o orcamento do janelado mais longe; setor que
  // ficou perto e nasceu com teto de longe reconstrói com teto maior
  // se houver saldo (salto minimo p/ nao reconstruir a cada passo).
  const rebalancearJanelas = () => {
    pruneWindows();
    if (pendingWindowRoots.size && ORCAMENTO_JANELAS.total - windowCount <= 0) {
      const pendente = ordenarPorDistancia([...pendingWindowRoots.values()]
        .map((rec) => ({ ...rec, distanciaM: distanciaDoSetor(rec.bounds) })))[0];
      let longe = null;
      for (const [uuid, rec] of windowedRoots) {
        if (!(rec.count > 0)) continue;
        const distanciaM = distanciaDoSetor(rec.bounds);
        if (!longe || (distanciaM ?? -1) > (longe.distanciaM ?? -1)) {
          longe = { uuid, rec, distanciaM };
        }
      }
      if (pendente && longe &&
          deveTrocarOrcamento(pendente.distanciaM, longe.distanciaM)) {
        liberarJanelas(longe.uuid, longe.rec);
        pendingWindowRoots.set(longe.rec.root.uuid,
          { root: longe.rec.root, bounds: longe.rec.bounds });
        tentarPendentes();
      }
    }
    for (const [uuid, rec] of [...windowedRoots]) {
      // Registro despejado por um upgrade anterior deste mesmo tick
      // não reconstrói: ele virou pendente e volta pela fila.
      if (windowedRoots.get(uuid) !== rec) continue;
      const distanciaM = distanciaDoSetor(rec.bounds);
      const teto = tetoJanelasPorDistancia(distanciaM);
      if (teto < rec.teto + 150 || rec.count >= teto) continue;
      // Sem saldo, o upgrade não pode esperar um unload: a troca do
      // pendente libera um único setor longe (que pode ter só a
      // fração mínima, ou menos) e o setor do jogador nascia com
      // esse resto e ficava nele para sempre — 30/900 na sonda, com
      // 22 setores longe segurando 135 cada. Setor saturado no teto
      // atual (count >= teto: pode haver candidato além dele) despeja os
      // janelados mais longe, com a mesma histerese da troca, até
      // caber o teto novo; despejado vira pendente e o resto do
      // saldo volta para a fila no fim do tick.
      if (rec.count >= rec.teto) {
        while (ORCAMENTO_JANELAS.total - windowCount < teto - rec.count) {
          let longe = null;
          for (const [outroUuid, outro] of windowedRoots) {
            if (outroUuid === uuid || !(outro.count > 0)) continue;
            const distanciaOutro = distanciaDoSetor(outro.bounds);
            if (!longe || (distanciaOutro ?? -1) > (longe.distanciaM ?? -1)) {
              longe = { uuid: outroUuid, rec: outro, distanciaM: distanciaOutro };
            }
          }
          if (!longe || !deveTrocarOrcamento(distanciaM, longe.distanciaM)) break;
          liberarJanelas(longe.uuid, longe.rec);
          pendingWindowRoots.set(longe.rec.root.uuid,
            { root: longe.rec.root, bounds: longe.rec.bounds });
        }
      }
      if (ORCAMENTO_JANELAS.total - windowCount <= 0) continue;
      const bounds = rec.bounds;
      liberarJanelas(uuid, rec);
      addWindows(rec.root, bounds);
    }
    // Saldo que sobrou do despejo volta para os pendentes mais
    // perto (inclusive despejados) em vez de ficar ocioso até o
    // próximo unload.
    if (pendingWindowRoots.size && ORCAMENTO_JANELAS.total - windowCount > 0) {
      tentarPendentes();
    }
  };
  const addWindows = (root, boundsConhecido = undefined) => {
    if (!root || windowedRoots.has(root.uuid)) return;
    pruneWindows();
    // Reentrância: pruneWindows -> tentarPendentes pode ter janelado
    // ESTE root (replay de tintSector no setor pendente com unload
    // ainda não podado). Sem reconferir, o passe externo criava um
    // segundo grupo no mesmo setor: duplicata visível, orçamento
    // contado em dobro e grupo órfão após o unload (liberar só
    // remove o registro mais novo).
    if (windowedRoots.has(root.uuid)) return;
    // Coleta uma vez: bounds do rateio e placements saem das mesmas
    // caixas (sem segundo traverse/amostragem do setor).
    const boxes = boundsConhecido === undefined ? collectBuildingBoxes(root) : undefined;
    const bounds = boundsConhecido === undefined ? boundsDoSetor(boxes) : boundsConhecido;
    const remaining = ORCAMENTO_JANELAS.total - windowCount;
    if (remaining <= 0) { pendingWindowRoots.set(root.uuid, { root, bounds }); return; }
    const teto = Math.min(tetoJanelasPorDistancia(distanciaDoSetor(bounds)), remaining);
    const made = createFacadeWindows(root, { maxTotal: teto, boxes });
    pendingWindowRoots.delete(root.uuid);
    windowedRoots.set(root.uuid,
      { root, count: made.count, lit: made.lit, object: made.object, bounds, teto });
    if (!made.object) return;
    // Placements em coordenadas de mundo e grupo filho do setor (morre
    // no unload): compensa a matriz de mundo inteira do setor, não só
    // a origem — setor rotacionado/escalado deslocava a janela da
    // fachada. Setor de streaming é estático; se o root mover depois,
    // o grupo acompanha o setor a partir desta pose.
    root.updateWorldMatrix?.(true, false);
    made.object.matrixAutoUpdate = false;
    made.object.matrix.copy(root.matrixWorld).invert();
    root.add(made.object);
    windowCount += made.count; litWindows += made.lit; windowGroups++;
  };

  // Poda tint+molhável de setor descarregado (dono nomeado via
  // releaseSector no onUnloaded, ou dono sem pai na varredura do
  // update). Cena inicial é dona permanente do molhável; cidade é
  // dona do tint do boot enquanto estiver na cena.
  const podarMateriais = (dono = null) => {
    podarRegistrosPorDono(tintCache, { dono });
    pruneMolhaveis(dono);
  };
  // Snapshot é fotografia: copasFamilias/propsStats/motivos saíam
  // crus (objetos vivos da criação) e quem consumia o snapshot
  // (smoke/diagnóstico) mutando o recebido envenenava o snapshot
  // seguinte — contagem de copa/aceitos/motivo inventada sem
  // restauração. Cópia plana dos objetos e dos aninhados do stats
  // (bounds/fontes/motivos); escalar segue exato.
  const copiaPlana = (valor) => (valor && typeof valor === 'object'
    ? { ...valor } : valor ?? null);
  const copiaPropsStats = () => {
    if (!usaAutoral) return null;
    const s = autoral.stats;
    return { ...s, bounds: copiaPlana(s.bounds),
      fontesTravessia: copiaPlana(s.fontesTravessia),
      bocasZebraMotivos: copiaPlana(s.bocasZebraMotivos),
      bocasSemZebraMotivos: copiaPlana(s.bocasSemZebraMotivos) };
  };
  let elapsed = 0, pruneTimer = 0, disposed = false;
  const CHUVA_LARGURA = 560, CHUVA_PROFUNDIDADE = 660;
  const envolver = (valor, centro, tamanho) =>
    centro + ((((valor - centro + tamanho / 2) % tamanho) + tamanho) % tamanho) - tamanho / 2;
  return {
    object: group,
    tintSector(sectorScene) {
      if (disposed) return tintedMaterials;
      tintedMaterials += tintFacadeMaterials(sectorScene, tintCache);
      registrarMolhaveis(sectorScene);
      addWindows(sectorScene);
      return tintedMaterials;
    },
    // onUnloaded do streaming (main): devolve registros do setor já,
    // sem esperar a varredura de 1 s do update.
    releaseSector(sectorScene) {
      podarMateriais(sectorScene);
      pruneWindows();
    },
    update(dtBruto, foco = null) {
      if (disposed) return;
      // dt inválido/negativo/enorme não envenena elapsed/chuva/poda
      // com NaN p/ sempre (onda 12): não-finito = 0, piso 0, teto
      // 1 s (main já clampa o frame em 0,25; 1 s preserva o tick de
      // poda de quem chama update(1) em teste/simulação).
      const dt = Number.isFinite(dtBruto) ? Math.min(1, Math.max(0, dtBruto)) : 0;
      // Foco do jogador (#8): sem posicao valida mantem o ultimo
      // foco declarado (origem no boot), nunca NaN na caixa. Finito
      // nao basta: foco absurdo (1e308) punha domo/sol/passarinhos
      // em Float32 Infinity e o wrap da chuva transbordava p/
      // Infinity — mesmo teto de coordenada SSOT das redes/cidade.
      if (foco && Number.isFinite(foco.x) && Number.isFinite(foco.z)
        && Math.abs(foco.x) <= COORD_MAX_M && Math.abs(foco.z) <= COORD_MAX_M) {
        focoClima.x = foco.x; focoClima.z = foco.z;
      }
      elapsed += dt;
      pruneTimer += dt; if (pruneTimer >= 1) { pruneTimer = 0; rebalancearJanelas(); podarMateriais(); }
      if (cloudMesh) {
        cloudMesh.position.x = focoClima.x + Math.sin(elapsed * 0.008) * 18;
        cloudMesh.position.z = focoClima.z;
      }
      // Domo do céu centrado no foco como sol/nuvens: jogador além do
      // raio de 980 da origem saía da esfera (onda 12).
      sky.position.x = focoClima.x;
      sky.position.z = focoClima.z;
      sun.position.x = focoClima.x - 520;
      sun.position.z = focoClima.z - 620;
      sea.position.y = 0.3 + Math.sin(elapsed * 0.55) * 0.035;
      for (let i = 0; i < 36; i++) {
        const phase = elapsed * 0.16 + i * 0.55;
        birdPositions[i * 3] = focoClima.x - 190 + Math.cos(phase) * (70 + (i % 5) * 9);
        birdPositions[i * 3 + 1] = 96 + Math.sin(elapsed * 0.9 + i) * 4 + (i % 4) * 2;
        birdPositions[i * 3 + 2] = focoClima.z - 130 + Math.sin(phase) * 85;
      }
      birdGeometry.attributes.position.needsUpdate = true;
      if (chuva.visible) {
        // Caixa de chuva recentra no foco com wrap (custo O(900) ja
        // pago): teleportar p/ fora do corredor mantem chuva ao redor.
        for (let i = 0; i < CHUVA_PONTOS; i++) {
          chuvaPositions[i * 3 + 1] -= dt * 26;
          chuvaPositions[i * 3] += dt * 3;
          if (chuvaPositions[i * 3 + 1] < 0) chuvaPositions[i * 3 + 1] += 70;
          chuvaPositions[i * 3] = envolver(chuvaPositions[i * 3], focoClima.x, CHUVA_LARGURA);
          chuvaPositions[i * 3 + 2] = envolver(chuvaPositions[i * 3 + 2], focoClima.z, CHUVA_PROFUNDIDADE);
        }
        chuvaGeometry.attributes.position.needsUpdate = true;
      }
    },
    // Troca de clima ao vivo (menu inicial/pausa, mesma fonte de
    // settings): so paleta/fog/chuva, nenhum objeto novo alem da
    // chuva ja criada; valor invalido nao inventa, mantem o atual.
    setClima(novo) {
      if (disposed) return climaAtual;
      // Pedido pela régua SSOT: cru (BigInt/circular) quebrava a
      // serialização do snapshot; não-texto vira marcador declarado.
      if (!climaValido(novo)) { climaFallback = resolverClima(novo, climaAtual).pedido; return climaAtual; }
      climaFallback = null;
      if (novo === climaAtual) return climaAtual;
      climaAtual = novo;
      const p = paleta();
      // Só muta fundo/fog que ainda são os nossos (mesma régua do
      // dispose): outro dono (céu) pode ter substituído os objetos
      // depois da criação, e a paleta da vida visual reescrevia
      // cor/near/far dele em silêncio a cada troca de clima.
      if (scene.background === fundoNosso) scene.background.set(p.bg);
      if (scene.fog === fogNosso) { scene.fog.color.set(p.fog); scene.fog.near = p.fogNear; scene.fog.far = p.fogFar; }
      sky.material.uniforms.top.value.set(p.top);
      sky.material.uniforms.horizon.value.set(p.horizon);
      sky.material.uniforms.warm.value.set(p.warm);
      sun.material.color.set(p.sun); sun.material.opacity = p.sunOpacity;
      sun.position.y = p.sunY; sun.scale.setScalar(p.sunScale);
      // Disco do sol atravessava a nevoa (fog:false): na nevoa ele
      // entra no fog e some como o resto da cena distante (#8).
      const solNoFog = climaAtual === 'nevoa';
      if (sun.material.fog !== solNoFog) { sun.material.fog = solNoFog; sun.material.needsUpdate = true; }
      if (cloudMesh) { cloudMesh.material.color.set(p.cloud); cloudMesh.material.opacity = p.cloudOpacity; }
      sea.material.color.set(p.sea); sea.material.emissive.set(p.seaEmissive);
      sea.material.emissiveIntensity = p.seaEmissiveI;
      if (lampHead) lampHead.material.emissiveIntensity = p.lampI;
      if (bollardTravessia) bollardTravessia.material.emissiveIntensity = p.bollardI;
      chuva.visible = climaAtual === 'chuva';
      if (sombrasContato) sombrasContato.material.opacity = p.sombraI;
      if (pocas) pocas.visible = climaAtual === 'chuva';
      if (reflexosMolhados) {
        reflexosMolhados.material.opacity = reflexoMolhadoOpacidade(climaAtual);
        reflexosMolhados.visible = reflexosMolhados.material.opacity > 0;
      }
      if (sombrasPredio) sombrasPredio.material.opacity = p.sombraPredioI;
      for (const registro of superficiesMolhaveis.values())
        aplicarMolhadoMaterial(registro.material, climaAtual, registro.original);
      return climaAtual;
    },
    // Dispose (onda 12): antes não existia — recriar a vida visual
    // vazava grupo/geometrias/materiais/clones e deixava fundo/fog
    // órfãos na cena. Idempotente; update/setClima/tintSector viram
    // no-op declarado e snapshot enabled=false. Clones tint/molhável
    // ainda referenciados por meshes da cidade só perdem o programa
    // GPU (dispose de material recompila se voltar a renderizar).
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const [uuid, rec] of [...windowedRoots]) liberarJanelas(uuid, rec);
      pendingWindowRoots.clear();
      group.traverse((o) => {
        o.geometry?.dispose?.();
        for (const m of (Array.isArray(o.material) ? o.material : [o.material])) m?.dispose?.();
      });
      for (const rec of tintCache.values()) rec.clone?.dispose?.();
      tintCache.clear();
      for (const rec of superficiesMolhaveis.values()) rec.material?.dispose?.();
      superficiesMolhaveis.clear(); molhavelPorClone.clear();
      group.removeFromParent();
      if (scene.background === fundoNosso) scene.background = fundoAnterior;
      if (scene.fog === fogNosso) scene.fog = fogAnterior;
    },
    snapshot: () => ({ enabled: !disposed, disposed, clima: climaAtual, climaFallback, focoClima: { ...focoClima }, crepusculo: climaAtual === 'crepusculo', chuvaPontos: !disposed && chuva.visible ? CHUVA_PONTOS : 0,
      sombrasContato: sombrasLista.length, sombraOpacidade: paleta().sombraI,
      copasFamilias: { ...copasFamilias }, pocasChuva: pocasLista.length,
      sombrasPredio: sombrasPredioInfo.lista.length,
      sombrasPredioTotal: sombrasPredioInfo.total,
      sombraPredioOpacidade: paleta().sombraPredioI,
      sombrasPredioFonte: authoredDoc ? 'building_collision-candidate' : 'sem-doc-autoral',
      superficiesMolhaveis: superficiesMolhaveis.size,
      molhado: molhadoPorClima(climaAtual),
      asfaltoRoughness: (() => { const pista = [...superficiesMolhaveis.values()]
        .find((r) => r.role === 'pista');
        return pista ? Math.round(pista.material.roughness * 1000) / 1000 : null; })(),
      pocasVisiveis: pocas?.visible ? pocasLista.length : 0,
      reflexosMolhados: reflexosLista.length,
      reflexosMolhadosPostes: reflexosLista.filter((r) => r.tipo === 'poste').length,
      reflexosMolhadosBalizadores: reflexosLista.filter((r) => r.tipo === 'balizador-travessia').length,
      reflexosMolhadosVisiveis: reflexosMolhados?.visible ? reflexosLista.length : 0,
      reflexosMolhadosOpacidade: reflexosMolhados?.material.opacity ?? reflexoMolhadoOpacidade(climaAtual),
      tintedMaterials, propsSource,
      propsStats: copiaPropsStats(),
      lightScale: escalaLuz, luzDuplicada: escalaLuz > 0,
      trees: placements.trees.length, lamps: placements.lamps.length,
      lampsComBraco: lampsComBraco.length,
      planters: placements.planters.length, bollards: placements.bollards.length,
      bollardsTravessia: bollardsTravessia.length,
      bollardsBocaZebra: usaAutoral ? (autoral.stats.balizadoresBocaZebra ?? 0) : 0,
      bocasZebraConfirmadas: usaAutoral ? (autoral.stats.bocasZebraConfirmadas ?? 0) : 0,
      bocasZebraSemPar: usaAutoral ? (autoral.stats.bocasZebraSemPar ?? 0) : 0,
      bocasZebraMotivos: usaAutoral ? copiaPlana(autoral.stats.bocasZebraMotivos) : null,
      bollardsBocaSemZebra: usaAutoral ? (autoral.stats.balizadoresBocaSemZebra ?? 0) : 0,
      bocasSemZebra: usaAutoral ? (autoral.stats.bocasSemZebra ?? 0) : 0,
      bocasSemZebraCandidatas: usaAutoral ? (autoral.stats.bocasSemZebraCandidatas ?? 0) : 0,
      bocasSemZebraConfirmadas: usaAutoral ? (autoral.stats.bocasSemZebraConfirmadas ?? 0) : 0,
      bocasSemZebraSemPar: usaAutoral ? (autoral.stats.bocasSemZebraSemPar ?? 0) : 0,
      bocasSemZebraForaDoTeto: usaAutoral ? (autoral.stats.bocasSemZebraForaDoTeto ?? 0) : 0,
      bocasSemZebraMotivos: usaAutoral ? copiaPlana(autoral.stats.bocasSemZebraMotivos) : null,
      bocasSemZebraPertoCorredor: usaAutoral ? (autoral.stats.bocasSemZebraPertoCorredor ?? 0) : 0,
      bocasSemZebraDistFocoMax: usaAutoral ? (autoral.stats.bocasSemZebraDistFocoMax ?? null) : null,
      focoCorredorPontos: usaAutoral ? (autoral.stats.focoCorredorPontos ?? 0) : 0,
      travessiasDetectadas: usaAutoral ? (autoral.stats.travessiasDetectadas ?? 0) : 0,
      clouds: clouds.length, sea: true, sky: true, skyPipeline: 'tonemapping+colorspace',
      windows: windowCount, litWindows, windowsBudget: ORCAMENTO_JANELAS.total,
      windowsCapPerSector: ORCAMENTO_JANELAS.porSetor,
      windowsRemaining: ORCAMENTO_JANELAS.total - windowCount,
      windowsPendingSectors: pendingWindowRoots.size,
      windowsPendingNearestM: pendingWindowRoots.size
        ? ordenarPorDistancia([...pendingWindowRoots.values()]
          .map((rec) => ({ distanciaM: distanciaDoSetor(rec.bounds) })))[0].distanciaM
        : null,
      drawCallsEstimate: group.children.filter((child) => (child.isMesh || child.isPoints) && child.visible !== false).length
        + windowGroups * 2 }),
  };
}
