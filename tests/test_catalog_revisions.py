import importlib.util, tempfile, unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location(
    'catalog_revisions',
    Path(__file__).resolve().parents[1] / 'tools/blendmcp/catalog_revisions.py')
mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)

class TestDigest(unittest.TestCase):
    def test_ponteiro_lfs_usa_oid_nao_hash_do_ponteiro(self):
        oid = 'a' * 64
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / 'x.blend'
            p.write_bytes(f'version https://git-lfs.github.com/spec/v1\n'
                          f'oid sha256:{oid}\nsize 123\n'.encode())
            self.assertEqual(mod.digest(p), oid)
    def test_arquivo_real_hasheia_bytes(self):
        import hashlib
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / 'x.blend'; p.write_bytes(b'BLENDER')
            self.assertEqual(mod.digest(p), hashlib.sha256(b'BLENDER').hexdigest())
    def test_doc_duplicado_nan_e_raiz_lista_reprovam(self):
        # Chave duplicada fazia a última vencer: "approved":false,true
        # promovia a candidata e dois "world_source" trocavam a fonte
        # de produção em silêncio; raiz lista crashava com AttributeError.
        casos = [
            '{"revisions":[{"file":"blender/x.blend",'
            '"approved":false,"approved":true}]}',
            '{"world_source":{"file":"blender/a.blend"},'
            '"world_source":{"file":"blender/b.blend"}}',
            '{"revisions":[{"file":"blender/x.blend","sha256":NaN}]}',
            '[]',
        ]
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / 'doc.json'
            for texto in casos:
                p.write_text(texto, encoding='utf8')
                with self.assertRaises(SystemExit):
                    mod.carregar_doc_objeto(p, 'Documento')
            p.write_text('{"revisions":[]}', encoding='utf8')
            self.assertEqual(mod.carregar_doc_objeto(p, 'Documento'),
                             {'revisions': []})
    def test_catalogo_prior_forma_invalida_reprova(self):
        validos = {'revisions': [{'file': 'blender/x.blend',
                                  'approved': False, 'notes': None}],
                   'authoring_source': {'file': 'blender/x.blend'}}
        self.assertIs(mod.validar_catalogo_prior(validos), validos)
        for prior in (
                {'revisions': [{'file': 'blender/x.blend',
                                'approved': 'false'}]},
                {'revisions': [{'file': 'blender/x.blend'},
                               {'file': 'blender/x.blend'}]},
                {'revisions': 'blender/x.blend'},
                {'revisions': [{'approved': False}]},
                {'authoring_source': 'blender/x.blend'}):
            with self.assertRaises(SystemExit):
                mod.validar_catalogo_prior(prior)
    def test_fonte_producao_e_pai_relatorio_validam_forma(self):
        contrato = {'world_source': {'file': 'blender/p.blend',
                                     'sha256': 'a' * 64, 'scene': 'S'}}
        self.assertEqual(mod.fonte_producao(contrato)['file'],
                         'blender/p.blend')
        for contrato in ({}, {'world_source': 'blender/p.blend'},
                         {'world_source': {'file': 'blender/p.blend'}}):
            with self.assertRaises(SystemExit):
                mod.fonte_producao(contrato)
        relatorio = {'source_before': {'file': 'blender/a.blend'},
                     'source_after': {'file': 'blender/b.blend',
                                      'sha256': 'b' * 64}}
        self.assertEqual(mod.pai_do_relatorio(relatorio, True),
                         'blender/a.blend')
        for relatorio in ({}, {'source_before': {'file': 123}},
                          {'source_before': {'file': 'blender/a.blend'}}):
            with self.assertRaises(SystemExit):
                mod.pai_do_relatorio(relatorio, True)
    def test_ponteiro_sem_oid_reprova(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / 'x.blend'
            p.write_bytes(b'version https://git-lfs.github.com/spec/v1\nsize 1\n')
            with self.assertRaises(SystemExit):
                mod.digest(p)
