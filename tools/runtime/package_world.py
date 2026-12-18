"""Empacota a cena exportada em setores, sem modificar geometria ou arquivos Blender.

Publica runtime.json por último, só depois de o validador de assets
(validate_release_assets.require_valid_release) aprovar a release no
disco. Um pacote anterior continua utilizável se houver erro ou se a
release nova reprovar no validador: ela fica gravada na pasta dela,
mas nenhum runtime.json passa a apontar para ela.
Usa somente stdlib; não executa npm, build web ou Blender em background.
"""
import argparse
import copy
import hashlib
import json
import math
import os
import struct
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from tools.runtime.production import ROOT, CONTRACT, load_contract, require_source, resolve, sha256
from tools.runtime.glb_resources import prune_render_resources
from tools.runtime.vehicle_staging import validate_vehicle_staging
from tools.runtime.core_nodes import CORE_ROLES, GROUND_CELL, GROUND_CORE, ROLE_BUDGET, VISUAL_CELL, classify_big_node, core_inventory
from tools.runtime.ground_slice import ground_cell_sector, slice_ground_node
from tools.runtime.ground_decimate import coordenada_valida, validar_cell_m
from tools.runtime.merge_sector import merge_sector_primitives
from tools.runtime.validate_release_assets import require_valid_release
from tools.runtime.lfs_pointer import read_lfs_pointer
from tools.runtime.json_estrito import carregar_json_estrito


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode('utf-8')


# Módulos locais que moldam o conteúdo gravado na release (setores,
# manifesto, proveniência): o hash de cada um entra no id da release,
# para mudar a lógica sem mudar entrada gerar release nova, nunca
# sobrescrever a anterior com conteúdo diferente sob o mesmo id.
# glb_resources (poda de materiais/texturas do setor) e
# vehicle_staging (proveniência do ônibus no manifesto) faltavam:
# mudar qualquer um republicava conteúdo novo na pasta da release
# antiga (sonda 18/12). Fora da lista, de propósito, só gate/parse/
# caminho: validate_release_assets e lfs_pointer aprovam/reprovam sem
# gravar, json_estrito só lê, e production entrega o contrato já
# hasheado inteiro no id. Import local novo tem de ser classificado
# aqui ou na isenção do teste, senão a regressão reprova.
PACKAGER_CONTENT_MODULES = (
    'merge_sector.py', 'ground_slice.py', 'core_nodes.py',
    'ground_decimate.py', 'glb_resources.py', 'vehicle_staging.py')


def _doc_objeto(texto, rotulo):
    # Parser estrito SSOT: chave duplicada fazia a última vencer em
    # silêncio (approved/gates/skins trocados) e NaN atravessava o
    # empacotador; raiz não-objeto lançava AttributeError opaco.
    doc = carregar_json_estrito(texto)
    if not isinstance(doc, dict):
        raise ValueError(f'{rotulo}: raiz não-objeto')
    return doc


def atomic(path, payload):
    path.parent.mkdir(parents=True, exist_ok=True)
    # Temporário exclusivo no mesmo diretório (mesma régua do
    # water_polygon.py): o nome fixo <arquivo>.tmp pré-plantado como
    # symlink fazia write_bytes sobrescrever o alvo fora da release e
    # o replace publicar o próprio symlink como setor/manifesto —
    # hash conferia pelo alvo, mas a release não era arquivo regular
    # reproduzível (sonda 18/12). mkstemp cria com O_EXCL, nunca segue
    # link plantado; erro no meio não deixa temporário órfão.
    fd, temporary = tempfile.mkstemp(
        dir=path.parent, prefix=f'.{path.name}.', suffix='.tmp')
    try:
        with os.fdopen(fd, 'wb') as handle:
            # mkstemp nasce 0600; asset de release é servido/copiado
            # como o write_bytes anterior (0644 sob umask comum).
            if hasattr(os, 'fchmod'):
                os.fchmod(handle.fileno(), 0o644)
            handle.write(payload)
        os.replace(temporary, path)
    except BaseException:
        try:
            os.unlink(temporary)
        except OSError:
            pass
        raise


def read_glb(path):
    data = path.read_bytes()
    if len(data) < 20:
        raise ValueError(f'GLB inválido: {path}')
    magic, version, size = struct.unpack_from('<III', data)
    if magic != 0x46546C67 or version != 2 or size != len(data):
        raise ValueError(f'GLB inválido: {path}')
    length, kind = struct.unpack_from('<II', data, 12)
    if kind != 0x4E4F534A:
        raise ValueError('JSON GLB ausente')
    # Framing exato dos chunks: BIN declarado além do arquivo era
    # fatiado em silêncio (geometria truncada entrava no pacote) e
    # bytes depois do BIN eram ignorados sem nomear a perda.
    if length % 4 or 20 + length + 8 > len(data):
        raise ValueError(f'GLB inválido: chunk JSON truncado em {path}')
    doc = _doc_objeto(data[20:20 + length], 'GLB')
    offset = 20 + length
    binary_length, binary_kind = struct.unpack_from('<II', data, offset)
    if binary_kind != 0x004E4942:
        raise ValueError('BIN GLB ausente')
    if binary_length % 4 or offset + 8 + binary_length != len(data):
        raise ValueError(f'GLB inválido: chunk BIN truncado ou com '
                         f'bytes extras em {path}')
    if doc.get('skins') or doc.get('animations'):
        raise ValueError('Setorização estática não pode descartar rig/animação')
    if any('uri' in image for image in doc.get('images', [])):
        raise ValueError('Texturas externas precisam ser incorporadas antes do pacote')
    return doc, data[offset + 8:offset + 8 + binary_length]


SECTOR_BUDGET = ROLE_BUDGET[VISUAL_CELL]


