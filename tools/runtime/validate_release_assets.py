"""Valida o contrato de assets da release publicada em runtime.json.

Engine-neutro e somente stdlib: nao abre Blender, nao regenera pacote e
nao aprova status de gameplay. Confere que tudo que o manifesto promete
existe no disco, com bytes/sha256 iguais, dentro da release declarada,
sem ponteiro Git LFS disfarcado de asset, e que omissoes (ex.: onibus
com --sem-onibus) estao declaradas em vez de fingidas.

Uso:
    python tools/runtime/validate_release_assets.py [--root .]
        [--manifest prototypes/threejs-water-lab/public/world/runtime.json]
        [--production world/areas/mvp-centro-lacerda/production.json]
        [--strict-budget]

Exit 0 = sem erros (avisos permitidos); exit 1 = contrato quebrado.
Com --strict-budget, setor acima do orcamento tambem reprova.
"""
import argparse
import hashlib
import json
import re
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from tools.runtime.lfs_pointer import read_lfs_pointer
from tools.runtime.json_estrito import carregar_json_estrito

SCHEMA = 'boas/runtime-world-v1'
REQUIRED_ASSETS = ('surfaces', 'foundation', 'roads', 'authored_streets')
AUTHORED_SCHEMA = 'boas/authored-streets-v1'
# Tetos de orcamento por papel (bytes, triangulos, draw calls), espelho
# de ROLE_BUDGET em core_nodes.py: limite declarado acima do teto
# reprova, para o manifesto nao afrouxar o proprio orcamento.
BUDGET_CEILINGS = {
    'ground-core': {'bytes': 12 * 1024 * 1024, 'triangles': 400000,
                    'draw_calls': 400},
    'ground-cell': {'bytes': 8 * 1024 * 1024, 'triangles': 250000,
                    'draw_calls': 300},
    'water-core': {'bytes': 8 * 1024 * 1024, 'triangles': 250000,
                   'draw_calls': 300},
    'visual-cell': {'bytes': 8 * 1024 * 1024, 'triangles': 250000,
                    'draw_calls': 300},
    'authored-streets-cell': {'bytes': 8 * 1024 * 1024,
                              'triangles': 250000, 'draw_calls': 300},
}
KNOWN_ROLES = {'ground-core', 'water-core', 'ground-cell', 'visual-cell'}
RESIDENT_ROLES = {'ground-core', 'water-core'}
SHA_RE = re.compile(r'^[0-9a-f]{64}$')
RELEASE_RE = re.compile(r'^[0-9a-f]{20}$')


def _is_int(value):
    return isinstance(value, int) and not isinstance(value, bool)


def _obj(value):
    """Objeto JSON ou {}: estrutura aninhada malformada reprova pelo
    campo ausente, nunca levanta AttributeError (contrato da funcao)."""
    return value if isinstance(value, dict) else {}


def _int_or_zero(value):
    return value if _is_int(value) else 0


