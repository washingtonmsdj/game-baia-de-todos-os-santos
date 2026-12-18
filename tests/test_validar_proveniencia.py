"""validar_proveniencia: hash por oid via parser LFS único (SSOT) e
allowlist de trilhas históricas declaradas, nunca skip silencioso."""
import hashlib
import json
import importlib.util
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
_spec = importlib.util.spec_from_file_location(
    'validar_proveniencia', ROOT / 'tools/runtime/validar_proveniencia.py')
vp = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(vp)

OID = 'a' * 64


def _ponteiro(oid=OID, size=123):
    return (f'version https://git-lfs.github.com/spec/v1\n'
            f'oid sha256:{oid}\nsize {size}\n').encode()


class HashArquivoTest(unittest.TestCase):
    def _arquivo(self, conteudo):
        tmp = tempfile.NamedTemporaryFile(delete=False)
        tmp.write(conteudo)
        tmp.close()
        self.addCleanup(Path(tmp.name).unlink)
        return Path(tmp.name)

    def test_ponteiro_lfs_devolve_oid(self):
        atual, origem = vp.hash_arquivo(self._arquivo(_ponteiro()))
        self.assertEqual((atual, origem), (OID, 'lfs-oid'))

    def test_ponteiro_malformado_reprova_nomeado(self):
        atual, origem = vp.hash_arquivo(self._arquivo(
            b'version https://git-lfs.github.com/spec/v1\nsize 1\n'))
        self.assertIsNone(atual)
        self.assertEqual(origem, 'ponteiro LFS malformado')

    def test_materializado_hash_dos_bytes(self):
        conteudo = b'conteudo real'
        atual, origem = vp.hash_arquivo(self._arquivo(conteudo))
        self.assertEqual(atual, hashlib.sha256(conteudo).hexdigest())
        self.assertEqual(origem, 'bytes')


class AllowlistTrilhaTest(unittest.TestCase):
    def test_trilhas_historicas_declaradas_com_motivo(self):
        for chave in (
            ('world/areas/mvp-centro-lacerda/authored-streets/'
             'mvp-network.report.json', '/provenance/inputs[2]/sha256'),
            ('world/areas/mvp-centro-lacerda/authored-streets/'
             'mvp-network.report.json', '/provenance/inputs[3]/sha256'),
            ('prototypes/threejs-water-lab/public/data/marcos.json',
             '/sources[2]/sha256'),
        ):
            self.assertIn(chave, vp.ALLOWLIST_TRILHA)
            self.assertTrue(vp.ALLOWLIST_TRILHA[chave].strip())


class ParesTest(unittest.TestCase):
    def test_source_file_explicito(self):
        doc = {'source_file': 'blender/x.blend', 'source_sha256': OID}
        self.assertEqual(list(vp.pares(doc, 'dono.json')),
                         [('/source_sha256', 'blender/x.blend', OID)])

    def test_logical_path_resolve_contra_world_reference(self):
        doc = {'media': [{'storage': {'logical_path': 'area/foto.jpg',
                                      'sha256': OID}}]}
        self.assertEqual(
            list(vp.pares(doc, 'dono.json')),
            [('/media[0]/storage/sha256',
              'world-reference/area/foto.jpg', OID)])

    def test_sha_sem_caminho_continua_none(self):
        doc = {'source': 'descricao livre sem caminho', 'source_sha256': OID}
        self.assertEqual(list(vp.pares(doc, 'dono.json')),
                         [('/source_sha256', None, OID)])

    def test_logical_path_com_traversal_nao_cai_no_skip_de_midia(self):
        doc = {'logical_path': '../docs/x.json', 'sha256': OID}
        [(trilha, caminho, sha)] = list(vp.pares(doc, 'dono.json'))
        self.assertTrue(caminho.startswith('logical_path-invalido:'), caminho)


class GateDrapeCrossingsTest(unittest.TestCase):
    """Regenerar crossing-geometry sem o drape reprova no validador."""

    def _root(self, geo=None, surf=None):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        base = Path(tmp.name) / vp.LAB / 'public/data'
        base.mkdir(parents=True)
        if geo is not None:
            (base / 'crossing-geometry.json').write_text(
                json.dumps(geo), encoding='utf-8')
        if surf is not None:
            (base / 'urban_slice.json').write_text(
                json.dumps(surf), encoding='utf-8')
        return Path(tmp.name)

    def test_entrada_ausente_reprova_nomeada(self):
        problemas = vp.verificar_drape_crossings(self._root())
        self.assertEqual(len(problemas), 1)
        self.assertIn('gate drape sem entrada', problemas[0])

    def test_doc_pending_sem_drape_reprova(self):
        # 1º passo do pipeline: support=pending, sem bloco drape.
        geo = {'schema': 'boas/crossing-geometry-v1', 'approved': False,
               'crossings': [{'id': 'c1', 'approved': False}],
               'meshes': [{'id': 'zebra:c1:0', 'role': 'zebra',
                           'crossing': 'c1', 'support': 'pending',
                           'approved': False,
                           'quad': [[0, 0, 0], [1, 0, 0],
                                    [1, 0, 2], [0, 0, 2]]}]}
        surf = {'surfaces': [{'role': 'road',
                              'positions': [-1, 0, -1, 2, 0, -1,
                                            2, 0, 3, -1, 0, 3],
                              'indices': [0, 1, 2, 0, 2, 3]}]}
        problemas = vp.verificar_drape_crossings(self._root(geo, surf))
        self.assertEqual(len(problemas), 1)
        self.assertIn('DEFASADO em relação ao drape', problemas[0])



