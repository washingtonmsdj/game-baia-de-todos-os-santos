import json, pathlib, struct, sys, tempfile, unittest
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / 'tools' / 'runtime'))
import marcos_reais as mr

def glb_fixture(path):
    js = {"asset": {"version": "2.0"}, "scene": 0, "scenes": [{"nodes": [0]}],
          "nodes": [
              {"name": "CIDADE", "translation": [10, 0, -5], "children": [1, 2, 3]},
              {"name": "TORRE | nervura", "translation": [-57, 60, -45], "mesh": 0},
              {"name": "TORRE | haste", "translation": [-53, 80, -49], "mesh": 0},
              {"name": "CAIRU | copa", "translation": [-100, 9, -110], "mesh": 0}],
          "meshes": [{"primitives": [{"attributes": {"POSITION": 0}}]}],
          "accessors": [{"min": [-1, -1, -1], "max": [1, 1, 1]}]}
    b = json.dumps(js).encode(); b += b' ' * ((4 - len(b) % 4) % 4)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b'glTF' + struct.pack('<II', 2, 12 + 8 + len(b))
                     + struct.pack('<I', len(b)) + b'JSON' + b)

class TestMarcosReais(unittest.TestCase):
    def repo(self, com_glb=True, com_foundation=True):
        tmp = tempfile.TemporaryDirectory(); self.addCleanup(tmp.cleanup)
        root = pathlib.Path(tmp.name)
        lab = root / 'prototypes/threejs-water-lab'
        if com_glb:
            glb_fixture(lab / 'public/assets/city/salvador_lacerda_mvp_r30a11_full.glb')
        if com_foundation:
            p = lab / 'public/data/foundation_runtime.json'
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(json.dumps({"city": {"buildings": [
                {"id": "way:59392558",
                 "polygon": [[-140, 180], [-120, 180], [-120, 200], [-140, 200]]}]}}))
            loc = root / 'world/areas/mvp-centro-lacerda/locations.json'
            loc.parent.mkdir(parents=True, exist_ok=True)
            loc.write_text(json.dumps({"locations": [
                {"location_id": "mercado-modelo", "osm": {"type": "way", "id": 59392558}}]}))
        return root

    def test_grupo_glb_centro_bbox_com_transformacao_do_pai(self):
        doc = mr.gerar(self.repo())
        por_id = {m['id']: m for m in doc['marcos']}
        # TORRE: centros mundo (-47,60,-50) e (-43,80,-54) -> bbox centro (-45,70,-52)
        self.assertEqual(por_id['elevador-lacerda']['position'], [-45.0, 70.0, -52.0])
        self.assertIn('glb-grupo:TORRE (2 objetos', por_id['elevador-lacerda']['source'])
        self.assertEqual(por_id['praca-cairu']['position'], [-90.0, 9.0, -115.0])
        self.assertFalse(doc['approved']); self.assertEqual(doc['status'], 'candidate')

    def test_mercado_por_osm_way_da_foundation_via_locations(self):
        doc = mr.gerar(self.repo())
        mercado = {m['id']: m for m in doc['marcos']}['mercado-modelo']
        self.assertEqual(mercado['position'], [-130.0, 0.0, -190.0])
        self.assertIn('foundation-osm-way:59392558', mercado['source'])

    def test_ausentes_declarados_sem_inventar(self):
        doc = mr.gerar(self.repo())
        self.assertEqual([a['id'] for a in doc['ausentes']],
                         ['praca-castro-alves', 'praca-tome-de-sousa', 'palacio-rio-branco'])

    def test_fonte_malformada_reprova_sem_inventar_marco(self):
        # json.loads cru: chave duplicada fazia a ultima "city" vencer e
        # NaN virava posicao, gerando marcos.json invalido p/ o runtime.
        for texto in (
            '{"city":{"buildings":[]},"city":{"buildings":['
            '{"name":"Mercado Modelo","polygon":[[0,0],[10,0],[10,10]]}]}}',
            '{"city":{"buildings":[{"name":"Mercado Modelo",'
            '"polygon":[[NaN,0],[10,0],[10,10]]}]}}',
            '[]',
        ):
            root = self.repo(com_glb=False)
            (root / 'prototypes/threejs-water-lab/public/data/'
                    'foundation_runtime.json').write_text(texto)
            with self.assertRaises(ValueError):
                mr.gerar(root)
        root = self.repo(com_glb=False)
        (root / 'world/areas/mvp-centro-lacerda/locations.json').write_text(
            '{"locations":[],"locations":[{"location_id":"mercado-modelo",'
            '"osm":{"id":59392558}}]}')
        with self.assertRaises(ValueError):
            mr.gerar(root)

    def test_sem_fonte_falha_fechado(self):
        with self.assertRaises(SystemExit):
            mr.gerar(self.repo(com_glb=False, com_foundation=False))

if __name__ == '__main__':
    unittest.main()
