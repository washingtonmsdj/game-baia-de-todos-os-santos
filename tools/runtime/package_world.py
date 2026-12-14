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
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from tools.runtime.production import ROOT, CONTRACT, load_contract, require_source, resolve, sha256
from tools.runtime.glb_resources import prune_render_resources
from tools.runtime.vehicle_staging import validate_vehicle_staging
from tools.runtime.core_nodes import CORE_ROLES, GROUND_CELL, GROUND_CORE, ROLE_BUDGET, VISUAL_CELL, classify_big_node, core_inventory
from tools.runtime.ground_slice import ground_cell_sector, slice_ground_node
from tools.runtime.merge_sector import merge_sector_primitives
from tools.runtime.validate_release_assets import require_valid_release


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode('utf-8')


def atomic(path, payload):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + '.tmp')
    temporary.write_bytes(payload)
    os.replace(temporary, path)


def read_glb(path):
    data = path.read_bytes()
    magic, version, size = struct.unpack_from('<III', data)
    if magic != 0x46546C67 or version != 2 or size != len(data):
        raise ValueError(f'GLB inválido: {path}')
    length, kind = struct.unpack_from('<II', data, 12)
    if kind != 0x4E4F534A:
        raise ValueError('JSON GLB ausente')
    doc = json.loads(data[20:20 + length])
    offset = 20 + length
    binary_length, binary_kind = struct.unpack_from('<II', data, offset)
    if binary_kind != 0x004E4942:
        raise ValueError('BIN GLB ausente')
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
    doc = json.loads(payload[20:20 + length])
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


def main(argv=None):
    parser = argparse.ArgumentParser(description='Empacota o mundo exportado para o runtime Three.js.')
    parser.add_argument('--sem-onibus', action='store_true',
        help='omite o asset do ônibus (staging/manifesto pendentes); o manifesto declara a omissão')
    parser.add_argument('--strict-budget', action='store_true',
        help='setor acima do orçamento reprova no validador final (sem a flag, é aviso declarado no relatório)')
    args = parser.parse_args(argv)
    sem_onibus = args.sem_onibus
    contract = load_contract()
    require_source(contract['world_source'])
    if not sem_onibus:
        require_source(contract['vehicle']['source'])
    inputs = contract['staging']
    city_path = resolve(inputs['city'])
    provenance = json.loads(city_path.with_suffix('.json').read_text(encoding='utf-8'))
    if provenance['source_file'] != contract['world_source']['file'] or provenance['source_sha256'] != contract['world_source']['sha256']:
        raise ValueError('Exportação de cidade pertence a outra revisão')
    if provenance['export_sha256'] != sha256(city_path):
        raise ValueError('GLB alterado depois da exportação')
    surfaces = json.loads(resolve(inputs['surfaces']).read_text(encoding='utf-8'))
    if surfaces.get('source_sha256') != contract['world_source']['sha256']:
        raise ValueError('Reexporte superfícies da fonte ativa antes de empacotar')
    hashes = {key:sha256(resolve(value)) for key,value in inputs.items() if not (sem_onibus and key == 'vehicle')}
    # Release amarra também os módulos do empacotador: mudar merge/
    # fatiamento/papéis sem mudar entrada gera release nova, nunca
    # sobrescreve a anterior com conteúdo diferente sob o mesmo id.
    packager_modules = {name:sha256(Path(__file__).with_name(name))
                        for name in ('merge_sector.py','ground_slice.py','core_nodes.py')}
    release = hashlib.sha256(encode({'contract':contract,'inputs':hashes,'packager':sha256(__file__),'packager_modules':packager_modules,'sem_onibus':sem_onibus})).hexdigest()[:20]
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
        binary, sliced_nodes, triangles = slice_ground_node(
            doc, binary, index, matrices[index], cell)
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
                              'triangles_by_cell': triangles})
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
        urban_slice = json.loads(resolve(inputs['urban_slice']).read_text(encoding='utf-8'))
        if urban_slice.get('source', {}).get('sha256') != contract['world_source']['sha256']:
            raise ValueError('Superfícies da slice pertencem a outra revisão')
        assets['urban_slice'] = emit('urban-slice', 'urban_slice.json', encode(urban_slice))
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
            'sectors_over_budget':[s['id'] for s in sectors if not s['stats']['budget']['ok']]},
        'omitted_assets':['vehicle'] if sem_onibus else [],
        'limitations':contract['limitations'] + (['Pacote gerado com --sem-onibus: asset do ônibus omitido, staging/manifesto pendentes.'] if sem_onibus else []) + (['Chão grande fatiado por célula (ground-cell, triângulo inteiro no centróide); colisão/suporte seguem em surfaces.json integral e o gate de prontidão do loader ainda precisa incluir ground-cell.'] if ground_sliced else []) + ([f'Células visuais acima do teto de draw calls fundidas por material ({", ".join(merged_sectors)}): transform assado nos vértices, geometria idêntica em mundo, nós semânticos preservados; source_nodes do manifesto lista os nós originais.'] if merged_sectors else [])}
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
        'bytes':sum(s['bytes'] for s in sectors),'publication':'complete','source_geometry_modified':False,
        'validation':{'ok':validation['ok'],'strict_budget':args.strict_budget,
            'files_checked':validation['files_checked'],
            'warnings':validation['warnings']}}
    atomic(ROOT/'docs/reports/runtime/package_world.json',encode(report))
    print(json.dumps(report,ensure_ascii=False))


if __name__ == '__main__':
    main()

