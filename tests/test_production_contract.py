"""Gate do contrato de produção: número absurdo não entra no pacote.

O schema de production.json não valida o interior de streaming/render;
``load_contract`` é o único gate antes de package_world setorizar por
``cell_m`` e gravar o contrato no pacote. NaN/Infinity/bool/fracionário
passavam nas comparações antigas (sonda 17/12).
"""
import copy
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tools.runtime import production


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

    def test_max_fps_absurdo_reprova_nomeado(self):
        for valor in (float('nan'), float('inf'), '30', True, 0, -1, 1e308):
            with self.subTest(valor=valor):
                with self.assertRaises(ValueError):
                    self.carregar(lambda d, v=valor:
                                  d['runtime']['render'].__setitem__('max_fps', v))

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


if __name__ == '__main__':
    unittest.main()