def sector_stats(payload, role=VISUAL_CELL):
    """Orçamento medido do GLB do setor: manifesto reprova antes de promover."""
    length, kind = struct.unpack_from('<II', payload, 12)
    if kind != 0x4E4F534A:
        raise ValueError('JSON GLB ausente no setor')
    doc = _doc_objeto(payload[20:20 + length], 'GLB do setor')
    triangles = draw_calls = 0
    for mesh in doc.get('meshes', []):
        for primitive in mesh['primitives']:
            draw_calls += 1
            mode = primitive.get('mode', 4)
            if mode != 4:
                continue
            if 'indices' in primitive:
                count = doc['accessors'][primitive['indices']]['count']
            else:
                count = doc['accessors'][primitive['attributes']['POSITION']]['count']
            triangles += count // 3
    stats = {'triangles': triangles, 'draw_calls': draw_calls,
             'mesh_nodes': sum(1 for n in doc.get('nodes', []) if 'mesh' in n),
             'materials': len(doc.get('materials', [])),
             'textures': len(doc.get('textures', [])),
             'images': len(doc.get('images', []))}
    budget = ROLE_BUDGET[role]
    over = [k for k, limit in budget.items()
            if (len(payload) if k == 'bytes' else stats[k]) > limit]
    stats['budget'] = {'limits': budget, 'over': over, 'ok': not over}
    return stats


# --- Malha autoral do corredor (candidate, approved=false) -----------------
# O dado integral entra na release como asset versionado (mesma release dos
# setores, sha/bytes no manifesto) e o visual entra setorizado em GLB por
# celula de streaming, uma primitiva por grupo de material, com orcamento
# de visual-cell medido por setor. Nada aqui aprova a candidata: status
# candidate, approved=false e slice terrain_review sao conferidos na carga
# e de novo pelo validador de release (fail-closed nos dois).
AUTHORED_STREETS_SOURCE = (
    'world/areas/mvp-centro-lacerda/authored-streets/'
    'chile-ajuda-vassouras.json')
AUTHORED_STREETS_PUBLIC_COPY = (
    'prototypes/threejs-water-lab/public/data/authored-streets/'
    'chile-ajuda-vassouras.json')
AUTHORED_STREETS_SCHEMA = 'boas/authored-streets-v1'
# Espelha MATERIAL_GROUPS/GROUP_STYLE de
# prototypes/threejs-water-lab/src/authoredStreets.js (visual atual do
# ?ruas=1): grupo -> (cor sRGB, roughness, double_side). Se o estilo mudar
# la, mudar aqui tambem; o GLB setorizado tem de renderizar igual.
AUTHORED_MATERIAL_GROUPS = {
    'carriageway': 'pista', 'intersection': 'pista',
    'gutter': 'sarjeta',
    'curb_face': 'meio_fio', 'curb_top': 'meio_fio',
    'sidewalk': 'calcada', 'ramp': 'calcada',
    'transition': 'concordancia',
    'retaining': 'contencao',
}
AUTHORED_GROUP_STYLE = {
    'pista': (0x5B5752, 0.92, False),
    'sarjeta': (0x8A8378, 0.9, False),
    'meio_fio': (0xC9C2B2, 0.8, True),
    'calcada': (0xB9AB92, 0.85, False),
    'concordancia': (0x7D7461, 1.0, False),
    'contencao': (0x9A8F7C, 0.95, True),
    # Marcacao viaria (decalques do dado): cor por vertice, como no runtime.
    'marcacao': (0xFFFFFF, 0.7, True),
}
AUTHORED_DECAL_COLORS = {
    'zebra': (0.93, 0.93, 0.9), 'stop_line': (0.93, 0.93, 0.9),
    'lane_dash': (0.95, 0.86, 0.35),
}


