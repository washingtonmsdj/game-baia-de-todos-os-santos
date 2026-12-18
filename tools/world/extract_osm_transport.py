"""Extrai sentidos, faixas, ônibus e restrições da captura OSM, sem inventar dados."""
from __future__ import annotations
import argparse
import hashlib
import json
import math
import os
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

try:
    from tools.runtime.json_estrito import carregar_json_estrito
except ImportError:  # script rodado de dentro de tools/world
    sys.path.insert(0, os.path.dirname(os.path.dirname(
        os.path.dirname(os.path.abspath(__file__)))))
    from tools.runtime.json_estrito import carregar_json_estrito  # noqa: E402


def _way_ids(graph: dict) -> set[int]:
    # Grafo fora do contrato não é referência vazia: raiz lista lançava
    # TypeError opaco e osm_way_id bool/float era coagido por int()
    # (true -> way 1, 10.9 -> way 10), extraindo a via errada (sonda 18/12).
    if not isinstance(graph, dict):
        raise ValueError('grafo inválido: raiz não é objeto')
    ways = graph.get('ways')
    if not isinstance(ways, list):
        raise ValueError('grafo inválido: ways não é lista')
    ids = set()
    for way in ways:
        oid = way.get('osm_way_id') if isinstance(way, dict) else None
        if not isinstance(oid, int) or isinstance(oid, bool):
            raise ValueError(f'grafo inválido: osm_way_id não é inteiro: {oid!r}')
        ids.add(oid)
    return ids


def _tags(element) -> dict:
    tags = {}
    for child in element:
        if child.tag != 'tag':
            continue
        chave = child.attrib['k']
        if chave in tags:
            # Tag repetida fazia a última vencer em silêncio (oneway
            # yes depois no invertia o sentido extraído).
            raise ValueError(
                f"OSM inválido: tag duplicada {chave!r} no elemento "
                f"{element.tag} {element.attrib.get('id')}")
        tags[chave] = child.attrib['v']
    return tags


def _coordenada(element, nome: str, limite: float) -> float:
    # float() cru aceitava NaN/inf e a parada saía com NaN/Infinity
    # literais no JSON de saída, que o JSON.parse do runtime rejeita.
    valor = float(element.attrib[nome])
    if not math.isfinite(valor) or abs(valor) > limite:
        raise ValueError(
            f"OSM inválido: {nome} fora do domínio no nó "
            f"{element.attrib.get('id')}: {element.attrib[nome]!r}")
    return valor


def extract(osm: Path, graph: dict) -> dict:
    way_ids = _way_ids(graph)
    ways, stops, routes, restrictions = [], [], [], []
    for _, element in ET.iterparse(osm, events=('end',)):
        if element.tag not in {'node', 'way', 'relation'}:
            continue
        tags = _tags(element)
        oid = int(element.attrib['id'])
        members = [dict(c.attrib) for c in element if c.tag == 'member']
        if element.tag == 'way' and oid in way_ids:
            ways.append({'id': oid, 'tags': tags, 'node_refs': [c.attrib['ref'] for c in element if c.tag == 'nd']})
        if element.tag == 'node' and (tags.get('highway') == 'bus_stop' or tags.get('bus') == 'yes' and tags.get('public_transport') in {'platform', 'stop_position'}):
            stops.append({'id': oid, 'lat': _coordenada(element, 'lat', 90.0), 'lon': _coordenada(element, 'lon', 180.0), 'tags': tags})
        if element.tag == 'relation' and tags.get('route') == 'bus':
            routes.append({'id': oid, 'tags': tags, 'members': members})
        if element.tag == 'relation' and tags.get('type') == 'restriction':
            restrictions.append({'id': oid, 'tags': tags, 'members': members})
        element.clear()
    return {'schema': 'boas/osm-transport-source-v1', 'status': 'reference_not_current_operation_verified',
            'source': {'file_name': osm.name, 'sha256': hashlib.sha256(osm.read_bytes()).hexdigest(), 'license': 'OpenStreetMap ODbL; atribuição obrigatória', 'scope': 'Ways do grafo; relações e paradas da captura, não itinerários completos aprovados.'},
            'ways': ways, 'stops': stops, 'bus_routes': routes, 'restrictions': restrictions}


def _ler_grafo(path: Path) -> dict:
    # json.loads cru fazia a última chave duplicada vencer (ways
    # trocado em silêncio) e NaN atravessar, fora do parser estrito
    # SSOT dos demais geradores (sonda 18/12).
    try:
        graph = carregar_json_estrito(path.read_text(encoding='utf8'))
    except ValueError as exc:
        raise SystemExit(f'entrada inválida {path}: {exc}') from exc
    if not isinstance(graph, dict):
        raise SystemExit(f'entrada inválida {path}: raiz não é objeto')
    return graph


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--osm', type=Path, required=True)
    parser.add_argument('--graph', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--capture-id', help='ID da captura registrada; ausente permanece null')
    args = parser.parse_args()
    try:
        result = extract(args.osm, _ler_grafo(args.graph))
    except ValueError as exc:
        raise SystemExit(f'entrada inválida: {exc}') from exc
    result['source']['capture_id'] = args.capture_id
    result['source']['graph_sha256'] = hashlib.sha256(args.graph.read_bytes()).hexdigest()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False)+'\n', encoding='utf8')
    print(json.dumps({key: len(result[key]) for key in ('ways', 'stops', 'bus_routes', 'restrictions')}, allow_nan=False))
