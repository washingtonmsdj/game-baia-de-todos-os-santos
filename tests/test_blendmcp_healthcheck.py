from __future__ import annotations

import json
import socket
import sys
import tempfile
import threading
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tools/blendmcp"))

import healthcheck  # noqa: E402
import run_script  # noqa: E402


def _serve(payload: bytes, chunks: int = 1) -> int:
    srv = socket.socket()
    srv.bind(("127.0.0.1", 0))
    srv.listen(1)
    port = srv.getsockname()[1]

    def run() -> None:
        conn, _ = srv.accept()
        conn.recv(65536)
        step = max(1, len(payload) // chunks)
        for i in range(0, len(payload), step):
            conn.sendall(payload[i:i + step])
        conn.close()
        srv.close()

    threading.Thread(target=run, daemon=True).start()
    return port


def _request(payload: bytes, chunks: int = 1):
    return healthcheck.request(
        "127.0.0.1", _serve(payload, chunks),
        {"type": "get_scene_info", "params": {}}, 5)


class BlendMcpHealthcheckTests(unittest.TestCase):
    def test_resposta_valida_em_chunks(self):
        doc = _request(b'{"status":"success","result":{"name":"Scene"}}', chunks=4)
        self.assertEqual(doc, {"status": "success", "result": {"name": "Scene"}})

    def test_resposta_quebrada_reprova_nomeada(self):
        # Chave duplicada fazia a última vencer ("error" -> "success"
        # fingido); NaN/overflow atravessavam; raiz lista crashava o
        # chamador no .get.
        for payload in (
            b'{"status":"error","status":"success","result":{}}',
            b'{"status":"success","result":{"x":NaN}}',
            b'{"status":"success","result":{"x":1e999}}',
            b'["success"]',
        ):
            with self.assertRaises(RuntimeError, msg=payload):
                _request(payload)


class AdotarSessaoTests(unittest.TestCase):
    def _root(self, td: str) -> Path:
        root = Path(td)
        (root / "blender").mkdir()
        (root / "blender/cena.blend").write_bytes(b"blend")
        return root

    def _result(self, observado: str) -> dict:
        return {"status": "success", "result": {"result": observado}}

    def test_valido_registra_e_preserva_recuperacao(self):
        with tempfile.TemporaryDirectory() as td:
            root = self._root(td)
            session = root / "artifacts/blender-sessions/current-session.json"
            session.parent.mkdir(parents=True)
            session.write_text(json.dumps(
                {"source_file": "blender/antiga.blend", "source_sha256": "abc"}),
                encoding="utf-8")
            observado = json.dumps({
                "file": str(root / "blender/cena.blend"),
                "scene": "Scene", "pid": 1234})
            doc = run_script.adotar_sessao(self._result(observado), root, 9877)
            self.assertEqual(doc["observed_file"], "blender/cena.blend")
            self.assertEqual(doc["recovered_source_file"], "blender/antiga.blend")
            self.assertEqual(doc["pid"], 1234)
            gravado = json.loads(session.read_text(encoding="utf-8"))
            self.assertEqual(gravado["mcp_port"], 9877)

    def test_quebrado_reprova_sem_escrever(self):
        with tempfile.TemporaryDirectory() as td:
            root = self._root(td)
            session = root / "artifacts/blender-sessions/current-session.json"
            session.parent.mkdir(parents=True)
            session.write_text('{"sentinela": true}', encoding="utf-8")
            arquivo = str(root / "blender/cena.blend")
            quebrados = [
                # "file" duplicado: a última vencia em silêncio.
                '{"file":"/outro.blend","file":"%s","scene":"Scene","pid":1}' % arquivo,
                '{"file":"%s","scene":"Scene","pid":NaN}' % arquivo,
                '{"file":"%s","scene":"Scene","pid":true}' % arquivo,
                '{"file":"%s","scene":"","pid":1}' % arquivo,
                '["nao-objeto"]',
            ]
            for observado in quebrados:
                with self.assertRaises(ValueError, msg=observado):
                    run_script.adotar_sessao(self._result(observado), root, 9877)
                self.assertEqual(session.read_text(encoding="utf-8"),
                                 '{"sentinela": true}')

    def test_sessao_atual_duplicada_reprova_sem_escrever(self):
        with tempfile.TemporaryDirectory() as td:
            root = self._root(td)
            session = root / "artifacts/blender-sessions/current-session.json"
            session.parent.mkdir(parents=True)
            quebrado = '{"source_file":"a.blend","source_file":"b.blend"}'
            session.write_text(quebrado, encoding="utf-8")
            observado = json.dumps({
                "file": str(root / "blender/cena.blend"),
                "scene": "Scene", "pid": 1})
            with self.assertRaises(ValueError):
                run_script.adotar_sessao(self._result(observado), root, 9877)
            self.assertEqual(session.read_text(encoding="utf-8"), quebrado)

    def test_janela_de_outro_projeto_reprova(self):
        with tempfile.TemporaryDirectory() as td:
            root = self._root(td)
            observado = json.dumps({
                "file": str(root / "fora.blend"), "scene": "Scene", "pid": 1})
            with self.assertRaises(ValueError):
                run_script.adotar_sessao(self._result(observado), root, 9877)
            self.assertFalse(
                (root / "artifacts/blender-sessions/current-session.json").exists())


if __name__ == "__main__":
    unittest.main()