def load_authored_streets():
    """Carrega e confere a malha autoral candidata; qualquer divergencia
    reprova o pacote inteiro em vez de publicar dado sem proveniencia."""
    path = resolve(AUTHORED_STREETS_SOURCE)
    payload = path.read_bytes()
    doc = _doc_objeto(payload, 'authored_streets')
    if doc.get('schema') != AUTHORED_STREETS_SCHEMA:
        raise ValueError('authored_streets: schema inesperado '
                         f"{doc.get('schema')!r}")
    if doc.get('approved') is not False or doc.get('status') != 'candidate':
        raise ValueError('authored_streets: candidata deve seguir '
                         'approved=false/status=candidate ate o gate')
    if doc.get('slice_status') != 'terrain_review':
        raise ValueError('authored_streets: slice_status deve seguir '
                         f"terrain_review, veio {doc.get('slice_status')!r}")
    gates = doc.get('gates')
    # Só true booleano aprova (régua do runtime JS): "false"/1 são
    # truthy e gates não-objeto lançaria AttributeError opaco.
    if not isinstance(gates, dict) or gates.get('passed') is not True:
        raise ValueError('authored_streets: gates do gerador reprovados')
    meshes = doc.get('meshes') or []
    if not meshes:
        raise ValueError('authored_streets: sem malhas')
    visual = collision = 0
    for mesh in meshes:
        positions, indices = mesh.get('positions') or [], mesh.get('indices') or []
        # Coordenada NaN/inf/absurda passava e só quebrava opaca no
        # fatiamento (floor de NaN/inf); bool virava 1 m, str TypeError.
        if (not isinstance(positions, list)
                or not isinstance(indices, list)
                or len(positions) % 3 or len(indices) % 3
                or any(not coordenada_valida(c) for c in positions)):
            raise ValueError(f"authored_streets: malha {mesh.get('role')} "
                             'com positions/indices invalidos')
        # Negativo embrulharia p/ o último vértice no fatiamento do setor;
        # bool/float não são índice de malha indexada.
        if any(type(i) is not int or i < 0 or i >= len(positions) // 3
               for i in indices):
            raise ValueError(f"authored_streets: malha {mesh.get('role')} "
                             'com indice fora dos vertices')
        if mesh.get('layer') == 'visual':
            if mesh.get('role') not in AUTHORED_MATERIAL_GROUPS:
                raise ValueError('authored_streets: papel visual sem grupo '
                                 f"de material: {mesh.get('role')!r}")
            visual += len(indices) // 3
        elif mesh.get('layer') == 'collision':
            collision += len(indices) // 3
        else:
            raise ValueError('authored_streets: layer desconhecida '
                             f"{mesh.get('layer')!r}")
    declared = doc.get('stats') or {}
    if declared.get('triangles_visual_total') != visual:
        raise ValueError('authored_streets: stats.triangles_visual_total '
                         f"{declared.get('triangles_visual_total')} != {visual}")
    if declared.get('triangles_collision_total') != collision:
        raise ValueError('authored_streets: stats.triangles_collision_total '
                         f"{declared.get('triangles_collision_total')} != {collision}")
    # Proveniencia: cada entrada declarada tem de bater com o arquivo em
    # disco; dado gerado de entrada que ja mudou nao entra na release.
    # (slice_source aponta para o .blend autoral, fora do pacote: so o
    # formato do sha e conferido, nao o arquivo vivo de outra lane.)
    provenance = doc.get('provenance') or {}
    inputs = provenance.get('inputs') or []
    if not inputs:
        raise ValueError('authored_streets: provenance.inputs ausente')
    for entry in inputs:
        actual = sha256(resolve(entry['path']))
        if actual != entry.get('sha256'):
            raise ValueError('authored_streets: entrada '
                             f"{entry.get('key')} divergiu do dado "
                             f"({actual} != {entry.get('sha256')}); "
                             'regenere a malha autoral antes de empacotar')
    # Enquanto o loader servir a copia em public/data, ela nao pode
    # divergir da fonte versionada; depois da migracao ela some e a
    # conferencia deixa de se aplicar.
    public_copy = resolve(AUTHORED_STREETS_PUBLIC_COPY)
    if public_copy.is_file() and public_copy.read_bytes() != payload:
        raise ValueError('authored_streets: copia em public/data diverge '
                         'da fonte em world/; sincronize antes de empacotar')
    decal_triangles = 2 * len((doc.get('decals') or {}).get('items') or [])
    stats = {'visual_triangles': visual, 'collision_triangles': collision,
             'decal_triangles': decal_triangles,
             'draw_groups': len({AUTHORED_MATERIAL_GROUPS[m['role']]
                                 for m in meshes if m['layer'] == 'visual'})
                            + (1 if decal_triangles else 0)}
    return doc, payload, hashlib.sha256(payload).hexdigest(), stats


def _srgb_to_linear(value):
    channel = value / 255.0
    return (channel / 12.92 if channel <= 0.04045
            else ((channel + 0.055) / 1.055) ** 2.4)


def _smooth_normals(positions, indices):
    """Normais suaves por vertice (ponderadas por area), como o
    computeVertexNormals do objeto visual atual."""
    normals = [0.0] * len(positions)
    for start in range(0, len(indices), 3):
        a, b, c = (indices[start + k] * 3 for k in range(3))
        ux, uy, uz = (positions[b] - positions[a], positions[b + 1] - positions[a + 1],
                      positions[b + 2] - positions[a + 2])
        vx, vy, vz = (positions[c] - positions[a], positions[c + 1] - positions[a + 1],
                      positions[c + 2] - positions[a + 2])
        nx, ny, nz = uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx
        for vertex in (a, b, c):
            normals[vertex] += nx
            normals[vertex + 1] += ny
            normals[vertex + 2] += nz
    for start in range(0, len(normals), 3):
        length = math.sqrt(sum(normals[start + k] ** 2 for k in range(3)))
        if length == 0:
            normals[start:start + 3] = [0.0, 1.0, 0.0]
        else:
            for k in range(3):
                normals[start + k] /= length
    return normals


