"""Decimação visual do chão (ground-cell) por cluster de vértices.

O ground-cell é 87% dos triângulos dos setores do spawn (medição
2026-12-15, agente performance/QA rodada 2): a malha do terreno tem
vértice a cada ~0,25–0,5 m em área plana, detalhe que o olho não vê de
câmera de jogo. Aqui vértices que caem na mesma célula cúbica de
``cell_m`` metros (espaço de mundo) viram um só, no centróide do
cluster; triângulo degenerado (dois cantos no mesmo cluster) e
triângulo duplicado saem.

Contrato honesto:
- Só geometria VISUAL do package. Colisão/suporte seguem em
  ``surfaces.json`` integral; nada aqui alimenta física/nav.
- Erro medido e declarado: ``max_error_m`` é o maior deslocamento de
  vértice (mundo) entre o vértice original e o centróide do cluster —
  não é distância de Hausdorff da superfície. O teto teórico é a
  diagonal da célula (0,87 m com célula de 0,5 m, vértice no canto e
  centróide no canto oposto); o medido na release atual é bem menor
  (máx. 0,47 m, média 0,06 m com 0,5 m).
- Cluster é global na primitiva (antes do fatiamento por célula de
  streaming): vértice de borda tem a mesma posição nas fatias vizinhas,
  sem trinca nova entre ground-cells.
- Atributos numéricos (NORMAL, TEXCOORD, COLOR) são a média do
  cluster; NORMAL é renormalizada. Quem chama falha fechado se houver
  atributo não-float (JOINTS etc.) — chão visual não tem rig.
"""
import math

# Domínio da célula de decimação (SSOT: CLI do package_world, fatiamento
# e decimador conferem a mesma régua). O uso real é 0,5 m; 10 m já é
# margem generosa de 20x. Fora do domínio é erro de operação/dado, não
# decimação: célula infinita/absurda colapsa o chão visual inteiro num
# vértice só (triângulos todos degenerados, pacote "válido" sem chão) e
# NaN desligava a decimação em silêncio no chamador (``nan > 0`` é falso).
CELL_MAX_M = 10.0
# Mesmo teto de sanidade de coordenada do restante do pipeline/runtime.
COORD_MAX_M = 50000.0


def coordenada_valida(valor):
    """Coordenada de malha no domínio: número (sem bool), finito, |c| no teto."""
    return (not isinstance(valor, bool)
            and isinstance(valor, (int, float))
            and math.isfinite(valor) and abs(valor) <= COORD_MAX_M)


def validar_cell_m(cell_m):
    """Célula de decimação válida (0 = desligado) ou ValueError nomeado."""
    if isinstance(cell_m, bool) or not isinstance(cell_m, (int, float)):
        raise ValueError(f"Célula de decimação não-numérica: {cell_m!r}")
    cell_m = float(cell_m)
    if not math.isfinite(cell_m) or cell_m < 0 or cell_m > CELL_MAX_M:
        raise ValueError(
            f"Célula de decimação fora do domínio [0, {CELL_MAX_M}] m: "
            f"{cell_m!r} (0 desliga; uso real 0,5 m)")
    return cell_m


def _world(point, matrix):
    x, y, z = point[:3]
    return (
        matrix[0][0] * x + matrix[0][1] * y + matrix[0][2] * z + matrix[0][3],
        matrix[1][0] * x + matrix[1][1] * y + matrix[1][2] * z + matrix[1][3],
        matrix[2][0] * x + matrix[2][1] * y + matrix[2][2] * z + matrix[2][3],
    )


