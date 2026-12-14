"""Nomeia nós core do pacote runtime separando chão de água/visual.

Contrato engine-neutro: nó maior que a célula de streaming NÃO vira
residente só pelo tamanho. Ele precisa de papel semântico declarado
(extras do GLB) ou nome reconhecido; sem papel, o empacotador falha
nomeando o nó, em vez de despejar geometria grande no core.

Papéis residentes:
- ``ground-core``: chão jogável (terreno/colisão, cais/contenção, guias).
- ``water-core``: superfície da baía e foam visual-only da costa.
Setores por célula são ``visual-cell`` (não residentes).
"""
import unicodedata

GROUND_CORE = "ground-core"
GROUND_CELL = "ground-cell"
WATER_CORE = "water-core"
VISUAL_CELL = "visual-cell"
CORE_ROLES = (GROUND_CORE, WATER_CORE)

# Orçamento por papel (bytes, triângulos, draw calls): chão residente
# pode ser maior que uma célula visual, água não.
ROLE_BUDGET = {
    GROUND_CORE: {"bytes": 12 * 1024 * 1024, "triangles": 400000, "draw_calls": 400},
    # Fatia de chão por célula (ground_slice.py): orçamento de célula,
    # streamável; residente só a água, que cabe.
    GROUND_CELL: {"bytes": 8 * 1024 * 1024, "triangles": 250000, "draw_calls": 300},
    WATER_CORE: {"bytes": 8 * 1024 * 1024, "triangles": 250000, "draw_calls": 300},
    VISUAL_CELL: {"bytes": 8 * 1024 * 1024, "triangles": 250000, "draw_calls": 300},
}

_GROUND_TOKENS = (
    "collision_source", "gameplay_terrain", "curb_boundary",
    "terreno", "cais", "contencao costeira", "guias continuas",
)
_WATER_TOKENS = (
    "water_surface", "water", "foam", "superficie e recorte costeiro",
    "halo costeiro", "linha costeira",
)


def _norm(text):
    text = unicodedata.normalize("NFKD", str(text or ""))
    return "".join(c for c in text if not unicodedata.combining(c)).lower()


def core_role(node):
    """Papel core de um nó GLB, ou None se não for chão nem água."""
    extras = node.get("extras") or {}
    declared = " ".join(_norm(extras.get(key)) for key in (
        "game_role", "boas_runtime_role", "ordax_semantic_roles",
        "boas_water_role", "boas_source", "ordax_semantic_layer",
    ))
    name = _norm(node.get("name"))
    # Foam/costa visual-only nunca é chão, mesmo encostando no cais.
    if extras.get("boas_visual_only") or any(t in declared or t in name for t in _WATER_TOKENS):
        # "water" solto em layer de gameplay não basta se for colisão.
        if "collision_source" not in declared and "gameplay_terrain" not in declared:
            return WATER_CORE
    if any(t in declared or t in name for t in _GROUND_TOKENS):
        return GROUND_CORE
    return None


def classify_big_node(index, node, size_x, size_z, cell_m):
    """Nomeia um nó maior que a célula; falha fechada sem papel."""
    role = core_role(node)
    if role is None:
        raise ValueError(
            "Nó grande sem papel core (não é chão nem água declarados): "
            f"#{index} {node.get('name')!r} {size_x:.1f}x{size_z:.1f} m "
            f"> célula {cell_m} m. Declare extras game_role/boas_runtime_role "
            "ou fatie o nó por célula antes de empacotar."
        )
    return role


def core_inventory(doc_nodes, groups, bounds):
    """Lista nomeada dos nós residentes para o manifesto (auditoria)."""
    inventory = []
    for role in CORE_ROLES:
        for index in groups.get(role, []):
            low, high = bounds[index]
            inventory.append({
                "index": index,
                "name": doc_nodes[index].get("name"),
                "role": role,
                "size_m": [round(high[0] - low[0], 1), round(high[1] - low[1], 1),
                           round(high[2] - low[2], 1)],
            })
    return inventory