class PrefixoShaTest(unittest.TestCase):
    """<prefixo>_sha256 pareia com o irmão-caminho; sem irmão, aviso."""

    def test_sidecar_pareia_com_irmao_caminho(self):
        doc = {'sidecar': 'public/data/circuit_surfaces.json',
               'sidecar_sha256': OID}
        self.assertEqual(list(vp.pares(doc, 'dono.json')),
                         [('/sidecar_sha256',
                           'public/data/circuit_surfaces.json', OID)])

    def test_prefixo_sem_irmao_vira_nao_verificavel(self):
        doc = {'doc_sha256': OID}
        self.assertEqual(list(vp.pares(doc, 'dono.json')),
                         [('/doc_sha256', None, OID)])

    def test_irmao_texto_livre_nao_vira_caminho(self):
        doc = {'grafo': 'descricao sem barra', 'grafo_sha256': OID}
        self.assertEqual(list(vp.pares(doc, 'dono.json')),
                         [('/grafo_sha256', None, OID)])

    def test_mapa_input_hashes_nao_some(self):
        # Mapa nome->sha nu (forma do gerador da rede de transporte):
        # sem irmão-caminho vira não verificável; com <nome>_file no
        # pai, pareia e confere como os demais carimbos.
        doc = {'input_hashes': {'graph': OID, 'contrato': OID},
               'contrato_file': 'world/areas/x/production.json'}
        self.assertEqual(list(vp.pares(doc, 'dono.json')),
                         [('/input_hashes/graph', None, OID),
                          ('/input_hashes/contrato',
                           'world/areas/x/production.json', OID)])

    def test_irmao_nome_de_arquivo_solto_e_caminho(self):
        doc = {'sidecar': 'circuit_surfaces.json', 'sidecar_sha256': OID}
        self.assertEqual(list(vp.pares(doc, 'dono.json')),
                         [('/sidecar_sha256', 'circuit_surfaces.json', OID)])


class CaminhosAbsolutosTest(unittest.TestCase):
    def test_windows_e_home_reprovam_relativo_passa(self):
        doc = {'a': 'C:\\Users\\x\\repo\\dado.json',
               'b': '/home/x/repo/dado.json',
               'c': 'prototypes/lab/public/data/dado.json',
               'd': [{'e': 'blender/x.blend'}],
               'e': '/tmp/x.json', 'f': '\\\\srv\\share\\x.json',
               'g': '~/x.json', 'h': 'file:///etc/passwd',
               'i': '/assets/city/cidade.glb', 'j': '/srv/dados/x.json',
               'k': '//server/share/x.json', 'l': '/workspace/x.json'}
        self.assertEqual(list(vp.caminhos_absolutos(doc)),
                         ['/a', '/b', '/e', '/f', '/g', '/h', '/j', '/k', '/l'])


class CarimbosMalformadosTest(unittest.TestCase):
    def test_truncado_e_numerico_reprovam_null_e_valido_passam(self):
        doc = {'a': {'sha256': 'abc'}, 'b': {'doc_sha256': 123},
               'c': {'sha256': None}, 'd': {'sha256': OID},
               'e': {'SHA256': OID}, 'f': {'sha256 ': OID}}
        self.assertEqual([t for t, _ in vp.carimbos_malformados(doc)],
                         ['/a/sha256', '/b/doc_sha256', '/e/SHA256', '/f/sha256 '])

    def test_mapa_input_hashes_malformado_reprova(self):
        doc = {'input_hashes': {'graph': 'xyz', 'source': 123,
                                'widths': None, 'turns': OID},
               'INPUT_HASHES': {'graph': OID}}
        self.assertEqual([t for t, _ in vp.carimbos_malformados(doc)],
                         ['/input_hashes/graph', '/input_hashes/source',
                          '/INPUT_HASHES'])


class ResolverAmbiguoTest(unittest.TestCase):
    def test_duas_bases_arquivos_distintos_e_ambiguo(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        (root / 'dado.json').write_text('{}')
        lab = root / vp.LAB
        lab.mkdir(parents=True)
        (lab / 'dado.json').write_text('[]')
        dono = root / 'world' / 'dono.json'
        dono.parent.mkdir()
        self.assertEqual(len(vp.resolver_candidatos(root, dono, 'dado.json')), 2)
        self.assertIsNone(vp.resolver(root, dono, 'dado.json'))


class CopiasRuntimeTest(unittest.TestCase):
    def _root(self, fonte, copia):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        for rel, conteudo in zip(
                (vp.COPIAS_RUNTIME[0][0], vp.COPIAS_RUNTIME[0][1]),
                (fonte, copia)):
            if conteudo is None:
                continue
            alvo = root / rel
            alvo.parent.mkdir(parents=True, exist_ok=True)
            alvo.write_bytes(conteudo)
        return root

    def test_identica_passa_divergente_e_ausente_reprovam(self):
        self.assertEqual(
            vp.verificar_copias_runtime(self._root(b'{}', b'{}')), [])
        divergente = vp.verificar_copias_runtime(self._root(b'{}', b'[]'))
        self.assertIn('DIVERGE', divergente[0])
        ausente = vp.verificar_copias_runtime(self._root(b'{}', None))
        self.assertIn('sem par', ausente[0])

if __name__ == '__main__':
    unittest.main()
