import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tools.runtime.slice_provenance import check, provenance_errors, stamp_slice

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
        # Sem scene o carimbo é parcial: o mesmo .blend guarda várias
        # cenas e só a declarada no contrato é a fonte de produção.
        sem_cena = {k: v for k, v in CONTRACT['world_source'].items()
                    if k != 'scene'}
        with self.assertRaisesRegex(ValueError, 'scene'):
            stamp_slice(slice_base(), sem_cena, 'exportador.py')

    def test_recusa_fonte_fora_do_repo_e_campos_nao_texto(self):
        for arquivo in ('../fora.blend', '/tmp/fora.blend',
                        'C:\\fora.blend', 'blender\\fonte.blend'):
            with self.assertRaisesRegex(ValueError, 'fora do repositório'):
                stamp_slice(slice_base(),
                            {'file': arquivo, 'revision': 'R1',
                             'sha256': SHA, 'scene': 'CENA'},
                            'exportador.py')
        with self.assertRaises(ValueError):
            stamp_slice(slice_base(),
                        {'file': 123, 'revision': ['R1'], 'sha256': SHA},
                        ['exportador.py'])
        with self.assertRaises(ValueError):
            stamp_slice(slice_base(), 'lixo', 'exportador.py')


class ProvenanceErrorsTest(unittest.TestCase):
    def test_slice_atual_sem_source_reprova(self):
        errors = provenance_errors(slice_base(), CONTRACT)
        self.assertTrue(any('source ausente' in e for e in errors))

    def test_fonte_r30c_contra_producao_r30b_reprova(self):
        # O caso real: superfícies da cadeia R30C, produção R30B.30.
        config = stamp_slice(
            slice_base(),
            {'file': 'blender/r30c5.blend', 'revision': 'R30C.5',
             'sha256': 'b' * 64, 'scene': 'SALVADOR | ESBOCO OFICIAL'},
            'automation/blender/urban_terrain_partition.py')
        errors = provenance_errors(config, CONTRACT)
        self.assertEqual(len([e for e in errors if '!=' in e]), 3)

    def test_cena_errada_ausente_ou_branca_reprova(self):
        # Mesmo arquivo/revisão/sha, cena outra (ou nenhuma): a slice
        # não veio da cena de produção e não pode fechar o gate.
        for cena in ('OUTRA CENA', None, '  '):
            config = slice_base()
            config['source'] = {**CONTRACT['world_source'],
                                'exporter': 'exportador.py'}
            if cena is None:
                del config['source']['scene']
            else:
                config['source']['scene'] = cena
            errors = provenance_errors(config, CONTRACT)
            self.assertTrue(any('source.scene' in e for e in errors),
                            (cena, errors))
        config = slice_base()
        config['source'] = {**CONTRACT['world_source'],
                            'exporter': 'exportador.py'}
        self.assertEqual(provenance_errors(config, CONTRACT), [])

    def test_config_nao_objeto_reprova_nomeado_sem_lancar(self):
        errors = provenance_errors([], CONTRACT)
        self.assertTrue(any('deve ser objeto' in e for e in errors))

    def test_sem_exporter_reprova(self):
        config = slice_base()
        config['source'] = dict(CONTRACT['world_source'])
        errors = provenance_errors(config, CONTRACT)
        self.assertTrue(any('exporter' in e for e in errors))


