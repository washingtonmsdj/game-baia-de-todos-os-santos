import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools' / 'world'))
import package_authored_network as pk


def _sha(data):
    return hashlib.sha256(data).hexdigest()


class VerifyManifestTest(unittest.TestCase):
    """--verify-manifest: pacote fabricado, setores em ponteiro LFS e
    materializados, sem documento-fonte."""

    def _package(self, approved=False, pointer_oid=None):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        out = Path(tmp.name)
        glob = pk._dump({'schema': pk.GLOBAL_SCHEMA, 'id': 'mvp-network',
                         'status': 'candidate', 'approved': False})
        (out / 'global.json').write_bytes(glob)
        sectors = []
        for name, data, as_pointer in (
                ('sector_0_0.bin', b'\x01\x02\x03' * 100, True),
                ('sector_0_1.bin', b'\x04\x05' * 50, False)):
            sectors.append({'id': name[7:-4], 'file': name,
                            'bytes': len(data), 'sha256': _sha(data)})
            if as_pointer:
                oid = pointer_oid or _sha(data)
                (out / name).write_text(
                    'version https://git-lfs.github.com/spec/v1\n'
                    f'oid sha256:{oid}\nsize {len(data)}\n',
                    encoding='utf-8')
            else:
                (out / name).write_bytes(data)
        man = {'schema': pk.SCHEMA, 'id': 'mvp-network',
               'status': 'candidate', 'approved': approved,
               'gates': {'passed': True, 'hard_errors': []},
               'global': {'file': 'global.json', 'bytes': len(glob),
                          'sha256': _sha(glob)},
               'sectors': sectors}
        (out / 'manifest.json').write_bytes(pk._dump(man))
        return out

    def test_build_gates_passed_truthy_nao_booleano_recusa(self):
        # bool("false") é True: build não pode gravar passed=true a
        # partir de gate reprovado/coagido; gates não-objeto idem.
        doc = {'approved': False, 'meshes': []}
        for gates in ({'passed': 'false'}, {'passed': 1}, 'false'):
            doc['gates'] = gates
            with self.assertRaises(SystemExit):
                pk.build(doc, b'{}', 256)

    def test_pacote_fecha_com_ponteiro_e_materializado(self):
        self.assertEqual(pk.verify_manifest(str(self._package())), [])

    def test_oid_adulterado_nomeia_o_setor(self):
        errors = pk.verify_manifest(
            str(self._package(pointer_oid='b' * 64)))
        self.assertTrue(any('sector_0_0.bin' in e for e in errors))

    def test_setor_ausente_e_extra_reprovam(self):
        out = self._package()
        (out / 'sector_0_1.bin').unlink()
        (out / 'sector_9_9.bin').write_bytes(b'x')
        errors = pk.verify_manifest(str(out))
        self.assertTrue(any('ausente: sector_0_1.bin' in e for e in errors))
        self.assertTrue(any('sobra: sector_9_9.bin' in e for e in errors))

    def test_approved_true_reprova(self):
        errors = pk.verify_manifest(str(self._package(approved=True)))
        self.assertTrue(any('approved' in e for e in errors))

    def test_chave_duplicada_e_estrutura_quebrada_reprovam(self):
        # json.load cru: "approved":true depois false e
        # "passed":false depois true passavam no verify da CI;
        # raiz lista/gates texto/setor texto crashavam.
        for trecho, troca in (
                ('"approved":false', '"approved":true,"approved":false'),
                ('"passed":true', '"passed":false,"passed":true')):
            out = self._package()
            texto = (out / 'manifest.json').read_text(encoding='utf-8')
            self.assertIn(trecho, texto)
            (out / 'manifest.json').write_text(
                texto.replace(trecho, troca), encoding='utf-8')
            errors = pk.verify_manifest(str(out))
            self.assertTrue(any('duplicada' in e for e in errors), errors)
        # global com approved duplicado, sha do manifest refeito
        out = self._package()
        glob = b'{"approved":true,"approved":false,"id":"mvp-network"}'
        (out / 'global.json').write_bytes(glob)
        man = json.loads((out / 'manifest.json').read_text(encoding='utf-8'))
        man['global'] = {'file': 'global.json', 'bytes': len(glob),
                         'sha256': _sha(glob)}
        (out / 'manifest.json').write_bytes(pk._dump(man))
        errors = pk.verify_manifest(str(out))
        self.assertTrue(any('global.json' in e and 'duplicada' in e
                            for e in errors), errors)
        for quebrado in ('[]', None):
            out = self._package()
            if quebrado is None:
                man = json.loads(
                    (out / 'manifest.json').read_text(encoding='utf-8'))
                man['gates'] = 'false'
                man['sectors'] = ['lixo'] + man['sectors']
                (out / 'manifest.json').write_bytes(pk._dump(man))
            else:
                (out / 'manifest.json').write_text(quebrado,
                                                   encoding='utf-8')
            errors = pk.verify_manifest(str(out))  # não lança
            self.assertTrue(errors)

    def test_global_divergente_reprova(self):
        out = self._package()
        (out / 'global.json').write_bytes(b'{}')
        errors = pk.verify_manifest(str(out))
        self.assertTrue(any('global.json' in e for e in errors))


if __name__ == '__main__':
    unittest.main()
