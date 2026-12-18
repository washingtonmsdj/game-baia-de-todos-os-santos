// Índice espacial XZ com janela de Y das superfícies caminháveis — Bay of
// All Saints. Engine-neutro: sem Three/Rapier. Consulta baricêntrica XZ
// (borda inclusiva, degenerado ignorado) só nos triângulos da célula do
// ponto + os triângulos grandes, em vez de varrer todas as superfícies a
// cada chamada/frame. Sem y, supported() é consulta de planta XZ (recorte
// de cobertura autoral, sampleGround de veículo/vida): qualquer nível
// autoriza. Com y (altura dos pés de quem pergunta), só chão interpolado
// na janela [y-1,0, y+0,35] autoriza — patamar da Alta não suporta quem
// anda na Baixa e vice-versa.
//
// Triângulo entra em toda célula que seu AABB XZ toca. Triângulo cujo AABB
// cobriria células demais (terreno/coastline) vai para a lista `large`,
// sempre testada — teto de memória sem perder correção.
import { COORD_MAX_M, LISTA_GEOMETRIA_MAX, ehLista }
  from './geometriaQuadCore.mjs';

export function createSupportIndex(surfaces, opcoes = {}) {
  // Leitura protegida campo a campo, uma única vez (mesma régua dos
  // núcleos irmãos): getter hostil derrubava a criação do índice
  // inteiro — inclusive a mesh sã ao lado — e getter mutante
  // validava cellSize 4 e entregava 0 no uso (laço de células em
  // Infinity), ou validava o teto de células e entregava 1e308
  // (triângulo de 20 km iterando milhões de células). Ilegível vale
  // ausente/padrão declarado; a fotografia validada é a usada.
  const ler = (obj, campo) => {
    try { return obj?.[campo]; } catch { return undefined; }
  };
  // Opção inválida cai no padrão declarado: cellSize 0/NaN fazia o laço
  // de células iterar em Infinity (gx++ sem avançar) e maxCells NaN
  // desligava o teto que manda triângulo grande para `large`. Finito
  // absurdo idem: cellSize 1e-308 põe o índice da célula em Infinity
  // (diferença NaN furava o teto e o laço nunca avançava) e
  // maxCellsPerTriangle 1e308 desligava o `large`, iterando milhões
  // de células de um triângulo válido de 20 km. Faixas generosas na
  // régua das grades irmãs (costa: cell >= 1; teto de células 4096).
  const cellSizeBruto = ler(opcoes, 'cellSize');
  const cellSize = Number.isFinite(cellSizeBruto) &&
    cellSizeBruto >= 1 && cellSizeBruto <= 1024
    ? cellSizeBruto : 4;
  const maxCellsBruto = ler(opcoes, 'maxCellsPerTriangle');
  const maxCellsPerTriangle =
    Number.isFinite(maxCellsBruto) &&
    maxCellsBruto >= 1 && maxCellsBruto <= 4096
      ? maxCellsBruto : 256;
  const cells = new Map();
  const large = [];
  let triangles = 0;
  let entries = 0;

  // Só lista de verdade (array) é superfície: não-iterável lançava
  // TypeError cru e string iterava caractere a caractere. Mesh com
  // positions/indices ilegíveis ou fora do formato (array/view, a
  // régua do authoredStreets/groundSurface) vale ausente, sem
  // apagar a sã ao lado; elemento hostil idem, por índice. O
  // próprio Array.isArray lança em proxy revogado (surfaces/
  // positions/indices revogados derrubavam o índice inteiro,
  // inclusive a mesh sã ao lado) — mesma régua ehLista SSOT dos irmãos.
  const lista = (v) => ehLista(v) || ArrayBuffer.isView(v);
  // Teto de contagem SSOT (LISTA_GEOMETRIA_MAX, mesma régua das listas
  // irmãs): surfaces/indices esparsos com length de dezenas de
  // milhões travavam a criação fotografando buraco a buraco, mesmo
  // com a mesh sã no índice 0. Lista acima do teto vale ilegível
  // inteira (nunca truncar em silêncio fingindo cobertura): surfaces
  // gigante não suporta nada e mesh gigante sai sem apagar a sã ao
  // lado. Teto de sanidade do dado, não de qualidade — cidade maior
  // escala por mais setores em qualquer tier, GTX 750 é piso.
  const totalLido = ehLista(surfaces) ? ler(surfaces, 'length') : 0;
  const totalMeshes = Number.isInteger(totalLido) &&
    totalLido <= LISTA_GEOMETRIA_MAX ? totalLido : 0;
  for (let m = 0; m < totalMeshes; m++) {
    const mesh = ler(surfaces, m);
    const p = ler(mesh, 'positions');
    const idx = ler(mesh, 'indices');
    if (!lista(p) || !lista(idx)) continue;
    const totalPos = ler(p, 'length');
    const totalIdx = ler(idx, 'length');
    if (!Number.isInteger(totalPos) || totalPos < 0 ||
        totalPos > LISTA_GEOMETRIA_MAX ||
        !Number.isInteger(totalIdx) || totalIdx < 0 ||
        totalIdx > LISTA_GEOMETRIA_MAX) continue;
    for (let i = 0; i + 2 < totalIdx; i += 3) {
      // Índice só inteiro >= 0 de verdade: '0' coagido inventava
      // triângulo e Symbol/BigInt lançava na multiplicação.
      const ia = ler(idx, i), ib = ler(idx, i + 1), ic = ler(idx, i + 2);
      if (![ia, ib, ic].every((v) => Number.isInteger(v) && v >= 0)) continue;
      const a = ia * 3, b = ib * 3, c = ic * 3;
      const ax = ler(p, a), ay = ler(p, a + 1), az = ler(p, a + 2);
      const bx = ler(p, b), by = ler(p, b + 1), bz = ler(p, b + 2);
      const cx = ler(p, c), cy = ler(p, c + 1), cz = ler(p, c + 2);
      // Mesmo teto de sanidade do chão oficial (SSOT geometriaQuadCore):
      // coordenada finita absurda (ex.: triângulo pequeno em x=1e17)
      // punha o índice da célula em magnitude onde gx++ não avança —
      // laço de células infinito, frame congelado em vez de sem-suporte.
      if (![ax, ay, az, bx, by, bz, cx, cy, cz]
        .every((v) => Number.isFinite(v) && Math.abs(v) <= COORD_MAX_M)) continue;
      const denominator = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(denominator) < 1e-8) continue; // degenerado em XZ: nunca suporta
      const tri = {
        ax, ay, az, bx, by, bz, cx, cy, cz, denominator,
        minX: Math.min(ax, bx, cx), maxX: Math.max(ax, bx, cx),
        minZ: Math.min(az, bz, cz), maxZ: Math.max(az, bz, cz),
      };
      triangles++;
      const x0 = Math.floor(tri.minX / cellSize), x1 = Math.floor(tri.maxX / cellSize);
      const z0 = Math.floor(tri.minZ / cellSize), z1 = Math.floor(tri.maxZ / cellSize);
      if ((x1 - x0 + 1) * (z1 - z0 + 1) > maxCellsPerTriangle) { large.push(tri); continue; }
      for (let gx = x0; gx <= x1; gx++) {
        for (let gz = z0; gz <= z1; gz++) {
          const key = gx + ',' + gz;
          let bucket = cells.get(key);
          if (!bucket) cells.set(key, bucket = []);
          bucket.push(tri);
          entries++;
        }
      }
    }
  }

  const stats = { triangles, cells: cells.size, entries, large: large.length, cellSize, lastQueryCandidates: 0 };

  // y (altura dos pes de quem pergunta) e opcional: sem y, a consulta e de
  // planta XZ (recorte de cobertura autoral, authoredStreets) e qualquer
  // nivel autoriza. Com y, o chao interpolado no ponto precisa estar na
  // janela [y-1,0, y+0,35]: 0,35 = autostep 0,24 + folga (subir degrau),
  // 1,0 = descida/degrau abaixo sem autorizar o nivel de outro andar.
  function contains(tri, x, z, y) {
    if (x < tri.minX || x > tri.maxX || z < tri.minZ || z > tri.maxZ) return false;
    const u = ((tri.bz - tri.cz) * (x - tri.cx) + (tri.cx - tri.bx) * (z - tri.cz)) / tri.denominator;
    const v = ((tri.cz - tri.az) * (x - tri.cx) + (tri.ax - tri.cx) * (z - tri.cz)) / tri.denominator;
    if (u < 0 || v < 0 || u + v > 1) return false;
    if (!Number.isFinite(y)) return true;
    const chaoY = u * tri.ay + v * tri.by + (1 - u - v) * tri.cy;
    return chaoY >= y - 1.0 && chaoY <= y + 0.35;
  }

  // Superfícies dinâmicas por chave (streaming de ruas, onda 2 nº 9):
  // cada chave é um sub-índice próprio, adicionado/removido sem reconstruir
  // o índice base nem os outros setores. supported() consulta base+extras.
  const extras = new Map();
  stats.extras = 0;

  function supported(x, z, y = null) {
    // y presente mas ilegível (NaN/Infinity/string/objeto da física ou
    // do save) não é "sem y": caía na consulta de planta e o patamar
    // da Alta autorizava quem anda na Baixa. Só null/ausente é planta;
    // y ilegível é sem-suporte declarado (fail-closed).
    if (!Number.isFinite(x) || !Number.isFinite(z) ||
        (y !== null && !Number.isFinite(y))) {
      stats.lastQueryCandidates = 0; return false;
    }
    const bucket = cells.get(Math.floor(x / cellSize) + ',' + Math.floor(z / cellSize));
    stats.lastQueryCandidates = (bucket?.length || 0) + large.length;
    if (bucket) for (const tri of bucket) if (contains(tri, x, z, y)) return true;
    for (const tri of large) if (contains(tri, x, z, y)) return true;
    for (const extra of extras.values()) if (extra.supported(x, z, y)) return true;
    return false;
  }

  function adicionar(chave, surfaces) {
    if (extras.has(chave)) remover(chave);
    extras.set(chave, createSupportIndex(surfaces, { cellSize, maxCellsPerTriangle }));
    stats.extras = extras.size;
  }

  function remover(chave) {
    const existia = extras.delete(chave);
    stats.extras = extras.size;
    return existia;
  }

  return { supported, stats, adicionar, remover, chavesExtras: () => [...extras.keys()] };
}
