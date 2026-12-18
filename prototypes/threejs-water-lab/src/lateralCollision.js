// Camada de colisão lateral — Bay of All Saints (runtime, engine-neutra).
//
// Problema medido (B56, auditoria lateral): a contenção costeira é só
// visual, sem role; a face está a 0,016 m do eixo do grafo 1426173327.
// Se a parede entrar em `config.surfaces`, ela polui o índice de suporte
// de chão; se entrar como obstáculo convexHull, o hull fecha o entalhe
// B57 e trava a junção; se ficar só visual, o jogador atravessa a parede.
//
// Contrato: colisão lateral é camada própria, separada do chão:
//   config.lateralCollision = [{
//     id, role: 'lateral_collision', sourceObject, sourceRevision,
//     positions: [x,y,z,...], indices: [...],  // runtime: X, Y(up), Z
//     approved: false
//   }]
// Blender (X,Y,Z) -> runtime (X, Z, -Y), metros, sem reflexão no loader.
//
// Regras:
// - lateral NUNCA entra no supportIndex/supported() (parede não é chão);
// - lateral entra na física como trimesh estático (preserva abertura);
// - mesh inválida é rejeitada com relatório, nunca vira collider quebrado;
// - sem camada lateral declarada, o runtime declara ausência — não finge
//   parede a partir do visual.
import { COORD_MAX_M, LISTA_GEOMETRIA_MAX, ehLista, malhaPlanaDegenerada }
  from './geometriaQuadCore.mjs';

// Vocabulário congelado + Set privado: exportar o Set mutável
// deixava importador apagar 'lateral_collision' (parede virava chão
// de suporte) ou somar 'terrain' (chão virava parede) para todo
// consumidor, em silêncio — Object.freeze não trava add/delete de
// Set. A lista pública é só leitura; quem decide é o Set privado.
export const LATERAL_ROLES = Object.freeze([
  'lateral_collision', 'collision_lateral', 'wall_collision', 'parede',
]);
const ROLES_LATERAIS = new Set(LATERAL_ROLES);
export const PLAYER_RADIUS_M = 0.32;
export const NPC_RADIUS_M = 0.45;

export function isLateralRole(role) {
  // Role só vale texto: String(role) coagia objeto com toString
  // hostil (lançava no boot) e objeto que devolve 'lateral_collision'
  // virava parede sem role declarado no dado.
  return typeof role === 'string' &&
    ROLES_LATERAIS.has(role.trim().toLowerCase());
}

// Fotografia protegida da mesh, campo a campo e uma única vez (mesma
// régua dos núcleos irmãos de suporte/chão): getter hostil em
// config/mesh/positions derrubava a partição inteira — inclusive a
// mesh sã ao lado — em vez de rejeitar nomeado, e getter mutante
// validava chão em y=0 e entregava y=999 ao suporte/Rapier. A cópia
// fotografada é a validada e a entregue; campo ilegível vale ausente
// (rejeita nomeado na validação), são ao lado segue valendo. Só os
// campos do contrato viajam: chave desconhecida nem é lida.
const ILEGIVEL = Symbol('campo-ilegivel');
const ler = (obj, campo) => {
  try { return obj?.[campo]; } catch { return ILEGIVEL; }
};
// Texto da fotografia com teto: role/name/source gigantes ecoavam
// inteiros no relatório/entrega (role de 100 mil = JSON de 100 mil).
// 1024 é o teto de nome de objeto já usado nas janelas; acima dele
// vale ausente declarado, nunca truncado. Role real é vocabulário
// curto, nome/caminho reais têm dezenas de caracteres.
const texto = (v) => (typeof v === 'string' && v.length && v.length <= 1024
  ? v : null);
// Identidade sem teto ecoava inteira no relatório/entrega (id de
// 100 mil caracteres = JSON de 100 mil a cada serialização do
// diagnóstico): mesmo teto de 160 dos ecos irmãos (batida/setor/
// meio-fio). Acima dele vale sem-id declarado, nunca truncado
// fingindo a mesh de mesmo prefixo.
const identidade = (v) => (typeof v === 'string' && v.length
  ? (v.length <= 160 ? v : null)
  : (Number.isFinite(v) ? v : null));
