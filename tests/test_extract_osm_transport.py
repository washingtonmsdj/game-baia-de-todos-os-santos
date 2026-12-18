import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

OSM_SAO = """<osm>
<node id="1" lat="-12.97" lon="-38.51"><tag k="highway" v="bus_stop"/></node>
<way id="10"><nd ref="1"/><tag k="oneway" v="yes"/></way>
<way id="11"><nd ref="1"/></way>
</osm>
"""


class ExtractOsmTransportCliTests(unittest.TestCase):
    def _rodar(self, d, graph_texto, osm_texto=OSM_SAO):
        (d / "mapa.osm").write_text(osm_texto, encoding="utf8")
        (d / "grafo.json").write_text(graph_texto, encoding="utf8")
        return subprocess.run(
            [sys.executable, "tools/world/extract_osm_transport.py",
             "--osm", str(d / "mapa.osm"), "--graph", str(d / "grafo.json"),
             "--output", str(d / "saida.json")],
            cwd=ROOT, capture_output=True, text=True)

    def test_valido_extrai_so_ways_do_grafo(self):
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            r = self._rodar(d, '{"ways":[{"osm_way_id":10}]}')
            self.assertEqual(r.returncode, 0, r.stderr)
            data = json.loads((d / "saida.json").read_text(encoding="utf8"))
            self.assertEqual([w["id"] for w in data["ways"]], [10])
            self.assertEqual(data["ways"][0]["tags"], {"oneway": "yes"})
            self.assertEqual(len(data["stops"]), 1)
            self.assertEqual(data["stops"][0]["lat"], -12.97)

    def test_grafo_quebrado_reprova_sem_escrever(self):
        # Duplicada fazia a última vencer (extraía a way 10 no lugar da
        # 11), NaN atravessava, raiz lista lançava TypeError opaco e
        # osm_way_id bool/float era coagido por int() (sonda 18/12).
        quebrados = [
            '{"ways":[{"osm_way_id":11}],"ways":[{"osm_way_id":10}]}',
            '{"ways":[{"osm_way_id":10}],"x":NaN}',
            '{"ways":[{"osm_way_id":10}],"x":1e999}',
            '[]',
            '{"ways":{}}',
            '{"ways":[{"osm_way_id":true}]}',
            '{"ways":[{"osm_way_id":10.9}]}',
            '{"ways":[null]}',
        ]
        for graph in quebrados:
            with self.subTest(graph=graph), tempfile.TemporaryDirectory() as td:
                d = Path(td)
                (d / "saida.json").write_text("sentinela", encoding="utf8")
                r = self._rodar(d, graph)
                self.assertNotEqual(r.returncode, 0)
                self.assertIn("inválid", r.stderr)
                self.assertEqual((d / "saida.json").read_text(encoding="utf8"),
                                 "sentinela")

    def test_osm_quebrado_reprova_sem_escrever(self):
        # Parada lat=NaN/lon=inf saía com NaN/Infinity literais no
        # JSON; tag duplicada invertia o sentido em silêncio.
        casos = [
            ('<osm><node id="1" lat="NaN" lon="-38.51">'
             '<tag k="highway" v="bus_stop"/></node></osm>', "lat"),
            ('<osm><node id="1" lat="-12.97" lon="inf">'
             '<tag k="highway" v="bus_stop"/></node></osm>', "lon"),
            ('<osm><node id="1" lat="-91" lon="-38.51">'
             '<tag k="highway" v="bus_stop"/></node></osm>', "lat"),
            ('<osm><way id="10"><nd ref="1"/><tag k="oneway" v="yes"/>'
             '<tag k="oneway" v="no"/></way></osm>', "duplicada"),
        ]
        for osm, trecho in casos:
            with self.subTest(trecho=trecho), tempfile.TemporaryDirectory() as td:
                d = Path(td)
                r = self._rodar(d, '{"ways":[{"osm_way_id":10}]}', osm)
                self.assertNotEqual(r.returncode, 0)
                self.assertIn(trecho, r.stderr)
                self.assertFalse((d / "saida.json").exists())


if __name__ == "__main__":
    unittest.main()