def authored_sector_glbs(doc, cell):
    """Visual autoral fatiado por celula (triangulo inteiro no centroide,
    mesma convencao de city-cell): um GLB por celula, uma primitiva por
    grupo de material presente. Geometria/normais identicas as do objeto
    montado em runtime; so muda o agrupamento (setor x grupo)."""
    groups = {}
    for mesh in doc['meshes']:
        if mesh['layer'] != 'visual':
            continue
        group = groups.setdefault(AUTHORED_MATERIAL_GROUPS[mesh['role']],
                                  {'positions': [], 'indices': [], 'colors': None})
        base = len(group['positions']) // 3
        group['positions'].extend(mesh['positions'])
        group['indices'].extend(index + base for index in mesh['indices'])
    decals = doc.get('decals') or {}
    if decals.get('items'):
        group = groups.setdefault('marcacao',
                                  {'positions': [], 'indices': [], 'colors': []})
        offset = decals.get('offset_m') or 0.01
        for item in decals['items']:
            base = len(group['positions']) // 3
            color = AUTHORED_DECAL_COLORS.get(item.get('kind'), (1.0, 1.0, 1.0))
            for x, y, z in item['quad']:
                group['positions'].extend((x, y + offset, z))
                group['colors'].extend(color)
            group['indices'].extend((base, base + 1, base + 2,
                                     base, base + 2, base + 3))
    for group in groups.values():
        group['normals'] = _smooth_normals(group['positions'], group['indices'])

    cells = {}
    for name in sorted(groups):
        group = groups[name]
        positions, indices = group['positions'], group['indices']
        for start in range(0, len(indices), 3):
            triangle = indices[start:start + 3]
            centroid_x = sum(positions[i * 3] for i in triangle) / 3
            centroid_z = sum(positions[i * 3 + 2] for i in triangle) / 3
            key = (math.floor(centroid_x / cell), math.floor(centroid_z / cell))
            cells.setdefault(key, {}).setdefault(name, []).append(triangle)

    sectors = []
    for (cell_x, cell_z) in sorted(cells):
        binary = bytearray()
        views, accessors, materials, meshes, nodes = [], [], [], [], []

        def add_accessor(values, component, kind, fmt):
            while len(binary) % 4:
                binary.append(0)
            offset = len(binary)
            binary.extend(struct.pack(f'<{len(values)}{fmt}', *values))
            views.append({'buffer': 0, 'byteOffset': offset,
                          'byteLength': len(binary) - offset})
            accessor = {'bufferView': len(views) - 1,
                        'componentType': component, 'count': len(values) // (3 if kind == 'VEC3' else 1),
                        'type': kind}
            if kind == 'VEC3':
                accessor['min'] = [min(values[k::3]) for k in range(3)]
                accessor['max'] = [max(values[k::3]) for k in range(3)]
            accessors.append(accessor)
            return len(accessors) - 1

        bounds = None
        group_stats = []
        for name in sorted(cells[(cell_x, cell_z)]):
            group = groups[name]
            triangles = cells[(cell_x, cell_z)][name]
            remap, order = {}, []
            for triangle in triangles:
                for vertex in triangle:
                    if vertex not in remap:
                        remap[vertex] = len(order)
                        order.append(vertex)
            positions, normals, colors = [], [], []
            for vertex in order:
                positions.extend(group['positions'][vertex * 3:vertex * 3 + 3])
                normals.extend(group['normals'][vertex * 3:vertex * 3 + 3])
                if group['colors'] is not None:
                    colors.extend(group['colors'][vertex * 3:vertex * 3 + 3])
            indices = [remap[vertex] for triangle in triangles for vertex in triangle]
            attributes = {'POSITION': add_accessor(positions, 5126, 'VEC3', 'f'),
                          'NORMAL': add_accessor(normals, 5126, 'VEC3', 'f')}
            if colors:
                attributes['COLOR_0'] = add_accessor(colors, 5126, 'VEC3', 'f')
            color, roughness, double_side = AUTHORED_GROUP_STYLE[name]
            material = {'name': name, 'doubleSided': double_side,
                        'pbrMetallicRoughness': {
                            'baseColorFactor': [
                                _srgb_to_linear((color >> 16) & 255),
                                _srgb_to_linear((color >> 8) & 255),
                                _srgb_to_linear(color & 255), 1.0],
                            'metallicFactor': 0.0, 'roughnessFactor': roughness},
                        'extras': {'approved': False, 'layer': 'visual'}}
            if name == 'marcacao':
                # polygonOffset do runtime nao existe em glTF padrao; o
                # loader reaplica ao material deste grupo (ver extras).
                material['extras']['polygonOffset'] = {
                    'factor': -2, 'units': -2}
            materials.append(material)
            meshes.append({'name': f'AUTHORED_STREETS | {name}',
                           'primitives': [{'attributes': attributes,
                                           'indices': add_accessor(indices, 5125, 'SCALAR', 'I'),
                                           'material': len(materials) - 1}],
                           'extras': {'role': name, 'approved': False,
                                      'layer': 'visual'}})
            nodes.append({'name': f'AUTHORED_STREETS | {name}',
                          'mesh': len(meshes) - 1,
                          'extras': {'role': name, 'approved': False,
                                     'layer': 'visual'}})
            group_stats.append({'group': name, 'triangles': len(triangles)})
            low = [min(positions[k::3]) for k in range(3)]
            high = [max(positions[k::3]) for k in range(3)]
            bounds = [low, high] if bounds is None else [
                [min(bounds[0][k], low[k]) for k in range(3)],
                [max(bounds[1][k], high[k]) for k in range(3)]]
        gltf = {'asset': {'version': '2.0',
                          'generator': 'tools/runtime/package_world.py '
                                       '(authored-streets candidate)'},
                'scene': 0, 'scenes': [{'nodes': list(range(len(nodes)))}],
                'nodes': nodes, 'meshes': meshes, 'materials': materials,
                'accessors': accessors, 'bufferViews': views,
                'buffers': [{'byteLength': len(binary)}],
                'extras': {'authored_streets_id': doc['id'],
                           'status': doc['status'], 'approved': False,
                           'slice_status': doc['slice_status'],
                           'cell': [cell_x, cell_z]}}
        document = encode(gltf)
        document += b' ' * (-len(document) % 4)
        payload = struct.pack('<III', 0x46546C67, 2,
                              12 + 8 + len(document) + 8 + len(binary))
        payload += struct.pack('<II', len(document), 0x4E4F534A) + document
        payload += struct.pack('<II', len(binary), 0x004E4942) + bytes(binary)
        sectors.append({'id': f'authored-cell-{cell_x}-{cell_z}',
                        'cell': [cell_x, cell_z], 'bounds': bounds,
                        'groups': group_stats, 'payload': payload})
    return sectors


def multiply(a, b):
    return [[sum(a[r][k] * b[k][c] for k in range(4)) for c in range(4)] for r in range(4)]


IDENTITY = [[float(r == c) for c in range(4)] for r in range(4)]


def node_matrix(node):
    if 'matrix' in node:
        return [[node['matrix'][c * 4 + r] for c in range(4)] for r in range(4)]
    x, y, z, w = node.get('rotation', [0, 0, 0, 1])
    scale = node.get('scale', [1, 1, 1])
    rotation = [[1-2*y*y-2*z*z, 2*x*y-2*z*w, 2*x*z+2*y*w],
                [2*x*y+2*z*w, 1-2*x*x-2*z*z, 2*y*z-2*x*w],
                [2*x*z-2*y*w, 2*y*z+2*x*w, 1-2*x*x-2*y*y]]
    translation = node.get('translation', [0, 0, 0])
    return [[rotation[r][c] * scale[c] for c in range(3)] + [translation[r]] for r in range(3)] + [[0, 0, 0, 1]]


