import hashlib
import json
import struct
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tools.runtime.package_world import atomic
from tools.runtime.validate_release_assets import require_valid_release, validate_release

RELEASE = 'a' * 20
SOURCE_SHA = 'b' * 64


def glb(payload=b'{}'):
    doc = payload + b' ' * (-len(payload) % 4)
    body = struct.pack('<II', len(doc), 0x4E4F534A) + doc
    body += struct.pack('<II', 0, 0x004E4942)
    return struct.pack('<III', 0x46546C67, 2, 12 + len(body)) + body


def glb_com_stats(triangles, draw_calls):
    # GLB cujo medido (primitivas, count//3) é exatamente o declarado:
    # stats do manifesto se conferem no arquivo, não se declaram.
    primitives = [{'attributes': {'POSITION': 0}, 'indices': 1}]
    primitives += [{'attributes': {'POSITION': 0}, 'indices': 2}] \
        * (draw_calls - 1)
    doc = {'asset': {'version': '2.0'},
           'meshes': [{'primitives': primitives}],
           'accessors': [{'count': 3, 'componentType': 5126,
                          'type': 'VEC3'},
                         {'count': triangles * 3, 'componentType': 5123,
                          'type': 'SCALAR'},
                         {'count': 0, 'componentType': 5123,
                          'type': 'SCALAR'}]}
    return glb(json.dumps(doc).encode())


class ReleaseFixture:
    def __init__(self, root):
        self.public = Path(root) / 'public'
        self.dir = self.public / 'world' / 'releases' / RELEASE
        self.dir.mkdir(parents=True)
        self.manifest = {
            'schema': 'boas/runtime-world-v1', 'release': RELEASE,
            'area_id': 'mvp-centro-lacerda',
            'source': {'sha256': SOURCE_SHA},
            'assets': {}, 'sectors': [], 'omitted_assets': ['vehicle'],
            'limitations': ['Pacote gerado com --sem-onibus: asset do onibus omitido.'],
            'inventory': {},
        }

    def emit(self, key, filename, payload, **extra):
        (self.dir / filename).write_bytes(payload)
        entry = {'id': key, 'url': f'/world/releases/{RELEASE}/{filename}',
                 'sha256': hashlib.sha256(payload).hexdigest(),
                 'bytes': len(payload), **extra}
        return entry

    def build(self):
        m = self.manifest
        m['assets']['urban_slice'] = self.emit(
            'urban-slice', 'urban_slice.json',
            json.dumps({'status': 'terrain_review',
                        'source': {'sha256': SOURCE_SHA}}).encode())
        m['assets']['surfaces'] = self.emit(
            'gameplay-surfaces', 'surfaces.json',
            json.dumps({'coordinates': 'X,Z,-Y', 'meshes': []}).encode())
        for key in ('foundation', 'roads'):
            m['assets'][key] = self.emit(key, key + '.json', b'{}')
        sector = self.emit(
            'water-core', 'water-core.glb', glb_com_stats(10, 1),
            role='water-core',
            always_loaded=True,
            stats={'triangles': 10, 'draw_calls': 1,
                   'budget': {'limits': {'bytes': 8388608, 'triangles': 250000,
                                          'draw_calls': 300},
                              'over': [], 'ok': True}})
        m['sectors'] = [sector]
        authored_doc = {
            'schema': 'boas/authored-streets-v1', 'id': 'corredor-teste',
            'approved': False, 'status': 'candidate',
            'slice_status': 'terrain_review', 'gates': {'passed': True},
            'meshes': [], 'stats': {'triangles_visual_total': 12,
                                    'triangles_collision_total': 0}}
        authored_payload = json.dumps(authored_doc).encode()
        authored_sector = self.emit(
            'authored-cell-0-0', 'authored-cell-0-0.glb',
            glb_com_stats(12, 2),
            role='authored-streets-cell', always_loaded=False,
            stats={'triangles': 12, 'draw_calls': 2,
                   'budget': {'limits': {'bytes': 8388608,
                                          'triangles': 250000,
                                          'draw_calls': 300},
                              'over': [], 'ok': True}})
        m['assets']['authored_streets'] = self.emit(
            'authored-streets', 'authored_streets.json', authored_payload,
            schema='boas/authored-streets-v1', doc_id='corredor-teste',
            status='candidate', approved=False,
            slice_status='terrain_review',
            source={'file': 'world/authored-streets/corredor-teste.json',
                    'sha256': hashlib.sha256(authored_payload).hexdigest(),
                    'generated_by': 'tools/world/authored_streets.py'},
            provenance={'inputs': [{'key': 'road_graph', 'path': 'x.json',
                                    'sha256': 'e' * 64}]},
            stats={'visual_triangles': 10, 'collision_triangles': 0,
                   'decal_triangles': 2, 'draw_groups': 2},
            sectors=[authored_sector])
        m['inventory'] = {'sector_count': 1, 'sector_bytes': sector['bytes'],
                          'sector_triangles': 10, 'sector_draw_calls': 1,
                          'sectors_over_budget': [],
                          'authored_streets': {
                              'source_sha256':
                                  hashlib.sha256(authored_payload).hexdigest(),
                              'sector_count': 1,
                              'sector_bytes': authored_sector['bytes'],
                              'sector_triangles': 12,
                              'sector_draw_calls': 2,
                              'sectors_over_budget': []}}
        (self.dir / 'manifest.json').write_text(json.dumps(m), encoding='utf-8')
        return m


class ValidateReleaseAssetsTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.fx = ReleaseFixture(self.tmp.name)
        self.manifest = self.fx.build()

    def tearDown(self):
        self.tmp.cleanup()

    def validate(self, **kw):
        return validate_release(self.manifest, self.fx.public, **kw)

    def test_valid_release_sem_onibus_declarado(self):
        report = self.validate()
        self.assertTrue(report['ok'], report['errors'])
        self.assertEqual(report['files_checked'], 7)
        self.assertTrue(any('terrain_review' in w for w in report['warnings']))

    def test_gates_passed_truthy_nao_booleano_reprova(self):
        # "false"/1/lista são truthy: só true booleano aprova o gate
        # (mesma régua do runtime JS, gates.passed !== true).
        path = self.fx.dir / 'authored_streets.json'
        doc = json.loads(path.read_bytes())
        for valor in ('false', 'no', 1, ['x']):
            doc['gates']['passed'] = valor
            payload = json.dumps(doc).encode()
            path.write_bytes(payload)
            sha = hashlib.sha256(payload).hexdigest()
            asset = self.manifest['assets']['authored_streets']
            asset['sha256'] = sha
            asset['bytes'] = len(payload)
            asset['source']['sha256'] = sha
            self.manifest['inventory']['authored_streets']['source_sha256'] = sha
            (self.fx.dir / 'manifest.json').write_text(
                json.dumps(self.manifest), encoding='utf-8')
            report = self.validate()
            self.assertFalse(report['ok'], valor)
            self.assertTrue(any('gates do gerador' in e
                                for e in report['errors']), valor)

    def test_budget_ok_e_inventario_coagidos_reprovam(self):
        # "false"/1 são truthy e True == 1: sem régua de tipo, o gate
        # aprovava budget.ok fingido e contagem booleana no inventário.
        import copy
        mutacoes = [
            lambda m: m['sectors'][0]['stats']['budget'].update(ok='false'),
            lambda m: m['sectors'][0]['stats']['budget'].update(ok=1),
            lambda m: m['assets']['authored_streets']['sectors'][0]
            ['stats']['budget'].update(ok='false'),
            lambda m: m['inventory'].update(sector_count=True),
            lambda m: m['inventory'].update(sector_draw_calls=True),
            lambda m: m['inventory']['authored_streets'].update(
                sector_count=True),
        ]
        for mutacao in mutacoes:
            manifest = copy.deepcopy(self.manifest)
            mutacao(manifest)
            (self.fx.dir / 'manifest.json').write_text(
                json.dumps(manifest), encoding='utf-8')
            report = validate_release(manifest, self.fx.public)
            self.assertFalse(report['ok'], report)
        # Caminho válido inalterado.
        (self.fx.dir / 'manifest.json').write_text(
            json.dumps(self.manifest), encoding='utf-8')
        self.assertTrue(self.validate()['ok'])

    def test_sha_divergente_reprova(self):
        self.manifest['assets']['roads']['sha256'] = 'c' * 64
        report = self.validate()
        self.assertFalse(report['ok'])
        self.assertTrue(any('sha256' in e for e in report['errors']))

    def test_ponteiro_lfs_reprova(self):
        pointer = b'version https://git-lfs.github.com/spec/v1\noid sha256:x\n'
        entry = self.fx.emit('roads', 'roads.json', pointer)
        self.manifest['assets']['roads'] = entry
        report = self.validate()
        self.assertFalse(report['ok'])
        self.assertTrue(any('Git LFS' in e for e in report['errors']))

    def test_vehicle_ausente_sem_declaracao_reprova(self):
        self.manifest['omitted_assets'] = []
        report = self.validate()
        self.assertFalse(report['ok'])
        self.assertTrue(any('vehicle ausente' in e for e in report['errors']))

    def test_urban_slice_fonte_divergente_reprova(self):
        entry = self.fx.emit(
            'urban-slice', 'urban_slice.json',
            json.dumps({'source': {'sha256': 'd' * 64}}).encode())
        self.manifest['assets']['urban_slice'] = entry
        report = self.validate()
        self.assertFalse(report['ok'])
        self.assertTrue(any('urban_slice.source' in e for e in report['errors']))

    def test_url_fora_da_release_e_inventario_errado_reprovam(self):
        self.manifest['assets']['roads']['url'] = '/data/roads.json'
        self.manifest['inventory']['sector_count'] = 99
        report = self.validate()
        self.assertFalse(report['ok'])
        self.assertTrue(any('fora da release' in e for e in report['errors']))
        self.assertTrue(any('inventory.sector_count' in e for e in report['errors']))

    def test_over_budget_avisa_e_strict_reprova(self):
        sector = self.manifest['sectors'][0]
        payload = glb_com_stats(10, 301)
        (self.fx.dir / 'water-core.glb').write_bytes(payload)
        sector['sha256'] = hashlib.sha256(payload).hexdigest()
        sector['bytes'] = len(payload)
        self.manifest['inventory']['sector_bytes'] = len(payload)
        sector['stats']['draw_calls'] = 301
        sector['stats']['budget']['over'] = ['draw_calls']
        sector['stats']['budget']['ok'] = False
        self.manifest['inventory']['sector_draw_calls'] = 301
        self.manifest['inventory']['sectors_over_budget'] = ['water-core']
        (self.fx.dir / 'manifest.json').write_text(
            json.dumps(self.manifest), encoding='utf-8')
        self.assertTrue(self.validate()['ok'])
        self.assertFalse(self.validate(strict_budget=True)['ok'])

    def test_require_valid_release_aprova_e_devolve_relatorio(self):
        report = require_valid_release(self.manifest, self.fx.public)
        self.assertTrue(report['ok'])
        self.assertEqual(report['files_checked'], 7)
        self.assertTrue(report['warnings'])  # avisos declarados, sem bloquear

    def test_require_valid_release_reprova_levantando_com_motivo(self):
        self.manifest['assets']['roads']['sha256'] = 'c' * 64
        with self.assertRaises(ValueError) as ctx:
            require_valid_release(self.manifest, self.fx.public)
        self.assertIn('publicacao abortada', str(ctx.exception))
        self.assertIn('sha256', str(ctx.exception))

    def test_require_valid_release_strict_budget_reprova(self):
        sector = self.manifest['sectors'][0]
        payload = glb_com_stats(10, 301)
        (self.fx.dir / 'water-core.glb').write_bytes(payload)
        sector['sha256'] = hashlib.sha256(payload).hexdigest()
        sector['bytes'] = len(payload)
        self.manifest['inventory']['sector_bytes'] = len(payload)
        sector['stats']['draw_calls'] = 301
        sector['stats']['budget']['over'] = ['draw_calls']
        sector['stats']['budget']['ok'] = False
        self.manifest['inventory']['sector_draw_calls'] = 301
        self.manifest['inventory']['sectors_over_budget'] = ['water-core']
        (self.fx.dir / 'manifest.json').write_text(
            json.dumps(self.manifest), encoding='utf-8')
        # Sem strict: aviso declarado, publicacao segue.
        self.assertTrue(require_valid_release(self.manifest, self.fx.public)['ok'])
        with self.assertRaises(ValueError):
            require_valid_release(self.manifest, self.fx.public,
                                  strict_budget=True)

    def test_package_valida_antes_de_publicar_runtime(self):
        # Ordem no fonte: manifest gemeo -> validador -> runtime.json.
        # Se alguem inverter, release quebrada volta a so aparecer no boot.
        source = (Path(__file__).resolve().parents[1]
                  / 'tools/runtime/package_world.py').read_text(encoding='utf-8')
        gate = source.index('require_valid_release(')
        publish = source.index("atomic(public/'world/runtime.json'")
        self.assertLess(gate, publish)
        self.assertIn('--strict-budget', source)

    def test_atomic_nao_segue_symlink_tmp_plantado(self):
        # Nome temporário fixo pré-plantado como symlink: a escrita
        # sobrescrevia o alvo fora da release e o destino publicado
        # virava o próprio symlink (hash conferia pelo alvo).
        with tempfile.TemporaryDirectory() as root:
            release = Path(root) / 'release'
            release.mkdir()
            vitima = Path(root) / 'vitima.txt'
            vitima.write_bytes(b'original')
            try:
                (release / 'setor.glb.tmp').symlink_to(vitima)
            except OSError:
                self.skipTest('symlink sem permissão nesta plataforma')
            destino = release / 'setor.glb'
            atomic(destino, b'payload-setor')
            self.assertEqual(vitima.read_bytes(), b'original')
            self.assertFalse(destino.is_symlink())
            self.assertEqual(destino.read_bytes(), b'payload-setor')
            # Caminho são: republicar sobrescreve o regular exato.
            atomic(destino, b'payload-novo')
            self.assertEqual(destino.read_bytes(), b'payload-novo')

    def test_authored_aprovada_ou_sem_proveniencia_reprova(self):
        authored = self.manifest['assets']['authored_streets']
        authored['approved'] = True
        authored['source']['sha256'] = 'f' * 64
        report = self.validate()
        self.assertFalse(report['ok'])
        self.assertTrue(any('approved deve ser false' in e
                            for e in report['errors']))
        self.assertTrue(any('source.sha256 difere' in e
                            for e in report['errors']))

    def test_authored_ausente_reprova(self):
        del self.manifest['assets']['authored_streets']
        report = self.validate()
        self.assertFalse(report['ok'])
        self.assertTrue(any('asset obrigatorio ausente: authored_streets' in e
                            for e in report['errors']))

    def test_authored_setor_sha_e_triangulos_reprovam(self):
        sector = self.manifest['assets']['authored_streets']['sectors'][0]
        sector['sha256'] = 'c' * 64
        sector['stats']['triangles'] = 11
        self.manifest['inventory']['authored_streets']['sector_triangles'] = 11
        report = self.validate()
        self.assertFalse(report['ok'])
        self.assertTrue(any('authored-sector' in e and 'sha256' in e
                            for e in report['errors']))
        self.assertTrue(any('triangulos dos setores' in e
                            for e in report['errors']))

    def test_authored_over_budget_strict_e_limite_inflado_reprovam(self):
        sector = self.manifest['assets']['authored_streets']['sectors'][0]
        payload = glb_com_stats(12, 301)
        (self.fx.dir / 'authored-cell-0-0.glb').write_bytes(payload)
        sector['sha256'] = hashlib.sha256(payload).hexdigest()
        sector['bytes'] = len(payload)
        self.manifest['inventory']['authored_streets']['sector_bytes'] = \
            len(payload)
        sector['stats']['draw_calls'] = 301
        sector['stats']['budget']['over'] = ['draw_calls']
        sector['stats']['budget']['ok'] = False
        inventory = self.manifest['inventory']['authored_streets']
        inventory['sector_draw_calls'] = 301
        inventory['sectors_over_budget'] = ['authored-cell-0-0']
        (self.fx.dir / 'manifest.json').write_text(
            json.dumps(self.manifest), encoding='utf-8')
        self.assertTrue(self.validate()['ok'])
        self.assertFalse(self.validate(strict_budget=True)['ok'])
        sector['stats']['budget']['limits']['draw_calls'] = 10000
        sector['stats']['budget']['over'] = []
        sector['stats']['budget']['ok'] = True
        inventory['sectors_over_budget'] = []
        (self.fx.dir / 'manifest.json').write_text(
            json.dumps(self.manifest), encoding='utf-8')
        report = self.validate()
        self.assertFalse(report['ok'])
        self.assertTrue(any('acima do teto' in e for e in report['errors']))

    def test_extensao_trocada_nao_pula_conferencia_do_dado(self):
        # surfaces com coordenadas erradas renomeado .JSON/.bin passava
        # ok: a conferencia era pela extensao, sensivel a caixa.
        for filename in ('surfaces.JSON', 'surfaces.bin'):
            with self.subTest(filename=filename):
                payload = json.dumps({'coordinates': 'ERRADO'}).encode()
                (self.fx.dir / filename).write_bytes(payload)
                entry = self.manifest['assets']['surfaces']
                entry['url'] = f'/world/releases/{RELEASE}/{filename}'
                entry['sha256'] = hashlib.sha256(payload).hexdigest()
                entry['bytes'] = len(payload)
                (self.fx.dir / 'manifest.json').write_text(
                    json.dumps(self.manifest), encoding='utf-8')
                report = self.validate()
                self.assertFalse(report['ok'])
                self.assertTrue(any('surfaces' in e
                                    for e in report['errors']))

    def test_estrutura_aninhada_malformada_reprova_sem_levantar(self):
        # Contrato da funcao: nunca levanta por dado invalido.
        mutacoes = [
            lambda m: m.update(source='x'),
            lambda m: m.update(limitations=123),
            lambda m: m.update(inventory='sector_count'),
            lambda m: m['assets'].update(surfaces='x'),
            lambda m: m['sectors'][0].update(stats='x'),
            lambda m: m['sectors'][0].update(bytes='x'),
            lambda m: m['sectors'][0]['stats']['budget'].update(over=123),
            lambda m: m['assets']['authored_streets'].update(source='x'),
            lambda m: m['assets']['authored_streets']['stats'].update(
                visual_triangles='x'),
        ]
        import copy
        for mutacao in mutacoes:
            manifest = copy.deepcopy(self.manifest)
            mutacao(manifest)
            report = validate_release(manifest, self.fx.public)
            self.assertFalse(report['ok'], report)

    def test_stats_declarados_menores_que_o_glb_reprovam(self):
        # Sonda 18/12: setor com 400 primitivas de 300 mil triângulos
        # declarando triangles/draw_calls=0 (inventário idem) passava
        # ok até no --strict-budget; o orçamento lia o declarado.
        sector = self.manifest['sectors'][0]
        payload = glb_com_stats(120_000_000, 400)
        (self.fx.dir / 'water-core.glb').write_bytes(payload)
        sector['sha256'] = hashlib.sha256(payload).hexdigest()
        sector['bytes'] = len(payload)
        sector['stats'].update(triangles=0, draw_calls=0)
        self.manifest['inventory'].update(
            sector_bytes=len(payload), sector_triangles=0,
            sector_draw_calls=0)
        (self.fx.dir / 'manifest.json').write_text(
            json.dumps(self.manifest), encoding='utf-8')
        report = self.validate(strict_budget=True)
        self.assertFalse(report['ok'])
        self.assertTrue(any('stats.triangles declarado=0 GLB=120000000'
                            in e for e in report['errors']), report['errors'])
        self.assertTrue(any('stats.draw_calls declarado=0 GLB=400'
                            in e for e in report['errors']), report['errors'])

    def test_glb_com_chunk_json_ilegivel_reprova(self):
        # Cabeçalho são com JSON lixo passava: só magic/versão/length
        # eram conferidos, o chunk nunca era lido.
        sector = self.manifest['sectors'][0]
        payload = glb(b'nao-e-json')
        (self.fx.dir / 'water-core.glb').write_bytes(payload)
        sector['sha256'] = hashlib.sha256(payload).hexdigest()
        sector['bytes'] = len(payload)
        self.manifest['inventory']['sector_bytes'] = len(payload)
        (self.fx.dir / 'manifest.json').write_text(
            json.dumps(self.manifest), encoding='utf-8')
        report = self.validate()
        self.assertFalse(report['ok'])
        self.assertTrue(any('GLB ilegivel' in e
                            for e in report['errors']), report['errors'])

    def test_glb_sem_bin_ou_bin_truncado_reprova(self):
        # Sonda 18/12: _glb_stats só lia header+JSON — setor sem chunk
        # BIN, com BIN truncado/declarado além do arquivo ou menor que
        # buffers[0] media os triângulos no JSON e passava como são,
        # sem geometria para o runtime ler.
        doc = {'asset': {'version': '2.0'},
               'meshes': [{'primitives': [{'attributes': {'POSITION': 0},
                                           'indices': 1}]}],
               'accessors': [{'count': 3, 'componentType': 5126,
                              'type': 'VEC3'},
                             {'count': 30, 'componentType': 5123,
                              'type': 'SCALAR'}],
               'buffers': [{'byteLength': 100}],
               'bufferViews': [{'buffer': 0, 'byteLength': 100}]}
        raw = json.dumps(doc).encode()
        raw += b' ' * (-len(raw) % 4)

        def montar(chunks):
            body = b''.join(struct.pack('<II', len(c), k) + c
                            for c, k in chunks)
            return struct.pack('<III', 0x46546C67, 2, 12 + len(body)) + body

        json_chunk = (raw, 0x4E4F534A)
        truncado_body = struct.pack('<II', len(raw), 0x4E4F534A) + raw \
            + struct.pack('<II', 100, 0x004E4942)
        truncado = struct.pack('<III', 0x46546C67, 2,
                               12 + len(truncado_body)) + truncado_body
        variantes = {
            'sem BIN': montar([json_chunk]),
            'BIN vazio': montar([json_chunk, (b'', 0x004E4942)]),
            'BIN truncado': truncado,
            'extra apos BIN': montar([json_chunk,
                                      (b'\0' * 100, 0x004E4942),
                                      (b'lixo', 0x12345678)]),
        }
        sector = self.manifest['sectors'][0]
        for nome, payload in variantes.items():
            with self.subTest(nome=nome):
                (self.fx.dir / 'water-core.glb').write_bytes(payload)
                sector['sha256'] = hashlib.sha256(payload).hexdigest()
                sector['bytes'] = len(payload)
                self.manifest['inventory']['sector_bytes'] = len(payload)
                (self.fx.dir / 'manifest.json').write_text(
                    json.dumps(self.manifest), encoding='utf-8')
                report = self.validate()
                self.assertFalse(report['ok'], nome)
                self.assertTrue(any('GLB ilegivel' in e
                                    for e in report['errors']),
                                (nome, report['errors']))
        # Caminho são: BIN cobre buffers[0]/bufferView exatos.
        payload = montar([json_chunk, (b'\0' * 100, 0x004E4942)])
        (self.fx.dir / 'water-core.glb').write_bytes(payload)
        sector['sha256'] = hashlib.sha256(payload).hexdigest()
        sector['bytes'] = len(payload)
        self.manifest['inventory']['sector_bytes'] = len(payload)
        (self.fx.dir / 'manifest.json').write_text(
            json.dumps(self.manifest), encoding='utf-8')
        self.assertTrue(self.validate()['ok'], self.validate()['errors'])

    def test_glb_accessor_fora_da_bufferview_reprova(self):
        # Sonda 18/12: buffers/bufferViews sãos, mas accessor apontando
        # p/ view inexistente, byteOffset além da view, count estourando
        # o dado ou componentType/type inventados media os triângulos no
        # JSON e passava como GLB são — o loader quebrava no runtime.
        def doc_com(indices):
            return {'asset': {'version': '2.0'},
                    'meshes': [{'primitives': [
                        {'attributes': {'POSITION': 0}, 'indices': 1}]}],
                    'accessors': [
                        {'count': 3, 'bufferView': 0, 'componentType': 5126,
                         'type': 'VEC3'},
                        indices],
                    'buffers': [{'byteLength': 100}],
                    'bufferViews': [{'buffer': 0, 'byteLength': 100}]}

        def montar(doc):
            raw = json.dumps(doc).encode()
            raw += b' ' * (-len(raw) % 4)
            body = struct.pack('<II', len(raw), 0x4E4F534A) + raw \
                + struct.pack('<II', 100, 0x004E4942) + b'\0' * 100
            return struct.pack('<III', 0x46546C67, 2,
                               12 + len(body)) + body

        sao = {'count': 30, 'bufferView': 0, 'byteOffset': 36,
               'componentType': 5123, 'type': 'SCALAR'}
        variantes = {
            'bufferView inexistente': {**sao, 'bufferView': 999},
            'byteOffset alem da view': {**sao, 'byteOffset': 100000},
            'count estoura a view': {**sao, 'count': 300},
            'componentType inventado': {**sao, 'componentType': 9999},
            'type inventado': {**sao, 'type': 'QUATERNION'},
            'sem componentType': {k: v for k, v in sao.items()
                                  if k != 'componentType'},
        }
        sector = self.manifest['sectors'][0]
        for nome, indices in variantes.items():
            with self.subTest(nome=nome):
                payload = montar(doc_com(indices))
                (self.fx.dir / 'water-core.glb').write_bytes(payload)
                sector['sha256'] = hashlib.sha256(payload).hexdigest()
                sector['bytes'] = len(payload)
                self.manifest['inventory']['sector_bytes'] = len(payload)
                (self.fx.dir / 'manifest.json').write_text(
                    json.dumps(self.manifest), encoding='utf-8')
                report = self.validate()
                self.assertFalse(report['ok'], nome)
                self.assertTrue(any('GLB ilegivel' in e
                                    for e in report['errors']),
                                (nome, report['errors']))
        # Caminho são: intervalos exatos dentro da view (36 + 30*2 <= 100).
        payload = montar(doc_com(sao))
        (self.fx.dir / 'water-core.glb').write_bytes(payload)
        sector['sha256'] = hashlib.sha256(payload).hexdigest()
        sector['bytes'] = len(payload)
        self.manifest['inventory']['sector_bytes'] = len(payload)
        (self.fx.dir / 'manifest.json').write_text(
            json.dumps(self.manifest), encoding='utf-8')
        self.assertTrue(self.validate()['ok'], self.validate()['errors'])

    def test_staging_urban_slice_exige_asset(self):
        del self.manifest['assets']['urban_slice']
        report = self.validate(
            production_contract={'staging': {'urban_slice': 'x.json'}})
        self.assertFalse(report['ok'])
        self.assertTrue(any('staging.urban_slice' in e for e in report['errors']))


if __name__ == '__main__':
    unittest.main()
