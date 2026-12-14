import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tools.runtime.slice_provenance import provenance_errors, stamp_slice

SHA = 'a' * 64
CONTRACT = {'world_source': {
    'file': 'blender/fonte.blend', 'revision': 'R30B.30', 'sha256': SHA,
    'scene': 'SALVADOR | ESBOCO OFICIAL'}}


def slice_base():
    return {'schema': 'boas/urban-slice-v1', 'status': 'terrain_review'}


class StampTest(unittest.TestCase):
    def test_carimba_fonte_completa(self):
        config = stamp_slice(slice_base(), CONTRACT['world_source'],
                             'automation/blender/urban_slice_apply.py')
        self.assertEqual(config['source']['sha256'], SHA)
        self.assertEqual(config['source']['revision'], 'R30B.30')
        self.assertEqual(provenance_errors(config, CONTRACT), [])

    def test_recusa_carimbo_parcial_ou_sha_malformado(self):
        with self.assertRaises(ValueError):
            stamp_slice(slice_base(), {'file': 'x.blend', 'revision': 'R1'},
                        'exportador.py')
        with self.assertRaises(ValueError):
            stamp_slice(slice_base(),
                        {'file': 'x.blend', 'revision': 'R1', 'sha256': 'abc'},
                        'exportador.py')
        with self.assertRaises(ValueError):
            stamp_slice(slice_base(), CONTRACT['world_source'], '')


class ProvenanceErrorsTest(unittest.TestCase):
    def test_slice_atual_sem_source_reprova(self):
        errors = provenance_errors(slice_base(), CONTRACT)
        self.assertTrue(any('source ausente' in e for e in errors))

    def test_fonte_r30c_contra_producao_r30b_reprova(self):
        # O caso real: superfícies da cadeia R30C, produção R30B.30.
        config = stamp_slice(
            slice_base(),
            {'file': 'blender/r30c5.blend', 'revision': 'R30C.5',
             'sha256': 'b' * 64},
            'automation/blender/urban_terrain_partition.py')
        errors = provenance_errors(config, CONTRACT)
        self.assertEqual(len([e for e in errors if '!=' in e]), 3)

    def test_sem_exporter_reprova(self):
        config = slice_base()
        config['source'] = dict(CONTRACT['world_source'])
        errors = provenance_errors(config, CONTRACT)
        self.assertTrue(any('exporter' in e for e in errors))


if __name__ == '__main__':
    unittest.main()