def scene_bounds(doc):
    result, parents, matrices = {}, {}, {}
    def visit(index, parent):
        node = doc['nodes'][index]
        if node.get('extensions'):
            raise ValueError('Extensão de nó requer suporte explícito no empacotador')
        matrix = multiply(parent, node_matrix(node))
        matrices[index] = matrix
        if 'mesh' in node:
            points = []
            for primitive in doc['meshes'][node['mesh']]['primitives']:
                acc = doc['accessors'][primitive['attributes']['POSITION']]
                for x in (acc['min'][0], acc['max'][0]):
                    for y in (acc['min'][1], acc['max'][1]):
                        for z in (acc['min'][2], acc['max'][2]):
                            points.append([sum(matrix[r][k] * [x,y,z,1][k] for k in range(4)) for r in range(3)])
            result[index] = [[min(p[d] for p in points) for d in range(3)], [max(p[d] for p in points) for d in range(3)]]
        for child in node.get('children', []):
            parents[child] = index
            visit(child, matrix)
    for index in doc['scenes'][doc.get('scene', 0)]['nodes']:
        visit(index, IDENTITY)
    return result, parents, matrices


def union(bounds):
    return [[min(b[0][d] for b in bounds) for d in range(3)], [max(b[1][d] for b in bounds) for d in range(3)]]


def subset(doc, binary, selected, parents):
    """Preserva transforms/hierarquia; copia só buffers referidos pelo subset."""
    selected = set(selected)
    kept = set(selected)
    for index in selected:
        while index in parents:
            index = parents[index]
            kept.add(index)
    node_ids = sorted(kept)
    node_map = {old:new for new,old in enumerate(node_ids)}
    mesh_ids = sorted({doc['nodes'][i]['mesh'] for i in selected})
    mesh_map = {old:new for new,old in enumerate(mesh_ids)}
    out = {key:copy.deepcopy(doc[key]) for key in ('asset','extensionsUsed','extensionsRequired','materials','textures','images','samplers') if key in doc}
    out['nodes'] = []
    for index in node_ids:
        node = copy.deepcopy(doc['nodes'][index])
        if 'mesh' in node:
            if index in selected:
                node['mesh'] = mesh_map[node['mesh']]
            else:
                del node['mesh']
        node.pop('camera', None)
        if 'children' in node:
            node['children'] = [node_map[i] for i in node['children'] if i in kept]
        out['nodes'].append(node)
    out['scenes'] = [{'nodes':[node_map[i] for i in node_ids if parents.get(i) not in kept]}]
    out['scene'] = 0
    out['meshes'] = [copy.deepcopy(doc['meshes'][i]) for i in mesh_ids]
    prune_render_resources(doc, out)
    accessors = set()
    for mesh in out['meshes']:
        for primitive in mesh['primitives']:
            if primitive.get('extensions'):
                raise ValueError('Primitiva comprimida não suportada para repartição')
            accessors.update(primitive['attributes'].values())
            if 'indices' in primitive:
                accessors.add(primitive['indices'])
            for target in primitive.get('targets', []):
                accessors.update(target.values())
    accessor_ids = sorted(accessors)
    accessor_map = {old:new for new,old in enumerate(accessor_ids)}
    out['accessors'] = [copy.deepcopy(doc['accessors'][i]) for i in accessor_ids]
    for mesh in out['meshes']:
        for primitive in mesh['primitives']:
            primitive['attributes'] = {k:accessor_map[v] for k,v in primitive['attributes'].items()}
            if 'indices' in primitive:
                primitive['indices'] = accessor_map[primitive['indices']]
            primitive['targets'] = [{k:accessor_map[v] for k,v in target.items()} for target in primitive.get('targets', [])]
            if not primitive['targets']:
                del primitive['targets']
    views = set()
    for acc in out['accessors']:
        if 'sparse' in acc:
            raise ValueError('Accessor sparse requer suporte explícito')
        if 'bufferView' in acc:
            views.add(acc['bufferView'])
    views.update(image['bufferView'] for image in out.get('images', []) if 'bufferView' in image)
    view_map = {old:new for new,old in enumerate(sorted(views))}
    packed = bytearray()
    out['bufferViews'] = []
    for index in sorted(views):
        view = copy.deepcopy(doc['bufferViews'][index])
        if view.get('buffer', 0) != 0:
            raise ValueError('Mais de um buffer GLB')
        packed.extend(b'\0' * (-len(packed) % 4))
        start = view.get('byteOffset', 0)
        view['byteOffset'] = len(packed)
        packed.extend(binary[start:start + view['byteLength']])
        out['bufferViews'].append(view)
    for acc in out['accessors']:
        if 'bufferView' in acc:
            acc['bufferView'] = view_map[acc['bufferView']]
    for image in out.get('images', []):
        if 'bufferView' in image:
            image['bufferView'] = view_map[image['bufferView']]
    out['buffers'] = [{'byteLength':len(packed)}]
    raw = encode(out)
    raw += b' ' * (-len(raw) % 4)
    packed.extend(b'\0' * (-len(packed) % 4))
    return struct.pack('<III',0x46546C67,2,28+len(raw)+len(packed)) + struct.pack('<II',len(raw),0x4E4F534A) + raw + struct.pack('<II',len(packed),0x004E4942) + packed