class CheckDiscoTest(unittest.TestCase):
    """check() contra árvore mínima fabricada: fonte materializada,
    ponteiro LFS (oid certo/errado/malformado) e --strict-materialized."""

    def _tree(self, source_bytes, stamped_sha):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        contract = {'world_source': {
            'file': 'blender/fonte.blend', 'revision': 'R30B.30',
            'sha256': stamped_sha, 'scene': 'SALVADOR | ESBOCO OFICIAL'}}
        config = stamp_slice(slice_base(), contract['world_source'],
                             'exportador.py')
        for relative, payload in (
                ('world/areas/mvp-centro-lacerda/production.json', contract),
                ('world/areas/mvp-centro-lacerda/urban_slice.json', config),
                ('prototypes/threejs-water-lab/public/data/urban_slice.json',
                 config)):
            path = root / relative
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps(payload), encoding='utf-8')
        if source_bytes is not None:
            fonte = root / 'blender/fonte.blend'
            fonte.parent.mkdir(parents=True, exist_ok=True)
            fonte.write_bytes(source_bytes)
        return root

    @staticmethod
    def _pointer(oid, size=1234):
        return (f'version https://git-lfs.github.com/spec/v1\n'
                f'oid sha256:{oid}\nsize {size}\n').encode()

    def _errors_warnings(self, root, **kwargs):
        report = check(root=root, **kwargs)
        errors = [e for r in report.values() for e in r['errors']]
        warnings = [w for r in report.values() for w in r['warnings']]
        return errors, warnings

    def test_materializada_certa_e_errada(self):
        conteudo = b'blend de verdade'
        sha = hashlib.sha256(conteudo).hexdigest()
        errors, warnings = self._errors_warnings(self._tree(conteudo, sha))
        self.assertEqual((errors, warnings), ([], []))
        errors, _ = self._errors_warnings(self._tree(conteudo, SHA))
        self.assertTrue(any('em disco' in e for e in errors))

    def test_ponteiro_oid_certo_fecha_com_aviso(self):
        errors, warnings = self._errors_warnings(
            self._tree(self._pointer(SHA), SHA))
        self.assertEqual(errors, [])
        self.assertEqual(len(warnings), 2)
        self.assertTrue(all('por oid' in w for w in warnings))

    def test_ponteiro_oid_errado_e_malformado_reprovam(self):
        errors, _ = self._errors_warnings(
            self._tree(self._pointer('b' * 64), SHA))
        self.assertTrue(any('oid do ponteiro' in e for e in errors))
        malformado = b'version https://git-lfs.github.com/spec/v1\nsize 1\n'
        errors, _ = self._errors_warnings(self._tree(malformado, SHA))
        self.assertTrue(any('malformado' in e for e in errors))

    def test_strict_materialized_reprova_ponteiro_certo(self):
        errors, warnings = self._errors_warnings(
            self._tree(self._pointer(SHA), SHA), strict_materialized=True)
        self.assertTrue(any('não materializada' in e for e in errors))
        self.assertEqual(warnings, [])

    def test_fonte_fora_do_repo_nao_fecha_mesmo_com_sha_certo(self):
        # Arquivo fora da raiz com sha conferindo não pode fechar o gate:
        # antes, ../ e caminho absoluto eram lidos e aprovados.
        conteudo = b'fora do repo'
        sha = hashlib.sha256(conteudo).hexdigest()
        root = self._tree(None, sha)
        (root.parent / f'fora-{root.name}.blend').write_bytes(conteudo)
        self.addCleanup(lambda: (root.parent / f'fora-{root.name}.blend').unlink(missing_ok=True))
        for arquivo in (f'../fora-{root.name}.blend', str(root.parent / f'fora-{root.name}.blend')):
            config = slice_base()
            config['source'] = {'file': arquivo, 'revision': 'R30B.30',
                                'sha256': sha,
                                'scene': 'SALVADOR | ESBOCO OFICIAL',
                                'exporter': 'exportador.py'}
            contract = {'world_source': {
                'file': arquivo, 'revision': 'R30B.30', 'sha256': sha,
                'scene': 'SALVADOR | ESBOCO OFICIAL'}}
            for relative, payload in (
                    ('world/areas/mvp-centro-lacerda/production.json', contract),
                    ('world/areas/mvp-centro-lacerda/urban_slice.json', config),
                    ('prototypes/threejs-water-lab/public/data/urban_slice.json',
                     config)):
                (root / relative).write_text(json.dumps(payload),
                                             encoding='utf-8')
            errors, _ = self._errors_warnings(root)
            self.assertTrue(any('fora do repositório' in e for e in errors),
                            arquivo)

    def test_fonte_ausente_reprova(self):
        errors, _ = self._errors_warnings(self._tree(None, SHA))
        self.assertTrue(any('não existe em disco' in e for e in errors))


if __name__ == '__main__':
    unittest.main()
