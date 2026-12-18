"""Gate do contrato de produção: número absurdo não entra no pacote.

O schema de production.json não valida o interior de streaming/render;
``load_contract`` é o único gate antes de package_world setorizar por
``cell_m`` e gravar o contrato no pacote. NaN/Infinity/bool/fracionário
passavam nas comparações antigas (sonda 17/12).
"""
import ast
import copy
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tools.runtime import production
from tools.runtime import package_world


class LoadContractTest(unittest.TestCase):
    def setUp(self):
        self.base = json.loads(
            production.CONTRACT.read_text(encoding='utf-8'))
        self.original = production.CONTRACT
        self.tmp = tempfile.TemporaryDirectory()
        production.CONTRACT = Path(self.tmp.name) / 'production.json'

    def tearDown(self):
        production.CONTRACT = self.original
        self.tmp.cleanup()

    def carregar(self, mutacao=None, texto=None):
        if texto is None:
            data = copy.deepcopy(self.base)
            if mutacao:
                mutacao(data)
            texto = json.dumps(data)
        production.CONTRACT.write_text(texto, encoding='utf-8')
        return production.load_contract()

    def test_contrato_vigente_aceito(self):
        data = self.carregar()
        self.assertEqual(data['runtime']['streaming']['cell_m'], 256)
        self.assertEqual(data['runtime']['render']['max_fps'], 30)
        self.assertEqual(data['runtime']['render']['max_pixel_ratio'], 1.25)

    def test_max_fps_absurdo_reprova_nomeado(self):
        for valor in (float('nan'), float('inf'), '30', True, 0, -1, 1e308):
            with self.subTest(valor=valor):
                with self.assertRaises(ValueError):
                    self.carregar(lambda d, v=valor:
                                  d['runtime']['render'].__setitem__('max_fps', v))

    def test_max_pixel_ratio_absurdo_reprova_nomeado(self):
        # Vai direto ao setPixelRatio: texto/ausente vira NaN, absurdo
        # anula o teto. Teto 4 espelha TETO_PIXEL_RATIO_MAX do runtime.
        for valor in (float('nan'), float('inf'), '1.25', True, 0, -1,
                      4.5, 9999, 1e308, None):
            with self.subTest(valor=valor):
                with self.assertRaises(ValueError):
                    self.carregar(lambda d, v=valor: d['runtime']['render']
                                  .__setitem__('max_pixel_ratio', v))
        with self.assertRaises(ValueError):
            self.carregar(lambda d: d['runtime']['render']
                          .pop('max_pixel_ratio'))
        data = self.carregar(lambda d: d['runtime']['render']
                             .__setitem__('max_pixel_ratio', 4))
        self.assertEqual(data['runtime']['render']['max_pixel_ratio'], 4)

    def test_public_root_fora_da_pasta_servida_reprova_nomeado(self):
        # package_world grava release + world/runtime.json sob
        # public_root e valida contra a mesma pasta: '.'/'docs' gerava
        # pacote verde fora da raiz que o Vite serve, invisível ao boot.
        for valor in (None, '', '.', 'docs', 'README.md',
                      'prototypes/threejs-water-lab',
                      '../fora', '/tmp/public'):
            with self.subTest(valor=valor):
                with self.assertRaisesRegex(ValueError, 'public_root'):
                    self.carregar(lambda d, v=valor: d['runtime']
                                  .__setitem__('public_root', v))
        with self.assertRaisesRegex(ValueError, 'public_root'):
            self.carregar(lambda d: d['runtime'].pop('public_root'))
        # Forma normalizada do mesmo caminho segue aceita exata.
        data = self.carregar(lambda d: d['runtime'].__setitem__(
            'public_root', './prototypes/threejs-water-lab/public/'))
        self.assertEqual(data['runtime']['public_root'],
                         './prototypes/threejs-water-lab/public/')

    def test_streaming_absurdo_reprova_nomeado(self):
        casos = [
            lambda d: d['runtime']['streaming'].__setitem__('cell_m', float('inf')),
            lambda d: d['runtime']['streaming'].__setitem__('cell_m', 1e308),
            lambda d: d['runtime']['streaming'].__setitem__('cell_m', '256'),
            lambda d: d['runtime']['streaming'].update(
                load_radius_m=1e308, unload_radius_m=1.5e308),
            lambda d: d['runtime']['streaming'].__setitem__('concurrency', 2.5),
            lambda d: d['runtime']['streaming'].__setitem__('concurrency', True),
            lambda d: d['runtime']['streaming'].__setitem__('concurrency', 9),
        ]
        for mutacao in casos:
            with self.assertRaises(ValueError):
                self.carregar(mutacao)

    def test_estrutura_malformada_reprova_sem_keyerror(self):
        casos = [
            lambda d: d['runtime'].pop('streaming'),
            lambda d: d.__setitem__('staging', ['x']),
            lambda d: d['coordinates'].__setitem__('meters_per_unit', True),
            lambda d: d['world_source'].__setitem__('sha256', 123),
            lambda d: d['world_source'].__setitem__('file', 123),
            lambda d: d['world_source'].__setitem__('scene', 123),
        ]
        for mutacao in casos:
            with self.assertRaises(ValueError):
                self.carregar(mutacao)

    def test_chave_duplicada_reprova(self):
        texto = json.dumps(self.base).replace(
            '"max_fps": 30', '"max_fps": 30, "max_fps": 9999')
        with self.assertRaises(ValueError):
            self.carregar(texto=texto)


class ReleaseAmarraModulosDeConteudoTest(unittest.TestCase):
    def test_todo_import_local_classificado_no_id_da_release(self):
        # glb_resources (poda do setor) e vehicle_staging
        # (proveniência no manifesto) moldavam o conteúdo gravado
        # sem entrar no hash da release: mudar qualquer um
        # republicava conteúdo novo sob o id antigo. Todo módulo
        # local importado pelo empacotador ou está em
        # PACKAGER_CONTENT_MODULES (hash no id) ou é gate/parse/
        # caminho declarado aqui; import novo sem classificação
        # reprova em vez de escapar em silêncio.
        fonte = Path(package_world.__file__).read_text(encoding='utf-8')
        importados = {
            no.module.rsplit('.', 1)[1] + '.py'
            for no in ast.walk(ast.parse(fonte))
            if isinstance(no, ast.ImportFrom) and no.module
            and no.module.startswith('tools.runtime.')}
        gate_parse_caminho = {
            'validate_release_assets.py', 'lfs_pointer.py',
            'json_estrito.py', 'production.py'}
        self.assertEqual(
            importados,
            set(package_world.PACKAGER_CONTENT_MODULES)
            | gate_parse_caminho)
        self.assertIn('glb_resources.py',
                      package_world.PACKAGER_CONTENT_MODULES)
        self.assertIn('vehicle_staging.py',
                      package_world.PACKAGER_CONTENT_MODULES)
        # A constante é a que o main hasheia, não declaração morta.
        self.assertGreaterEqual(
            fonte.count('PACKAGER_CONTENT_MODULES'), 2)
        for nome in package_world.PACKAGER_CONTENT_MODULES:
            self.assertTrue(
                (Path(package_world.__file__).parent / nome).is_file(),
                nome)


if __name__ == '__main__':
    unittest.main()
