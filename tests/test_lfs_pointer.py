import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tools.runtime.lfs_pointer import read_lfs_pointer

OID = 'a' * 64
POINTER = (f'version https://git-lfs.github.com/spec/v1\n'
           f'oid sha256:{OID}\nsize 43411334\n')


class LfsPointerTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.dir = Path(self.tmp.name)

    def _write(self, name, data):
        path = self.dir / name
        path.write_bytes(data if isinstance(data, bytes)
                         else data.encode('utf-8'))
        return path

    def test_ponteiro_valido(self):
        path = self._write('fonte.blend', POINTER)
        self.assertEqual(read_lfs_pointer(path),
                         {'oid': OID, 'size': 43411334})

    def test_extensao_declarada_segue_valida(self):
        path = self._write(
            'ext.blend',
            'version https://git-lfs.github.com/spec/v1\n'
            f'ext-0-foo bar\noid sha256:{OID}\nsize 10\n')
        self.assertEqual(read_lfs_pointer(path), {'oid': OID, 'size': 10})

    def test_arquivo_comum_e_ausente_sao_none(self):
        self.assertIsNone(read_lfs_pointer(self._write('a.json', '{"x":1}')))
        self.assertIsNone(read_lfs_pointer(self.dir / 'nao-existe.bin'))

    def test_arquivo_grande_nao_e_ponteiro(self):
        path = self._write('grande.bin', POINTER.encode() + b'x' * 2048)
        self.assertIsNone(read_lfs_pointer(path))

    def test_ponteiro_malformado_reprova(self):
        for data in (
                'version https://git-lfs.github.com/spec/v1\nsize 10\n',
                'version https://git-lfs.github.com/spec/v1\n'
                'oid sha256:abc\nsize 10\n',
                f'version https://git-lfs.github.com/spec/v1\n'
                f'oid sha256:{OID}\n',
                f'version https://git-lfs.github.com/spec/v1\n'
                f'oid sha256:{OID}\nsize muitos\n',
                # Duplicado: última vencia em silêncio (sonda 17/12).
                f'version https://git-lfs.github.com/spec/v1\n'
                f'oid sha256:{OID}\noid sha256:{"b" * 64}\nsize 10\n',
                f'version https://git-lfs.github.com/spec/v1\n'
                f'oid sha256:{OID}\nsize 10\nsize 999\n',
                f'version https://git-lfs.github.com/spec/v1\n'
                f'oid sha256:{OID}\nsize 10\nqualquer coisa\n',
                f'version https://git-lfs.github.com/spec/v99\n'
                f'oid sha256:{OID}\nsize 10\n',
                f'version https://git-lfs.github.com/spec/v1\n'
                f'oid sha256:{OID}\nsize {"9" * 100}\n'):
            with self.subTest(data=data):
                with self.assertRaises(ValueError):
                    read_lfs_pointer(self._write('m.blend', data))


if __name__ == '__main__':
    unittest.main()
