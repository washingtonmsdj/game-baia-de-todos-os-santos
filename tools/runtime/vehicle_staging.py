"""Valida a exportação do veículo antes de distribuí-la ao runtime.

O arquivo de staging não é autoridade; só o contrato da fonte e o
manifesto ligado ao hash do GLB podem autorizar o empacotamento.
"""
import struct
from pathlib import Path

from tools.runtime.json_estrito import carregar_json_estrito
from tools.runtime.production import sha256


def inspect_vehicle_glb(path, expected_scene):
    path = Path(path)
    with path.open("rb") as stream:
        header = stream.read(20)
        if len(header) != 20:
            raise ValueError("GLB veículo truncado")
        magic, version, size, json_size, json_kind = struct.unpack("<IIIII", header)
        if (magic, version, json_kind) != (0x46546C67, 2, 0x4E4F534A):
            raise ValueError("Cabeçalho GLB veículo inválido")
        if size != path.stat().st_size or json_size == 0 or json_size % 4:
            raise ValueError("GLB veículo com comprimento inválido")
        # Parser estrito (SSOT dos gates): chave duplicada no JSON do GLB
        # fazia a última vencer em silêncio — ex. duas "name" na cena, o
        # gate lia a certa e outro leitor podia ler a errada.
        document = carregar_json_estrito(stream.read(json_size))
        tail = stream.read(8)
        if len(tail) != 8:
            raise ValueError("BIN do veículo ausente")
        bin_size, bin_kind = struct.unpack("<II", tail)
        if bin_kind != 0x004E4942 or size != 28 + json_size + bin_size:
            raise ValueError("BIN do veículo inválido")
    if not isinstance(document, dict):
        raise ValueError("GLB veículo com documento JSON inválido")
    scenes = document.get("scenes", [])
    if (not isinstance(scenes, list) or len(scenes) != 1
            or not isinstance(scenes[0], dict)
            or type(document.get("scene", 0)) is not int
            or document.get("scene", 0) != 0):
        raise ValueError("GLB veículo contém cenas adicionais ou ativa outra cena")
    if scenes[0].get("name") != expected_scene:
        raise ValueError("Cena do GLB diverge do contrato do veículo")
    nodes = document.get("nodes", [])
    if (not isinstance(scenes[0].get("nodes"), list)
            or not scenes[0]["nodes"]
            or not isinstance(nodes, list) or not nodes
            or not all(isinstance(node, dict)
                       and isinstance(node.get("name", ""), str)
                       for node in nodes)):
        raise ValueError("Cena exportada do veículo vazia")
    # Índices do grafo de cena conferidos: raiz/filho fora do intervalo,
    # texto, bool ou negativo aprovava no gate e o GLB empacotado só
    # quebrava no loader do runtime (sonda 18/12).
    def _indice_valido(indice):
        return type(indice) is int and 0 <= indice < len(nodes)
    if not all(_indice_valido(indice) for indice in scenes[0]["nodes"]):
        raise ValueError("GLB veículo com raiz de cena fora da tabela de nós")
    for node in nodes:
        filhos = node.get("children", [])
        if (not isinstance(filhos, list)
                or not all(_indice_valido(indice) for indice in filhos)):
            raise ValueError("GLB veículo com filho fora da tabela de nós")
    extensions = document.get("extensionsUsed", [])
    if (not isinstance(extensions, list)
            or not all(isinstance(name, str) for name in extensions)):
        raise ValueError("GLB veículo com extensionsUsed inválido")
    if document.get("cameras") or "KHR_lights_punctual" in extensions:
        raise ValueError("Exportação de veículo contém câmeras ou luzes")
    # Recurso externo (arquivo/URL) fica fora do export_sha256: trocar a
    # textura/buffer referenciado não mudaria o hash nem a proveniência.
    # Só uri data: é aceita, pois o conteúdo está embutido no GLB hasheado.
    for kind in ("buffers", "images"):
        items = document.get(kind, [])
        if not isinstance(items, list) or not all(isinstance(item, dict) for item in items):
            raise ValueError(f"GLB veículo com tabela {kind} inválida")
        for item in items:
            uri = item.get("uri")
            if uri is not None and not (isinstance(uri, str)
                                        and uri.casefold().startswith("data:")):
                raise ValueError(f"GLB veículo referencia recurso externo em {kind}: {uri!r}")
    if any("estudio" in item.get("name", "").casefold()
           or "estúdio" in item.get("name", "").casefold()
           or "apresentacao" in item.get("name", "").casefold()
           for item in nodes):
        raise ValueError("GLB veículo contém elementos do estúdio")
    return {"scene_name": expected_scene, "node_count": len(nodes), "scene_count": 1}


def validate_vehicle_staging(glb_path, vehicle):
    path = Path(glb_path)
    manifest_path = path.with_suffix(".json")
    if not manifest_path.is_file():
        raise ValueError("Manifesto de exportação do veículo ausente; reexportação canônica necessária")
    # Estrito idem: source_sha256 duplicado (errado, depois certo)
    # passava no gate com a última chave vencendo em silêncio.
    manifest = carregar_json_estrito(manifest_path.read_text(encoding="utf-8"))
    if not isinstance(manifest, dict):
        raise ValueError("Manifesto de exportação do veículo inválido")
    source = vehicle["source"]
    expected = {
        "schema": "boas/vehicle-export-v1",
        "vehicle_id": vehicle["id"],
        "source_file": source["file"],
        "source_sha256": source["sha256"],
        "source_scene": source["scene"],
    }
    for key, value in expected.items():
        if manifest.get(key) != value:
            raise ValueError(f"Proveniência do ônibus divergente: {key}")
    digest = sha256(path)
    if manifest.get("export_sha256") != digest:
        raise ValueError("GLB do ônibus foi alterado após a exportação")
    selected = manifest.get("selected_objects")
    # isinstance antes do set(): item lista/dict lançava TypeError
    # (unhashable) em vez de reprovar nomeado.
    if (not isinstance(selected, list) or not selected
            or not all(isinstance(name, str) for name in selected)
            or len(set(selected)) != len(selected)):
        raise ValueError("Inventário de objetos do ônibus ausente ou duplicado")
    if not all(name.startswith(("BUS02 | ", "BUS03 | "))
               and "estudio" not in name.casefold() and "estúdio" not in name.casefold()
               for name in selected):
        raise ValueError("Objetos fora do ônibus no inventário de exportação")
    inspected = inspect_vehicle_glb(path, source["scene"])
    if manifest.get("scene_count") != inspected["scene_count"]:
        raise ValueError("Contagem de cenas do veículo adulterada")
    return {**inspected, "export_sha256": digest, "selected_object_count": len(selected)}
