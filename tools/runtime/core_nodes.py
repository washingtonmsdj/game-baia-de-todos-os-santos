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
import re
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


def _has_token(text, tokens):
    # Token só casa fora de outra palavra: "cais" em "bancais" e
    # "water" em "waterfall" não declaram papel nenhum. Separadores
    # (_, -, :, +, |) seguem valendo: "foam_halo", "composite:...".
    return any(re.search(rf"(?<![a-z]){re.escape(token)}(?![a-z])", text)
               for token in tokens)


def core_role(node):
    """Papel core de um nó GLB, ou None se não for chão nem água."""
    extras = node.get("extras")
    if not isinstance(extras, dict):
        extras = {}
    declared = " ".join(_norm(extras.get(key)) for key in (
        "game_role", "boas_runtime_role", "ordax_semantic_roles",
        "boas_water_role", "boas_source", "ordax_semantic_layer",
    ))
    name = _norm(node.get("name"))
    # Papel exato declarado é o vocabulário deste módulo: quem segue a
    # mensagem de classify_big_node e declara "ground-core" tem de ser
    # reconhecido (antes só "water-core" passava, por substring).
    # Os dois papéis declarados ao mesmo tempo é conflito: sem papel,
    # o nó grande falha fechado nomeado em vez de escolher um lado.
    exact = [role for role in CORE_ROLES if _has_token(declared, (role,))]
    if len(exact) == 1:
        if exact[0] == GROUND_CORE and extras.get("boas_visual_only") is True:
            return None
        return exact[0]
    if len(exact) > 1:
        return None
    # Foam/costa visual-only nunca é chão, mesmo encostando no cais.
    # visual-only só vale booleano de verdade: "false" (string do
    # GLB/exportador) não pode transformar chão em água residente.
    if extras.get("boas_visual_only") is True or _has_token(declared, _WATER_TOKENS) \
            or _has_token(name, _WATER_TOKENS):
        # "water" solto em layer de gameplay não basta se for colisão.
        if not _has_token(declared, ("collision_source", "gameplay_terrain")):
            return WATER_CORE
    if _has_token(declared, _GROUND_TOKENS) or _has_token(name, _GROUND_TOKENS):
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