function fotografarArray(v) {
  // ehLista SSOT, não Array.isArray cru: o próprio Array.isArray
  // lança em proxy revogado — surfaces/positions/meshes revogadas
  // derrubavam a partição/validação inteira com o erro cru, inclusive
  // a camada/mesh sã ao lado, em vez de rejeitar nomeado. Revogado
  // vale lista ilegível (null), mesma régua do adaptador Rapier.
  if (!ehLista(v)) return null;
  const n = ler(v, 'length');
  // Contagem sem teto era o elo restante da régua já fechada no
  // limiteQueda/ruas/costa: lista de meshes ou positions/indices
  // esparsa de 50 milhões travava a partição (boot do jogador/
  // mundo e setor do streaming) fotografando buraco, mesmo com a
  // mesh sã no índice 0. Mesmo teto SSOT das listas de geometria
  // (folga p/ cidade maior por mais setores, qualquer tier — GTX
  // 750 é piso, não teto): acima dele a lista vale malformada
  // inteira e rejeita nomeada rio abaixo, nunca truncando em
  // silêncio e aprovando geometria pela metade.
  if (!Number.isInteger(n) || n < 0 || n > LISTA_GEOMETRIA_MAX)
    return null;
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    const item = ler(v, i);
    out[i] = item === ILEGIVEL ? undefined : item;
  }
  return out;
}
function fotografarMesh(mesh) {
  if (!mesh || (typeof mesh !== 'object' && typeof mesh !== 'function'))
    return null;
  return {
    id: identidade(ler(mesh, 'id')),
    name: texto(ler(mesh, 'name')),
    role: texto(ler(mesh, 'role')),
    sourceRole: texto(ler(mesh, 'sourceRole')),
    sourceObject: identidade(ler(mesh, 'sourceObject')),
    sourceRevision: texto(ler(mesh, 'sourceRevision')),
    source: texto(ler(mesh, 'source')),
    edge: texto(ler(mesh, 'edge')),
    crossing: texto(ler(mesh, 'crossing')),
    approved: ler(mesh, 'approved') === true,
    positions: fotografarArray(ler(mesh, 'positions')),
    indices: fotografarArray(ler(mesh, 'indices')),
  };
}

function validateMesh(mesh) {
  const errors = [];
  const p = mesh?.positions, idx = mesh?.indices;
  // Conferência por índice: every() pula buraco de array esparso, e
  // vértice faltando fora dos índices aprovava com bounds NaN (o
  // triângulo são supria a área) rumo ao trimesh do Rapier.
  const todos = (lista, ok) => {
    for (let i = 0; i < lista.length; i++) if (!ok(lista[i])) return false;
    return true;
  };
  if (!Array.isArray(p) || p.length < 9 || p.length % 3 !== 0) {
    errors.push('positions ausente ou não múltiplo de 3');
  } else if (!todos(p, Number.isFinite)) {
    errors.push('positions com valor não finito');
  } else if (!todos(p, v => Math.abs(v) <= COORD_MAX_M)) {
    // Finito absurdo (1e308) passava: bounds astronômicos e Float32
    // Infinity no trimesh do Rapier — parede/chão quebrado declarado
    // válido. Teto é o SSOT de 50 km das redes/cidade/meio-fio.
    errors.push(`positions fora do teto de coordenada (${COORD_MAX_M} m)`);
  }
  if (!Array.isArray(idx) || idx.length < 3 || idx.length % 3 !== 0) {
    errors.push('indices ausente ou não múltiplo de 3');
  } else if (Array.isArray(p)) {
    const max = p.length / 3 - 1;
    if (!todos(idx, k => Number.isInteger(k) && k >= 0 && k <= max)) {
      errors.push('indices fora do intervalo de vértices');
    } else if (!errors.length) {
      // Mesh inteiramente degenerada (vértices iguais/colineares)
      // passava e virava collider de área zero: nem parede nem chão,
      // mas contada como camada presente. Régua única do
      // geometriaQuadCore (triângulo degenerado ao lado de triângulo
      // real segue válido: área total decide).
      if (malhaPlanaDegenerada(p, idx))
        errors.push('geometria degenerada (área zero)');
    }
  }
  return errors;
}

export function meshBounds(mesh) {
  // Mesma fotografia/régua da validação: string iterava caractere a
  // caractere coagido ('123456' virava bounds) e finito absurdo
  // publicava bounds de 1e308. Ilegível/absurdo vale null declarado.
  const p = fotografarArray(ler(mesh, 'positions'));
  if (!p || p.length < 3 || p.length % 3 !== 0) return null;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i++) {
    const v = p[i];
    if (!Number.isFinite(v) || Math.abs(v) > COORD_MAX_M) return null;
    const a = i % 3;
    lo[a] = Math.min(lo[a], v);
    hi[a] = Math.max(hi[a], v);
  }
  return { lo, hi };
}