def _glb_stats(payload):
    """(triangles, draw_calls) medidos no GLB, ou None se ilegível.

    Espelha sector_stats de package_world (draw call por primitiva,
    triângulos só no modo 4, count//3): o orçamento do setor é medido
    no arquivo, não declarado no manifesto — stats.triangles=0 num
    setor de 120 milhões de triângulos passava até no --strict-budget
    (sonda 18/12), porque check_budget só lia o número declarado.
    """
    if len(payload) < 20:
        return None
    magic, version, declared = struct.unpack_from('<III', payload)
    if magic != 0x46546C67 or version != 2 or declared != len(payload):
        return None
    json_size, json_kind = struct.unpack_from('<II', payload, 12)
    if json_kind != 0x4E4F534A or json_size % 4 \
            or 20 + json_size + 8 > len(payload):
        return None
    # Framing exato, mesma régua de read_glb em package_world: sem
    # conferir o chunk BIN, setor sem BIN (ou com BIN truncado/declarado
    # além do arquivo, ou bytes extras depois dele) media triângulos no
    # JSON e passava como GLB são, sem geometria para o runtime ler.
    bin_offset = 20 + json_size
    bin_size, bin_kind = struct.unpack_from('<II', payload, bin_offset)
    if bin_kind != 0x004E4942 or bin_size % 4 \
            or bin_offset + 8 + bin_size != len(payload):
        return None
    try:
        doc = carregar_json_estrito(payload[20:20 + json_size])
    except (UnicodeDecodeError, ValueError):
        return None
    if not isinstance(doc, dict):
        return None
    buffers = doc.get('buffers', [])
    if not isinstance(buffers, list):
        return None
    for index, buffer in enumerate(buffers):
        if not isinstance(buffer, dict):
            return None
        byte_length = buffer.get('byteLength')
        if not _is_int(byte_length) or byte_length < 0:
            return None
        uri = buffer.get('uri')
        if uri is not None:
            # Buffer externo não viaja na release (só o GLB é conferido
            # por sha); data URI é autocontido e segue válido.
            if not isinstance(uri, str) or not uri.startswith('data:'):
                return None
        elif index == 0 and not byte_length <= bin_size < byte_length + 4:
            # buffers[0] sem uri É o chunk BIN (a menos do padding de
            # alinhamento): declarar 100 bytes num BIN de 0 é geometria
            # truncada com stats medidos no JSON.
            return None
        elif index > 0:
            return None  # sem uri e fora do BIN: dado que não existe
    buffer_views = doc.get('bufferViews', [])
    if not isinstance(buffer_views, list):
        return None
    for view in buffer_views:
        if not isinstance(view, dict):
            return None
        buffer_index = view.get('buffer')
        byte_length = view.get('byteLength')
        byte_offset = view.get('byteOffset', 0)
        byte_stride = view.get('byteStride')
        if not _is_int(buffer_index) \
                or not 0 <= buffer_index < len(buffers) \
                or not _is_int(byte_length) or byte_length < 0 \
                or not _is_int(byte_offset) or byte_offset < 0 \
                or byte_offset + byte_length \
                > buffers[buffer_index]['byteLength'] \
                or (byte_stride is not None
                    and (not _is_int(byte_stride)
                         or not 4 <= byte_stride <= 252
                         or byte_stride % 4)):
            return None
    meshes, accessors = doc.get('meshes', []), doc.get('accessors', [])
    if not isinstance(meshes, list) or not isinstance(accessors, list):
        return None
    # Accessor também é conferido contra a bufferView: buffers/views
    # sãos com accessor apontando p/ view inexistente, byteOffset além
    # da view, count estourando o dado ou componentType/type inventados
    # media triângulos no JSON e passava como GLB são — o loader é que
    # quebrava no runtime (sonda 18/12). Sem bufferView é accessor
    # zerado/sparse válido do glTF e segue; com bufferView, o intervalo
    # [byteOffset, byteOffset+(count-1)*stride+elemento] tem de caber.
    component_bytes = {5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4,
                       5126: 4}
    type_components = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4,
                       'MAT2': 4, 'MAT3': 9, 'MAT4': 16}

    def _intervalo_cabe(view_index, offset, count, element, stride=None):
        if not _is_int(view_index) \
                or not 0 <= view_index < len(buffer_views) \
                or not _is_int(offset) or offset < 0:
            return False
        if count == 0:
            return offset <= buffer_views[view_index]['byteLength']
        passo = element if stride is None else stride
        return offset + (count - 1) * passo + element \
            <= buffer_views[view_index]['byteLength']

    for accessor in accessors:
        if not isinstance(accessor, dict):
            return None
        count = accessor.get('count')
        component = component_bytes.get(accessor.get('componentType')) \
            if _is_int(accessor.get('componentType')) else None
        components = type_components.get(accessor.get('type')) \
            if isinstance(accessor.get('type'), str) else None
        if not _is_int(count) or count < 0 \
                or component is None or components is None:
            return None
        element = component * components
        if 'bufferView' in accessor:
            view_index = accessor['bufferView']
            stride = buffer_views[view_index].get('byteStride') \
                if _is_int(view_index) \
                and 0 <= view_index < len(buffer_views) else None
            if stride is not None and stride < element:
                return None
            if not _intervalo_cabe(view_index,
                                   accessor.get('byteOffset', 0),
                                   count, element, stride):
                return None
        elif accessor.get('byteOffset', 0) != 0:
            return None  # byteOffset sem bufferView não endereça nada
        sparse = accessor.get('sparse')
        if sparse is not None:
            if not isinstance(sparse, dict):
                return None
            sparse_count = sparse.get('count')
            indices = _obj(sparse.get('indices'))
            values = _obj(sparse.get('values'))
            index_bytes = {5121: 1, 5123: 2, 5125: 4}.get(
                indices.get('componentType')) \
                if _is_int(indices.get('componentType')) else None
            if not _is_int(sparse_count) \
                    or not 0 <= sparse_count <= count \
                    or index_bytes is None \
                    or not _intervalo_cabe(indices.get('bufferView'),
                                           indices.get('byteOffset', 0),
                                           sparse_count, index_bytes) \
                    or not _intervalo_cabe(values.get('bufferView'),
                                           values.get('byteOffset', 0),
                                           sparse_count, element):
                return None
    triangles = draw_calls = 0
    for mesh in meshes:
        primitives = mesh.get('primitives') if isinstance(mesh, dict) else None
        if not isinstance(primitives, list):
            return None
        for primitive in primitives:
            if not isinstance(primitive, dict):
                return None
            draw_calls += 1
            if primitive.get('mode', 4) != 4:
                continue
            index = primitive.get('indices')
            if index is None:
                index = _obj(primitive.get('attributes')).get('POSITION')
            if not _is_int(index) or not 0 <= index < len(accessors):
                return None
            count = _obj(accessors[index]).get('count')
            if not _is_int(count) or count < 0:
                return None
            triangles += count // 3
    return {'triangles': triangles, 'draw_calls': draw_calls}