def decimate_primitive(positions, attributes, order, cell_m, world_matrix):
    """Decima uma primitiva TRIANGLES por cluster de vértices.

    ``positions``: lista de tuplas locais; ``attributes``: dict
    nome -> lista de tuplas (sem POSITION); ``order``: índices planos.
    Devolve ``(positions, attributes, order, stats)`` novos. Com
    ``cell_m == 0`` devolve a entrada intacta e stats zeradas de erro;
    célula fora do domínio (ver ``validar_cell_m``), posição/atributo
    não-finito ou índice fora da primitiva falha fechado nomeando o
    defeito, em vez de colapsar/envenenar o chão visual em silêncio.
    """
    cell_m = validar_cell_m(cell_m)
    triangles_before = len(order) // 3
    if cell_m == 0:
        return positions, attributes, order, {
            "cell_m": 0.0, "vertices_before": len(positions),
            "vertices_after": len(positions),
            "triangles_before": triangles_before,
            "triangles_after": triangles_before,
            "max_error_m": 0.0, "mean_error_m": 0.0,
        }
    if len(order) % 3:
        raise ValueError(
            f"Índices de decimação não formam triângulos completos: "
            f"{len(order)} índices")
    for vertex in order:
        if type(vertex) is not int or not 0 <= vertex < len(positions):
            raise ValueError(
                f"Índice de decimação fora da primitiva: {vertex!r} "
                f"(vértices: {len(positions)})")
    for name, values in attributes.items():
        if len(values) != len(positions):
            raise ValueError(
                f"Atributo {name} com {len(values)} valores para "
                f"{len(positions)} vértices na decimação")
        width = len(values[0]) if values else 0
        for value in values:
            if len(value) != width or any(
                    isinstance(c, bool) or not isinstance(c, (int, float))
                    or not math.isfinite(c) for c in value):
                raise ValueError(
                    f"Atributo {name} com valor não-finito/irregular "
                    f"na decimação: {value!r}")
    for index, point in enumerate(positions):
        if len(point) < 3 or any(
                isinstance(c, bool) or not isinstance(c, (int, float))
                or not math.isfinite(c) for c in point[:3]):
            raise ValueError(
                f"Posição local não-finita na decimação: "
                f"vértice {index} em {point!r}")
    world = [_world(p, world_matrix) for p in positions]
    clusters = {}
    remap = [0] * len(positions)
    for index, point in enumerate(world):
        if any(not math.isfinite(c) or abs(c) > COORD_MAX_M for c in point):
            raise ValueError(
                f"Posição de chão fora do domínio na decimação: "
                f"vértice {index} em {point!r}")
        quocientes = tuple(c / cell_m for c in point)
        if any(not math.isfinite(q) for q in quocientes):
            raise ValueError(
                f"Célula de decimação pequena demais para a coordenada: "
                f"{cell_m!r} m no vértice {index} em {point!r}")
        key = tuple(math.floor(q) for q in quocientes)
        cluster = clusters.get(key)
        if cluster is None:
            cluster = clusters[key] = []
        remap[index] = key
        cluster.append(index)
    # Ordem determinística: clusters na ordem da primeira aparição.
    ordered_keys = []
    seen = set()
    for index in range(len(positions)):
        if remap[index] not in seen:
            seen.add(remap[index])
            ordered_keys.append(remap[index])
    cluster_index = {key: i for i, key in enumerate(ordered_keys)}

    new_positions = []
    new_attributes = {name: [] for name in attributes}
    max_error = 0.0
    error_sum = 0.0
    for key in ordered_keys:
        members = clusters[key]
        centroid_local = tuple(
            sum(positions[m][d] for m in members) / len(members)
            for d in range(3))
        new_positions.append(centroid_local)
        centroid_world = _world(centroid_local, world_matrix)
        for member in members:
            error = math.dist(world[member], centroid_world)
            error_sum += error
            if error > max_error:
                max_error = error
        for name, values in attributes.items():
            width = len(values[0]) if values else 0
            mean = tuple(sum(values[m][d] for m in members) / len(members)
                         for d in range(width))
            if name == "NORMAL":
                length = math.sqrt(sum(c * c for c in mean))
                if length > 0:
                    mean = tuple(c / length for c in mean)
            new_attributes[name].append(mean)

    new_order = []
    seen_triangles = set()
    for t in range(0, len(order), 3):
        tri = tuple(cluster_index[remap[order[t + k]]] for k in range(3))
        if len(set(tri)) < 3:
            continue  # degenerado: cantos colapsaram no mesmo cluster
        signature = frozenset(tri)
        if signature in seen_triangles:
            continue  # duplicado (mesmos 3 clusters, qualquer winding)
        seen_triangles.add(signature)
        new_order.extend(tri)

    return new_positions, new_attributes, new_order, {
        "cell_m": cell_m,
        "vertices_before": len(positions),
        "vertices_after": len(new_positions),
        "triangles_before": triangles_before,
        "triangles_after": len(new_order) // 3,
        "max_error_m": round(max_error, 4),
        "mean_error_m": round(error_sum / len(positions), 4) if positions else 0.0,
    }