def preflight_inputs(contract, sem_onibus=False):
    """Diagnostico fail-closed das entradas do pacote, antes de qualquer
    gravacao: clone limpo sem LFS/staging reprova com a lista exata do
    que falta e como obter, em vez de 'fonte alterada' (ponteiro LFS) ou
    FileNotFoundError cru (staging gitignored). Lista vazia = pode seguir
    para as conferencias de hash/proveniencia de sempre. Receita e
    opcoes de distribuicao: docs/RUNTIME_PACKAGE.md."""
    staging = contract['staging']
    blender_hint = ('gerado na exportacao Blender '
                    '(automation/blender/export_active_world.py na janela '
                    'unica, com a fonte materializada); esta no .gitignore, '
                    'nao vem de clone nem de git lfs pull')
    checks = [
        ('fonte do mundo', contract['world_source']['file'],
         contract['world_source']['sha256'], ''),
        ('staging da cidade (GLB)', staging['city'], None, ''),
        ('proveniencia do staging da cidade',
         str(Path(staging['city']).with_suffix('.json')), None, blender_hint),
        ('superficies oficiais', staging['surfaces'], None, blender_hint),
        ('staging foundation', staging['foundation'], None, ''),
        ('staging roads', staging['roads'], None, ''),
        ('malha autoral do corredor', AUTHORED_STREETS_SOURCE, None, ''),
    ]
    if 'urban_slice' in staging:
        checks.append(('staging urban_slice', staging['urban_slice'],
                       None, ''))
    if not sem_onibus:
        checks.append(('fonte do veiculo', contract['vehicle']['source']['file'],
                       contract['vehicle']['source']['sha256'], ''))
        checks.append(('staging do veiculo', staging['vehicle'], None, ''))
    problems, lfs_missing = [], []
    for label, relative, expected_sha, hint in checks:
        path = resolve(relative)
        if not path.is_file():
            problems.append(f'ausente: {relative} ({label})'
                            + (f' — {hint}' if hint else ''))
            continue
        try:
            pointer = read_lfs_pointer(path)
        except ValueError:
            problems.append(
                f'ponteiro Git LFS malformado: {relative} ({label})')
            continue
        if pointer is not None:
            lfs_missing.append(relative)
            detail = f"oid {pointer['oid']}, {pointer['size']} bytes declarados"
            if expected_sha and pointer['oid'] == expected_sha:
                detail += '; oid confere com o sha256 do contrato, falta so materializar'
            problems.append(
                f'ponteiro Git LFS nao materializado: {relative} '
                f'({label}; {detail})')
    if lfs_missing:
        problems.append(
            'baixar somente o necessario (requer git-lfs instalado; nao '
            'baixar o LFS inteiro): git lfs pull --include="'
            + ','.join(lfs_missing) + '"')
    return problems