# Formato que cada papel promete (package_world emite assim): renomear
# surfaces.json para .JSON/.bin nao pode pular a conferencia do dado.
ASSET_FORMATS = {'surfaces': 'json', 'foundation': 'json', 'roads': 'json',
                 'authored_streets': 'json', 'urban_slice': 'json',
                 'vehicle': 'glb'}


def validate_release(manifest, public_root, production_bytes=None,
                     production_contract=None, strict_budget=False):
    """Retorna relatorio dict; nunca levanta por dado invalido."""
    errors, warnings = [], []
    public_root = Path(public_root)

    def err(msg):
        errors.append(msg)

    def warn(msg):
        warnings.append(msg)

    if not isinstance(manifest, dict):
        return {'ok': False, 'errors': ['manifesto nao e objeto JSON'],
                'warnings': [], 'assets': {}, 'sectors': {}}
    if manifest.get('schema') != SCHEMA:
        err(f"schema esperado {SCHEMA!r}, veio {manifest.get('schema')!r}")
    release = manifest.get('release')
    if not isinstance(release, str) or not RELEASE_RE.match(release):
        err(f'release invalida: {release!r}')
        release = release if isinstance(release, str) else ''
    if not manifest.get('area_id'):
        err('area_id ausente')
    source = _obj(manifest.get('source'))
    if not SHA_RE.match(str(source.get('sha256', ''))):
        err('source.sha256 ausente ou invalido')
    if production_bytes is not None:
        actual = hashlib.sha256(production_bytes).hexdigest()
        if manifest.get('production_sha256') != actual:
            err('production_sha256 nao bate com o contrato de producao '
                f"({manifest.get('production_sha256')} != {actual})")

    assets = manifest.get('assets')
    if not isinstance(assets, dict) or not assets:
        err('assets ausente ou vazio')
        assets = {}
    sectors = manifest.get('sectors')
    if not isinstance(sectors, list) or not sectors:
        err('sectors ausente ou vazio')
        sectors = []
    omitted = manifest.get('omitted_assets')
    if not isinstance(omitted, list) or not all(isinstance(x, str) for x in omitted):
        err('omitted_assets deve ser lista de textos')
        omitted = []

    for key in REQUIRED_ASSETS:
        if key not in assets:
            err(f'asset obrigatorio ausente: {key}')
    staging = _obj(_obj(production_contract).get('staging'))
    if 'urban_slice' in staging and 'urban_slice' not in assets:
        err('contrato declara staging.urban_slice mas a release nao emite assets.urban_slice')
    # Veiculo: presente xor omitido declarado, nunca os dois nem nenhum.
    if 'vehicle' in assets and 'vehicle' in omitted:
        err('vehicle esta em assets e em omitted_assets ao mesmo tempo')
    if 'vehicle' not in assets and 'vehicle' not in omitted:
        err('vehicle ausente sem declaracao em omitted_assets')
    if 'vehicle' in omitted:
        raw_limitations = manifest.get('limitations')
        limitations = ' '.join(str(x) for x in raw_limitations) \
            if isinstance(raw_limitations, list) else ''
        if 'nibus' not in limitations:  # onibus/ônibus, sem depender de acento
            err('vehicle omitido sem limitacao declarada no manifesto')
        else:
            warn('vehicle omitido e declarado (pacote sem onibus)')
    for key in omitted:
        if key in assets:
            err(f'asset omitido tambem presente: {key}')

    seen_ids, seen_urls = {}, {}
    checked = {}
    glb_measured = {}

    def check_entry(kind, key, entry, formato=None):
        label = f'{kind}:{key}'
        if not isinstance(entry, dict):
            err(f'{label}: entrada nao e objeto')
            return None
        entry_id, url = entry.get('id'), entry.get('url')
        sha, size = entry.get('sha256'), entry.get('bytes')
        if not entry_id or not isinstance(entry_id, str):
            err(f'{label}: id ausente')
        elif entry_id in seen_ids:
            err(f'{label}: id duplicado com {seen_ids[entry_id]}')
        else:
            seen_ids[entry_id] = label
        if not isinstance(url, str) or '..' in url.split('/'):
            err(f'{label}: url invalida {url!r}')
            return None
        prefix = f'/world/releases/{release}/'
        if not url.startswith(prefix) or '/' in url[len(prefix):]:
            err(f'{label}: url fora da release declarada: {url}')
            return None
        if url in seen_urls:
            err(f'{label}: url duplicada com {seen_urls[url]}')
        seen_urls[url] = label
        if formato and not url.lower().endswith('.' + formato):
            err(f'{label}: url deveria terminar em .{formato}: {url}')
            return None
        if not SHA_RE.match(str(sha or '')):
            err(f'{label}: sha256 invalido')
        if not _is_int(size) or size <= 0:
            err(f'{label}: bytes invalido {size!r}')
        path = public_root / url.lstrip('/')
        if not path.is_file():
            err(f'{label}: arquivo ausente no disco: {url} '
                '(pacote incompleto neste clone; gerar/obter a release '
                'inteira, ver docs/RUNTIME_PACKAGE.md)')
            return None
        payload = path.read_bytes()
        try:
            is_pointer = read_lfs_pointer(path) is not None
        except ValueError:
            is_pointer = True  # ponteiro malformado também não é asset
        if is_pointer:
            err(f'{label}: arquivo e ponteiro Git LFS, nao asset '
                'materializado (materializar com git lfs pull seletivo '
                'ou regenerar o pacote, ver docs/RUNTIME_PACKAGE.md)')
            return None
        if _is_int(size) and len(payload) != size:
            err(f'{label}: bytes manifesto={size} disco={len(payload)}')
        digest = hashlib.sha256(payload).hexdigest()
        if sha != digest:
            err(f'{label}: sha256 manifesto={sha} disco={digest}')
        checked[url] = payload
        if url.lower().endswith('.json'):
            try:
                return carregar_json_estrito(payload)
            except (UnicodeDecodeError, ValueError) as exc:
                err(f'{label}: JSON invalido ({exc})')
                return None
        if url.lower().endswith('.glb'):
            measured = _glb_stats(payload)
            if measured is None:
                err(f'{label}: GLB ilegivel (cabecalho, chunk JSON ou '
                    'primitivas/accessors invalidos)')
            else:
                glb_measured[url] = measured
            return None
        warn(f'{label}: extensao nao conferida alem de bytes/sha')
        return None

    def check_budget(label, entry, role):
        """Recalcula budget.over a partir dos limites declarados e reprova
        limite inflado: o manifesto nao pode afrouxar o proprio teto."""
        stats = _obj(entry.get('stats'))
        budget = _obj(stats.get('budget'))
        limits, over = _obj(budget.get('limits')), budget.get('over')
        ceiling = BUDGET_CEILINGS.get(role)
        if ceiling is None:
            err(f'{label}: papel sem teto de orcamento conhecido: {role!r}')
            ceiling = {}
        for name, cap in ceiling.items():
            if not _is_int(limits.get(name)) or limits[name] < 0:
                err(f'{label}: budget.limits.{name} ausente ou invalido')
            elif limits[name] > cap:
                err(f'{label}: budget.limits.{name}={limits[name]} acima '
                    f'do teto do papel {role} ({cap})')
        measured = {'bytes': entry.get('bytes'),
                    'triangles': stats.get('triangles'),
                    'draw_calls': stats.get('draw_calls')}
        for name, value in measured.items():
            if not _is_int(value) or value < 0:
                err(f'{label}: stats.{name} invalido: {value!r}')
        expected_over = sorted(
            name for name, value in measured.items()
            if _is_int(value) and _is_int(limits.get(name))
            and value > limits[name])
        if over is not None and not (isinstance(over, list)
                                     and all(isinstance(x, str) for x in over)
                                     and sorted(over) == expected_over):
            err(f'{label}: budget.over={over!r} recalculado={expected_over}')
        # ok só vale booleano exato: "false"/1 são truthy e declarariam
        # orçamento são sem ser (mesma régua de gates.passed acima).
        if budget.get('ok') is not None \
                and budget['ok'] is not (not expected_over):
            err(f'{label}: budget.ok inconsistente com os limites')
        return expected_over

    def check_glb_stats(label, entry):
        """Stats declarados têm de ser os medidos no GLB em disco."""
        measured = glb_measured.get(entry.get('url'))
        if measured is None:
            return  # ausência/ilegível já reprovou em check_entry
        stats = _obj(entry.get('stats'))
        for field in ('triangles', 'draw_calls'):
            declared = stats.get(field)
            if _is_int(declared) and declared != measured[field]:
                err(f'{label}: stats.{field} declarado={declared} '
                    f'GLB={measured[field]} (orcamento se mede no '
                    'arquivo, nao se declara no manifesto)')

    parsed = {}
    for key in sorted(assets):
        parsed[key] = check_entry('asset', key, assets[key],
                                  ASSET_FORMATS.get(key))
    for key, formato in ASSET_FORMATS.items():
        if formato == 'json' and key in assets \
                and not isinstance(parsed.get(key), dict):
            err(f'asset {key} deveria ser objeto JSON conferivel')

    slice_doc = parsed.get('urban_slice')
    if isinstance(slice_doc, dict):
        slice_source = _obj(slice_doc.get('source')).get('sha256')
        if slice_source != source.get('sha256'):
            err('urban_slice.source.sha256 difere da fonte da release '
                f'({slice_source} != {source.get("sha256")})')
        status = slice_doc.get('status')
        if status and status != 'playable':
            warn(f'urban_slice status={status} (validacao de assets nao aprova gameplay)')
    surfaces = parsed.get('surfaces')
    if isinstance(surfaces, dict) and surfaces.get('coordinates') != 'X,Z,-Y':
        err(f"surfaces.coordinates esperado 'X,Z,-Y', veio {surfaces.get('coordinates')!r}")
    vehicle = assets.get('vehicle')
    if isinstance(vehicle, dict):
        for field in ('source', 'dimensions', 'provenance'):
            if not vehicle.get(field):
                err(f'vehicle sem {field} no manifesto')

    over_budget = []
    total_bytes = total_triangles = total_calls = 0
    for sector in sectors:
        key = sector.get('id', '?') if isinstance(sector, dict) else '?'
        check_entry('sector', key, sector, 'glb')
        if not isinstance(sector, dict):
            continue
        role = sector.get('role')
        if role not in KNOWN_ROLES:
            err(f'sector:{key}: role desconhecido {role!r}')
        always = sector.get('always_loaded')
        if role in RESIDENT_ROLES and always is not True:
            err(f'sector:{key}: papel residente {role} sem always_loaded')
        if role in KNOWN_ROLES - RESIDENT_ROLES and always is not False:
            err(f'sector:{key}: papel streamavel {role} marcado always_loaded')
        stats = _obj(sector.get('stats'))
        check_glb_stats(f'sector:{key}', sector)
        if check_budget(f'sector:{key}', sector, role):
            over_budget.append(key)
        total_bytes += _int_or_zero(sector.get('bytes'))
        total_triangles += _int_or_zero(stats.get('triangles'))
        total_calls += _int_or_zero(stats.get('draw_calls'))

    # Malha autoral do corredor: candidata versionada na release. O
    # validador confere o dado integral e cada setor GLB; aprovar a
    # candidata (approved/status/terrain_review) reprova aqui, nao passa.
    authored = assets.get('authored_streets')
    authored_over = []
    authored_totals = {'count': 0, 'bytes': 0, 'triangles': 0,
                       'draw_calls': 0, 'over_budget': []}
    if isinstance(authored, dict):
        if authored.get('schema') != AUTHORED_SCHEMA:
            err(f"authored_streets.schema esperado {AUTHORED_SCHEMA!r}, "
                f"veio {authored.get('schema')!r}")
        if authored.get('approved') is not False:
            err('authored_streets.approved deve ser false (candidata)')
        if authored.get('status') != 'candidate':
            err(f"authored_streets.status esperado 'candidate', "
                f"veio {authored.get('status')!r}")
        if authored.get('slice_status') != 'terrain_review':
            err('authored_streets.slice_status deve seguir terrain_review, '
                f"veio {authored.get('slice_status')!r}")
        authored_source = _obj(authored.get('source'))
        if not SHA_RE.match(str(authored_source.get('sha256', ''))):
            err('authored_streets.source.sha256 ausente ou invalido')
        elif authored_source['sha256'] != authored.get('sha256'):
            err('authored_streets.source.sha256 difere do sha do asset '
                f"({authored_source['sha256']} != {authored.get('sha256')})")
        if not authored_source.get('file'):
            err('authored_streets.source.file ausente (proveniencia)')
        provenance_inputs = _obj(authored.get('provenance')).get('inputs')
        if not isinstance(provenance_inputs, list) or not provenance_inputs:
            err('authored_streets.provenance.inputs ausente')
        else:
            for entry in provenance_inputs:
                if not isinstance(entry, dict) or not entry.get('path') \
                        or not SHA_RE.match(str(entry.get('sha256', ''))):
                    err(f'authored_streets.provenance.inputs invalido: {entry!r}')
        authored_doc = parsed.get('authored_streets')
        if not isinstance(authored_doc, dict):
            err('authored_streets: dado integral nao e objeto JSON')
        else:
            if authored_doc.get('schema') != AUTHORED_SCHEMA:
                err('authored_streets: schema do dado difere do manifesto')
            if authored_doc.get('approved') is not False \
                    or authored_doc.get('status') != 'candidate' \
                    or authored_doc.get('slice_status') != 'terrain_review':
                err('authored_streets: dado fora de candidate/approved=false/'
                    'terrain_review')
            # passed só vale como true booleano (mesma régua do runtime
            # JS, gates.passed !== true reprova): "false"/1/lista são
            # truthy em Python e aprovariam gate reprovado.
            if _obj(authored_doc.get('gates')).get('passed') is not True:
                err('authored_streets: gates do gerador reprovados no dado')
            if authored.get('doc_id') != authored_doc.get('id'):
                err('authored_streets.doc_id difere do id do dado '
                    f"({authored.get('doc_id')!r} != {authored_doc.get('id')!r})")
        authored_stats = _obj(authored.get('stats'))
        authored_sectors = authored.get('sectors')
        if not isinstance(authored_sectors, list) or not authored_sectors:
            err('authored_streets.sectors ausente ou vazio (visual setorizado)')
            authored_sectors = []
        for sector in authored_sectors:
            key = sector.get('id', '?') if isinstance(sector, dict) else '?'
            check_entry('authored-sector', key, sector, 'glb')
            if not isinstance(sector, dict):
                continue
            if sector.get('role') != 'authored-streets-cell':
                err(f"authored-sector:{key}: role inesperado "
                    f"{sector.get('role')!r}")
            if sector.get('always_loaded') is not False:
                err(f'authored-sector:{key}: candidata opt-in nao pode ser '
                    'always_loaded')
            check_glb_stats(f'authored-sector:{key}', sector)
            if check_budget(f'authored-sector:{key}', sector,
                            'authored-streets-cell'):
                authored_over.append(key)
            stats = _obj(sector.get('stats'))
            authored_totals['count'] += 1
            authored_totals['bytes'] += _int_or_zero(sector.get('bytes'))
            authored_totals['triangles'] += _int_or_zero(stats.get('triangles'))
            authored_totals['draw_calls'] += _int_or_zero(stats.get('draw_calls'))
        authored_totals['over_budget'] = sorted(authored_over)
        expected_triangles = sum(
            _int_or_zero(authored_stats.get(field))
            for field in ('visual_triangles', 'decal_triangles'))
        if authored_totals['triangles'] != expected_triangles:
            err('authored_streets: triangulos dos setores '
                f"{authored_totals['triangles']} != visual+decal declarado "
                f'{expected_triangles} (perda ou duplicacao na setorizacao)')
        warn('authored_streets candidata (approved=false, terrain_review) '
             'empacotada; validacao de assets nao aprova gameplay')

    if over_budget:
        msg = f'setores acima do orcamento: {", ".join(sorted(over_budget))}'
        if strict_budget:
            err(msg)
        else:
            warn(msg)
    if authored_over:
        msg = ('setores autorais acima do orcamento: '
               f'{", ".join(sorted(authored_over))}')
        if strict_budget:
            err(msg)
        else:
            warn(msg)

    inventory = _obj(manifest.get('inventory'))
    expected_inventory = {
        'sector_count': len(sectors),
        'sector_bytes': total_bytes,
        'sector_triangles': total_triangles,
        'sector_draw_calls': total_calls,
        'sectors_over_budget': sorted(over_budget),
    }
    for field, expected in expected_inventory.items():
        if field in inventory:
            actual = inventory[field]
            if field == 'sectors_over_budget' and isinstance(actual, list) \
                    and all(isinstance(x, str) for x in actual):
                actual = sorted(actual)
            # Contagem booleana não é contagem: True == 1 em Python e
            # aprovaria inventário fingido (mesma régua de _is_int).
            if field != 'sectors_over_budget' and not _is_int(actual):
                err(f'inventory.{field}={inventory[field]!r} recalculado={expected!r}')
            elif actual != expected:
                err(f'inventory.{field}={inventory[field]!r} recalculado={expected!r}')
        else:
            warn(f'inventory.{field} ausente')

    authored_inventory = inventory.get('authored_streets')
    if not isinstance(authored_inventory, dict):
        err('inventory.authored_streets ausente')
    else:
        expected_authored = {
            'sector_count': authored_totals['count'],
            'sector_bytes': authored_totals['bytes'],
            'sector_triangles': authored_totals['triangles'],
            'sector_draw_calls': authored_totals['draw_calls'],
            'sectors_over_budget': authored_totals['over_budget'],
        }
        for field, expected in expected_authored.items():
            actual = authored_inventory.get(field)
            if field == 'sectors_over_budget' and isinstance(actual, list) \
                    and all(isinstance(x, str) for x in actual):
                actual = sorted(actual)
            if field != 'sectors_over_budget' and not _is_int(actual):
                err(f'inventory.authored_streets.{field}={actual!r} '
                    f'recalculado={expected!r}')
            elif actual != expected:
                err(f'inventory.authored_streets.{field}={actual!r} '
                    f'recalculado={expected!r}')
        if authored_inventory.get('source_sha256') != \
                _obj(authored).get('sha256'):
            err('inventory.authored_streets.source_sha256 difere do asset')

    release_dir = public_root / 'world' / 'releases' / release
    release_manifest = release_dir / 'manifest.json'
    if release_manifest.is_file():
        try:
            twin = carregar_json_estrito(release_manifest.read_text(encoding='utf-8'))
            if twin != manifest:
                err('manifest.json da release difere do runtime.json publicado')
        except (UnicodeDecodeError, ValueError) as exc:
            err(f'manifest.json da release invalido ({exc})')
    else:
        warn('release sem manifest.json gemeo do runtime.json')
    if release_dir.is_dir():
        for path in sorted(release_dir.iterdir()):
            if path.is_file() and path.name != 'manifest.json':
                url = f'/world/releases/{release}/{path.name}'
                if url not in seen_urls:
                    warn(f'arquivo na release sem referencia no manifesto: {path.name}')

    return {
        'ok': not errors,
        'schema': manifest.get('schema'),
        'release': release,
        'area_id': manifest.get('area_id'),
        'errors': errors,
        'warnings': warnings,
        'assets': {key: {'id': _obj(assets[key]).get('id'),
                         'url': _obj(assets[key]).get('url'),
                         'bytes': _obj(assets[key]).get('bytes')}
                   for key in sorted(assets)},
        'omitted_assets': omitted,
        'sectors': {'count': len(sectors), 'bytes': total_bytes,
                    'triangles': total_triangles, 'draw_calls': total_calls,
                    'over_budget': sorted(over_budget)},
        'authored_streets': authored_totals,
        'files_checked': len(checked),
    }