// Separa chão de parede. Aceita a camada nova (config.lateralCollision)
// e, por compatibilidade, meshes com role lateral ainda dentro de
// config.surfaces — essas saem do chão e vão para a camada lateral.
export function partitionCollision(config) {
  const ground = [], lateral = [], reports = [];
  const take = (mesh, origin) => {
    const errors = validateMesh(mesh);
    const report = {
      id: mesh?.id ?? mesh?.sourceObject ?? mesh?.role ?? '(sem id)',
      role: mesh?.role ?? null, origin,
      triangles: Array.isArray(mesh?.indices) ? mesh.indices.length / 3 : 0,
      bounds: errors.length ? null : meshBounds(mesh),
      ok: errors.length === 0, errors,
    };
    reports.push(report);
    if (!report.ok) return;
    (isLateralRole(mesh.role) || origin === 'lateralCollision' ? lateral : ground).push(mesh);
  };
  // Lista malformada no config (objeto/string do dado) lançava
  // TypeError de iterável — ou iterava os caracteres da string como
  // meshes — em vez de rejeitar nomeado como mesh inválida. Quem
  // chama no boot (jogador/mundo) caía inteiro por dado quebrado.
  // Lista ilegível (getter hostil no config) idem: rejeita nomeada
  // sem apagar a outra camada sã; item ilegível vale mesh ausente.
  const lista = (chave) => {
    const valor = ler(config, chave);
    if (valor === undefined) return { itens: [], declarada: false };
    const itens = fotografarArray(valor);
    if (itens) return { itens, declarada: true };
    reports.push({
      id: chave, role: null, origin: chave, triangles: 0, bounds: null,
      ok: false, errors: [`${chave} deve ser lista de meshes`],
    });
    return { itens: [], declarada: true };
  };
  const surfaces = lista('surfaces');
  const lateralCollision = lista('lateralCollision');
  for (const mesh of surfaces.itens) take(fotografarMesh(mesh), 'surfaces');
  for (const meshCrua of lateralCollision.itens) {
    const mesh = fotografarMesh(meshCrua);
    // Na camada própria o role é obrigatório e explícito: sem role não
    // há como distinguir parede autoral de visual vazado para o runtime.
    if (!isLateralRole(mesh?.role)) {
      reports.push({
        id: mesh?.id ?? '(sem id)', role: mesh?.role ?? null,
        origin: 'lateralCollision', triangles: 0, bounds: null, ok: false,
        errors: ['role lateral ausente: esperado lateral_collision'],
      });
      continue;
    }
    take(mesh, 'lateralCollision');
  }
  return {
    ground, lateral, reports,
    stats: {
      groundMeshes: ground.length,
      lateralMeshes: lateral.length,
      lateralTriangles: lateral.reduce((s, m) => s + m.indices.length / 3, 0),
      rejected: reports.filter(r => !r.ok).length,
      // Ausência declarada: runtime sem camada lateral não tem parede.
      // Presente mas malformada conta declarada (e rejeitada acima),
      // não ausência — o aviso de "não declarada" seria mentira dupla.
      lateralDeclared: lateralCollision.declarada,
    },
  };
}

// Gate de folga do eixo pedonal até a parede (mesma semântica da
// auditoria B56): null = sem hit no alcance; folga precisa ser > raio.
export function lateralClearanceGate(minDistM) {
  if (minDistM === null || minDistM === undefined) {
    return { player: true, npc: true };
  }
  // Distância ilegível não é folga provada: '0.5' coagido aprovava,
  // Symbol lançava na comparação e Infinity fingia sem-hit (o
  // sem-hit declarado é null, acima). Fail-closed.
  if (!Number.isFinite(minDistM)) return { player: false, npc: false };
  return { player: minDistM > PLAYER_RADIUS_M, npc: minDistM > NPC_RADIUS_M };
}

// Valida o documento exportado da camada (boas/lateral-collision-v1)
// antes de ele virar config do runtime.
export function validateLateralDocument(doc) {
  const errors = [], warnings = [];
  if (ler(doc, 'schema') !== 'boas/lateral-collision-v1') {
    errors.push('schema esperado boas/lateral-collision-v1');
  }
  // Proveniência só em texto: getter hostil em source derrubava o
  // validador e file/revision/sha256 não-texto (número/objeto)
  // aprovava como proveniência declarada.
  const source = ler(doc, 'source');
  if (!texto(ler(source, 'file')) || !texto(ler(source, 'revision')) ||
      !texto(ler(source, 'sha256'))) {
    errors.push('source {file, revision, sha256} obrigatório (proveniência)');
  }
  // meshes string iterava caractere a caractere como mesh: lista
  // ilegível/não-array vale vazia nomeada, sem inventar mesh.
  const meshes = fotografarArray(ler(doc, 'meshes'));
  if (!meshes || meshes.length === 0) {
    errors.push('meshes vazio: camada lateral sem geometria não é camada');
  }
  for (const meshCrua of meshes || []) {
    const mesh = fotografarMesh(meshCrua);
    const rotulo = mesh?.id ?? '?';
    if (!isLateralRole(mesh?.role)) errors.push(`mesh ${rotulo} sem role lateral`);
    if (!mesh?.sourceObject) warnings.push(`mesh ${rotulo} sem sourceObject`);
    errors.push(...validateMesh(mesh).map(e => `mesh ${rotulo}: ${e}`));
  }
  const approved = ler(doc, 'approved');
  if (approved !== false && approved !== true) {
    warnings.push('approved não declarado; tratar como candidata (false)');
  }
  return { ok: errors.length === 0, errors, warnings };
}