def main(argv=None):
    parser = argparse.ArgumentParser(description='Empacota o mundo exportado para o runtime Three.js.')
    parser.add_argument('--sem-onibus', action='store_true',
        help='omite o asset do ônibus (staging/manifesto pendentes); o manifesto declara a omissão')
    parser.add_argument('--strict-budget', action='store_true',
        help='setor acima do orçamento reprova no validador final (sem a flag, é aviso declarado no relatório)')
    parser.add_argument('--ground-decimate-m', type=float, default=0.0,
        help='decima a geometria VISUAL do ground-cell por cluster de vértices desta célula em metros (0 = desligado, geometria exata); colisão/suporte seguem integrais em surfaces.json e o erro máximo medido vai ao manifesto')
    args = parser.parse_args(argv)
    try:
        # Mesma régua do decimador: nan/inf/1e308 passavam no antigo
        # gate ``< 0`` e colapsavam o chão visual ou morriam opacos.
        args.ground_decimate_m = validar_cell_m(args.ground_decimate_m)
    except ValueError as exc:
        parser.error(f'--ground-decimate-m inválido: {exc}')
    sem_onibus = args.sem_onibus
    contract = load_contract()
    problems = preflight_inputs(contract, sem_onibus)
    if problems:
        raise ValueError(
            'Pacote de runtime nao reproduzivel neste clone '
            '(fail-closed, nada foi gravado):\n- '
            + '\n- '.join(problems)
            + '\nReceita, hashes esperados e opcoes de distribuicao: '
              'docs/RUNTIME_PACKAGE.md (decisao D1 pendente).')
    require_source(contract['world_source'])
    if not sem_onibus:
        require_source(contract['vehicle']['source'])
    inputs = contract['staging']
    city_path = resolve(inputs['city'])
    provenance = _doc_objeto(city_path.with_suffix('.json').read_text(encoding='utf-8'), 'proveniência da cidade')
    if provenance['source_file'] != contract['world_source']['file'] or provenance['source_sha256'] != contract['world_source']['sha256']:
        raise ValueError('Exportação de cidade pertence a outra revisão')
    if provenance['export_sha256'] != sha256(city_path):
        raise ValueError('GLB alterado depois da exportação')
    surfaces = _doc_objeto(resolve(inputs['surfaces']).read_text(encoding='utf-8'), 'surfaces')
    if surfaces.get('source_sha256') != contract['world_source']['sha256']:
        raise ValueError('Reexporte superfícies da fonte ativa antes de empacotar')
    authored_doc, authored_payload, authored_sha, authored_stats = load_authored_streets()
    hashes = {key:sha256(resolve(value)) for key,value in inputs.items() if not (sem_onibus and key == 'vehicle')}
    hashes['authored_streets'] = authored_sha
    # Release amarra também os módulos que moldam o conteúdo
    # (PACKAGER_CONTENT_MODULES, no topo): mudar merge/fatiamento/
    # papéis/poda/proveniência sem mudar entrada gera release nova.
    packager_modules = {name:sha256(Path(__file__).with_name(name))
                        for name in PACKAGER_CONTENT_MODULES}
    release = hashlib.sha256(encode({'contract':contract,'inputs':hashes,'packager':sha256(__file__),'packager_modules':packager_modules,'sem_onibus':sem_onibus,'ground_decimate_m':args.ground_decimate_m})).hexdigest()[:20]
    public = resolve(contract['runtime']['public_root'])
    directory = public / 'world/releases' / release
    def emit(asset_id, filename, payload, **extra):
        atomic(directory / filename, payload)
        return {'id':asset_id,'url':f'/world/releases/{release}/{filename}', 'sha256':hashlib.sha256(payload).hexdigest(),'bytes':len(payload),**extra}
    doc, binary = read_glb(city_path)
    bounds, parents, matrices = scene_bounds(doc)
    source_mesh_nodes = len(bounds)
    cell = contract['runtime']['streaming']['cell_m']
    # Chão grande não fica residente: fatia por célula (triângulo inteiro
    # no centróide, geometria exata) e cada fatia streama como célula.
    # Água grande segue residente (cabe no orçamento); visual grande sem
    # papel segue falhando fechado.
    ground_sliced = []
    for index, (low, high) in list(bounds.items()):
        size_x, size_z = high[0]-low[0], high[2]-low[2]
        if max(size_x, size_z) <= cell:
            continue
        if classify_big_node(index, doc['nodes'][index], size_x, size_z, cell) != GROUND_CORE:
            continue
        decimate_stats = {}
        binary, sliced_nodes, triangles = slice_ground_node(
            doc, binary, index, matrices[index], cell,
            decimate_m=args.ground_decimate_m, stats_out=decimate_stats)
        # Fatias viram filhas do nó original (que perde o mesh e vira
        # contêiner): hierarquia/filhos preservados, transform não duplica.
        for sliced in sliced_nodes:
            for key in ('translation', 'rotation', 'scale', 'matrix'):
                doc['nodes'][sliced].pop(key, None)
        original = doc['nodes'][index]
        original.pop('mesh', None)
        original['children'] = sliced_nodes + original.get('children', [])
        ground_sliced.append({'index': index, 'name': doc['nodes'][index].get('name'),
                              'role': GROUND_CELL,
                              'size_m': [round(high[0]-low[0], 1), round(high[1]-low[1], 1),
                                         round(high[2]-low[2], 1)],
                              'sliced_into': sorted(ground_cell_sector(doc['nodes'][i].get('extras'))
                                                    for i in sliced_nodes),
                              'triangles_by_cell': triangles,
                              **({'decimation': {
                                  'cell_m': args.ground_decimate_m,
                                  'vertices_before': sum(x['vertices_before'] for x in decimate_stats.get('primitives', [])),
                                  'vertices_after': sum(x['vertices_after'] for x in decimate_stats.get('primitives', [])),
                                  'triangles_before': sum(x['triangles_before'] for x in decimate_stats.get('primitives', [])),
                                  'triangles_after': sum(x['triangles_after'] for x in decimate_stats.get('primitives', [])),
                                  'max_error_m': max((x['max_error_m'] for x in decimate_stats.get('primitives', [])), default=0.0),
                              }} if args.ground_decimate_m > 0 else {})})
    if ground_sliced:
        bounds, parents, matrices = scene_bounds(doc)
    groups = {}
    for index, (low, high) in bounds.items():
        size_x, size_z = high[0]-low[0], high[2]-low[2]
        sector = ground_cell_sector(doc['nodes'][index].get('extras'))
        if sector:
            key = sector
        elif max(size_x, size_z) > cell:
            # Residente só com papel nomeado: chão != água != visual grande.
            key = classify_big_node(index, doc['nodes'][index], size_x, size_z, cell)
        else:
            key = f'city-cell-{math.floor((low[0]+high[0])/2/cell)}-{math.floor((low[2]+high[2])/2/cell)}'
        groups.setdefault(key, []).append(index)
    assigned = [i for group in groups.values() for i in group]
    if len(set(assigned)) != len(bounds) or len(assigned) != len(bounds):
        raise ValueError('Perda ou duplicação de nós na setorização')
    sectors = []
    merged_sectors = []
    for name, indices in sorted(groups.items()):
        role = name if name in CORE_ROLES else (GROUND_CELL if name.startswith(GROUND_CELL + '-') else VISUAL_CELL)
        selected, merge_info = indices, None
        if role == VISUAL_CELL:
            # Célula visual acima do teto de draw calls: funde primitivas
            # por material (transform assado, geometria idêntica em
            # mundo). Dentro do teto, nós saem como antes.
            binary, selected, merge_info = merge_sector_primitives(
                doc, binary, indices, matrices, name,
                ROLE_BUDGET[role]['draw_calls'])
            if merge_info:
                merged_sectors.append(name)
        payload = subset(doc,binary,selected,parents)
        extra = {'merge': merge_info} if merge_info else {}
        sectors.append(emit(name,name+'.glb',payload, role=role, bounds=union([bounds[i] for i in indices]), always_loaded=name in CORE_ROLES, source_nodes=indices, source_node_names=[doc['nodes'][i].get('name') for i in indices], stats=sector_stats(payload, role), **extra))
    assets = {}
    if not sem_onibus:
        # Veículos são assets completos: nunca passar rig/animação pelo particionador estático.
        vehicle_check = validate_vehicle_staging(resolve(inputs['vehicle']), contract['vehicle'])
        assets['vehicle'] = emit(contract['vehicle']['id'],'vehicle.glb',resolve(inputs['vehicle']).read_bytes(),source=contract['vehicle']['source'],dimensions=contract['vehicle']['dimensions'],provenance=vehicle_check)
    if 'urban_slice' in inputs:
        urban_slice = _doc_objeto(resolve(inputs['urban_slice']).read_text(encoding='utf-8'), 'urban_slice')
        if urban_slice.get('source', {}).get('sha256') != contract['world_source']['sha256']:
            raise ValueError('Superfícies da slice pertencem a outra revisão')
        assets['urban_slice'] = emit('urban-slice', 'urban_slice.json', encode(urban_slice))
    # Malha autoral do corredor: dado integral versionado na release
    # (proveniencia com sha da fonte e das entradas) + visual em GLB
    # por celula com orcamento de visual-cell. Candidata opt-in
    # (?ruas=1): fora de `sectors` de proposito, para o loader atual
    # nao carregar duplicado nem mudar o boot sem o opt-in; quem
    # consome e o main.js quando ligar assets.authored_streets.
    authored_sectors = []
    for authored_sector in authored_sector_glbs(authored_doc, cell):
        sector_payload = authored_sector.pop('payload')
        authored_sectors.append(emit(
            authored_sector['id'], authored_sector['id'] + '.glb',
            sector_payload, role='authored-streets-cell',
            always_loaded=False, cell=authored_sector['cell'],
            bounds=authored_sector['bounds'],
            groups=authored_sector['groups'],
            stats=sector_stats(sector_payload, VISUAL_CELL)))
    assets['authored_streets'] = emit(
        'authored-streets', 'authored_streets.json', authored_payload,
        schema=AUTHORED_STREETS_SCHEMA, doc_id=authored_doc['id'],
        status=authored_doc['status'], approved=False,
        slice_status=authored_doc['slice_status'],
        source={'file': AUTHORED_STREETS_SOURCE, 'sha256': authored_sha,
                'generated_by': authored_doc.get('generated_by')},
        provenance=authored_doc.get('provenance'),
        stats=authored_stats, sectors=authored_sectors)
    # Legado exportado em X,Z,Y; a release tem somente o contrato glTF canônico.
    if surfaces['coordinates'] == 'x=Blender.X,y=Blender.Z,z=Blender.Y; meters':
        for mesh in surfaces['meshes']:
            mesh['positions'][2::3] = [-z for z in mesh['positions'][2::3]]
            for i in range(0,len(mesh['indices']),3):
                mesh['indices'][i+1],mesh['indices'][i+2] = mesh['indices'][i+2],mesh['indices'][i+1]
    elif surfaces['coordinates'] != 'X,Z,-Y':
        raise ValueError('Coordenadas de suporte desconhecidas')
    surfaces['coordinates'] = 'X,Z,-Y'
    assets['surfaces'] = emit('gameplay-surfaces','surfaces.json',encode(surfaces))
    for key in ('foundation','roads'):
        assets[key] = emit(key,key+'.json',resolve(inputs[key]).read_bytes())
    manifest = {'schema':'boas/runtime-world-v1','area_id':contract['area_id'],'release':release,
        'production_sha256':sha256(CONTRACT),'source':contract['world_source'],'coordinates':contract['coordinates'],
        'settings':contract['runtime'],'assets':assets,'sectors':sectors,
        'bounds':union(list(bounds.values())),
        'focus_bounds':union([bounds[i] for ids in groups.values() for i in ids if max(bounds[i][1][0]-bounds[i][0][0],bounds[i][1][2]-bounds[i][0][2]) <= cell and not ground_cell_sector(doc['nodes'][i].get('extras'))]),
        'inventory':{'source_mesh_nodes':source_mesh_nodes,'packaged_mesh_nodes':len(assigned),'sector_count':len(sectors),'core_nodes':core_inventory(doc['nodes'], groups, bounds) + ground_sliced,
            'sector_bytes':sum(s['bytes'] for s in sectors),
            'sector_triangles':sum(s['stats']['triangles'] for s in sectors),
            'sector_draw_calls':sum(s['stats']['draw_calls'] for s in sectors),
            'sectors_over_budget':[s['id'] for s in sectors if not s['stats']['budget']['ok']],
            'authored_streets':{'source_sha256':authored_sha,
                'sector_count':len(authored_sectors),
                'sector_bytes':sum(s['bytes'] for s in authored_sectors),
                'sector_triangles':sum(s['stats']['triangles'] for s in authored_sectors),
                'sector_draw_calls':sum(s['stats']['draw_calls'] for s in authored_sectors),
                'sectors_over_budget':[s['id'] for s in authored_sectors if not s['stats']['budget']['ok']]}},
        'omitted_assets':['vehicle'] if sem_onibus else [],
        'limitations':contract['limitations'] + ['Malha autoral do corredor empacotada como candidata (approved=false, terrain_review), opt-in ?ruas=1: dado integral e visual setorizado em GLB versionados na release (assets.authored_streets); o recorte da geometria antiga segue em runtime até o loader consumir os setores autorais.'] + (['Pacote gerado com --sem-onibus: asset do ônibus omitido, staging/manifesto pendentes.'] if sem_onibus else []) + (['Chão grande fatiado por célula (ground-cell, triângulo inteiro no centróide); colisão/suporte seguem em surfaces.json integral e o gate de prontidão do loader ainda precisa incluir ground-cell.'] if ground_sliced else []) + ([f'Células visuais acima do teto de draw calls fundidas por material ({", ".join(merged_sectors)}): transform assado nos vértices, geometria idêntica em mundo, nós semânticos preservados; source_nodes do manifesto lista os nós originais.'] if merged_sectors else []) + ([f'Geometria VISUAL do ground-cell decimada por cluster de {args.ground_decimate_m} m (--ground-decimate-m): erro máximo de vértice medido por nó em inventory.core_nodes[].decimation.max_error_m; colisão/suporte seguem integrais em surfaces.json.'] if args.ground_decimate_m > 0 else [])}
    atomic(directory/'manifest.json',encode(manifest))
    # Gate final, antes de publicar: contrato de assets inteiro conferido
    # no disco (bytes/sha, LFS, urls da release, inventário, omissões
    # declaradas). Reprovou = ValueError e o runtime.json anterior segue
    # apontando para o pacote bom; release quebrada não entra no boot.
    validation = require_valid_release(
        manifest, public, production_bytes=CONTRACT.read_bytes(),
        production_contract=contract, strict_budget=args.strict_budget)
    atomic(public/'world/runtime.json',encode(manifest))
    report = {'release':release,'source':contract['world_source'],'vehicle_included':not sem_onibus,'inventory':manifest['inventory'],
        'authored_streets':{'source_sha256':authored_sha,'status':authored_doc['status'],'approved':False,'slice_status':authored_doc['slice_status'],'stats':authored_stats,'sectors':[{'id':s['id'],'bytes':s['bytes'],'triangles':s['stats']['triangles'],'draw_calls':s['stats']['draw_calls'],'budget_ok':s['stats']['budget']['ok']} for s in authored_sectors]},
        'bytes':sum(s['bytes'] for s in sectors),'publication':'complete','source_geometry_modified':False,
        'validation':{'ok':validation['ok'],'strict_budget':args.strict_budget,
            'files_checked':validation['files_checked'],
            'warnings':validation['warnings']}}
    atomic(ROOT/'docs/reports/runtime/package_world.json',encode(report))
    print(json.dumps(report,ensure_ascii=False))


if __name__ == '__main__':
    main()