def require_valid_release(manifest, public_root, production_bytes=None,
                          production_contract=None, strict_budget=False):
    """Gate de publicacao: retorna o relatorio ou levanta ValueError.

    Quem chama (package_world) so publica o runtime.json depois desta
    chamada passar; se reprovar, o pacote anterior continua utilizavel
    e a release quebrada fica sem ser apontada pelo manifesto vigente.
    Avisos (ex.: setor acima do orcamento sem --strict-budget, onibus
    omitido declarado, terrain_review) nao bloqueiam, mas voltam no
    relatorio para quem publica declarar.
    """
    report = validate_release(manifest, public_root, production_bytes,
                              production_contract, strict_budget)
    if not report['ok']:
        raise ValueError(
            'Release reprovada pelo validador de assets, publicacao '
            'abortada: ' + '; '.join(report['errors']))
    return report


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', default='.')
    parser.add_argument('--manifest',
                        default='prototypes/threejs-water-lab/public/world/runtime.json')
    parser.add_argument('--production',
                        default='world/areas/mvp-centro-lacerda/production.json')
    parser.add_argument('--strict-budget', action='store_true')
    args = parser.parse_args(argv)
    root = Path(args.root)
    manifest_path = root / args.manifest
    try:
        manifest = carregar_json_estrito(manifest_path.read_text(encoding='utf-8'))
    except (OSError, UnicodeDecodeError, ValueError) as exc:
        if not manifest_path.is_file():
            # Clone limpo: runtime.json + releases/ sao gitignored e
            # gerados; ausencia e o estado esperado, nao corrupcao.
            errors = [
                f'pacote de runtime ausente neste clone: {args.manifest} '
                'nao existe (runtime.json e releases/ sao gitignored e '
                'gerados, nao vem do clone); gerar com '
                'tools/runtime/package_world.py a partir do staging '
                'completo ou obter o artefato publicado — receita, '
                'hashes e opcoes em docs/RUNTIME_PACKAGE.md']
        else:
            errors = [f'manifesto ilegivel: {exc}']
        print(json.dumps({'ok': False, 'errors': errors},
                         ensure_ascii=False))
        return 1
    # public/world/runtime.json -> public/
    public_root = manifest_path.resolve().parents[1]
    production_path = root / args.production
    production_bytes = production_contract = None
    if production_path.is_file():
        production_bytes = production_path.read_bytes()
        try:
            production_contract = carregar_json_estrito(production_bytes)
        except (UnicodeDecodeError, ValueError):
            production_contract = None
    report = validate_release(manifest, public_root, production_bytes,
                              production_contract, args.strict_budget)
    print(json.dumps(report, ensure_ascii=False, indent=1))
    return 0 if report['ok'] else 1


if __name__ == '__main__':
    sys.exit(main())
