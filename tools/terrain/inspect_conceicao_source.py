"""Inspeção do DEM-fonte nas duas vias, sem modificar geografia/Blender."""
import argparse
import hashlib
import json
import math
import os
import sys
from pathlib import Path

from PIL import Image

try:
    from tools.runtime.json_estrito import carregar_json_estrito
except ImportError:  # script rodado de dentro de tools/terrain
    sys.path.insert(0, os.path.dirname(os.path.dirname(
        os.path.dirname(os.path.abspath(__file__)))))
    from tools.runtime.json_estrito import carregar_json_estrito  # noqa: E402

VIAS_ALVO = (421206045, 48846625)
COORD_MAX_M = 50_000.0


def _ler_json(caminho, rotulo):
    try:
        doc = carregar_json_estrito(caminho.read_text(encoding='utf8'))
    except (OSError, UnicodeDecodeError, ValueError) as exc:
        raise RuntimeError(f'{rotulo} inválido {caminho}: {exc}') from exc
    if not isinstance(doc, dict):
        raise RuntimeError(f'{rotulo} inválido {caminho}: raiz não é objeto')
    return doc


def _numero(valor):
    return (isinstance(valor, (int, float)) and not isinstance(valor, bool)
            and math.isfinite(valor))


def _par(valor, rotulo, teto=None):
    if (not isinstance(valor, list) or len(valor) != 2
            or not all(_numero(item) for item in valor)
            or (teto is not None
                and any(abs(item) > teto for item in valor))):
        raise RuntimeError(f'{rotulo} inválido: {valor!r}')
    return valor


def _validar_grafo(grafo):
    nos_brutos = grafo.get('nodes')
    vias_brutas = grafo.get('ways')
    if not isinstance(nos_brutos, list) or not nos_brutos:
        raise RuntimeError('road_graph inválido: nodes ausente ou vazio')
    if not isinstance(vias_brutas, list) or not vias_brutas:
        raise RuntimeError('road_graph inválido: ways ausente ou vazio')
    nodes = {}
    for no in nos_brutos:
        if not isinstance(no, dict):
            raise RuntimeError('road_graph inválido: nó não é objeto')
        node_id = no.get('id')
        if not isinstance(node_id, str) or not node_id.strip():
            raise RuntimeError(f'road_graph inválido: id de nó {node_id!r}')
        if node_id in nodes:
            raise RuntimeError(f'road_graph inválido: nó duplicado {node_id}')
        _par(no.get('epsg3857'), f'epsg3857 do nó {node_id}')
        _par(no.get('blender_xy'), f'blender_xy do nó {node_id}', COORD_MAX_M)
        nodes[node_id] = no
    vias = []
    vistos = set()
    for via in vias_brutas:
        if not isinstance(via, dict):
            raise RuntimeError('road_graph inválido: via não é objeto')
        osm_way_id = via.get('osm_way_id')
        if not isinstance(osm_way_id, int) or isinstance(osm_way_id, bool):
            raise RuntimeError(
                f'road_graph inválido: osm_way_id {osm_way_id!r}')
        if osm_way_id in vistos:
            raise RuntimeError(
                f'road_graph inválido: via duplicada {osm_way_id}')
        vistos.add(osm_way_id)
        refs = via.get('node_refs')
        if (not isinstance(refs, list) or len(refs) < 2
                or not all(isinstance(ref, str) and ref in nodes
                           for ref in refs)):
            raise RuntimeError(
                f'road_graph inválido: node_refs da via {osm_way_id}')
        if osm_way_id in VIAS_ALVO:
            vias.append(via)
    if {via['osm_way_id'] for via in vias} != set(VIAS_ALVO):
        raise RuntimeError(
            f'road_graph sem as duas vias alvo {VIAS_ALVO}')
    return nodes, vias


def _validar_estrutura(estrutura):
    features = estrutura.get('features')
    if not isinstance(features, list) or not features:
        raise RuntimeError('osm_structure inválido: features ausente ou vazio')
    tags = {}
    for feature in features:
        if not isinstance(feature, dict):
            raise RuntimeError('osm_structure inválido: feature não é objeto')
        osm_id = feature.get('osm_id')
        if not isinstance(osm_id, int) or isinstance(osm_id, bool):
            raise RuntimeError(f'osm_structure inválido: osm_id {osm_id!r}')
        if osm_id not in VIAS_ALVO:
            continue
        if osm_id in tags:
            raise RuntimeError(
                f'osm_structure inválido: via alvo duplicada {osm_id}')
        tags_via = feature.get('tags')
        if (not isinstance(tags_via, dict)
                or not all(isinstance(chave, str)
                           and isinstance(valor, str)
                           for chave, valor in tags_via.items())):
            raise RuntimeError(
                f'osm_structure inválido: tags da via {osm_id}')
        tags[osm_id] = tags_via
    if set(tags) != set(VIAS_ALVO):
        raise RuntimeError(
            f'osm_structure sem as duas vias alvo {VIAS_ALVO}')
    return tags


def _validar_proveniencia(raiz, captura):
    documentos = {}
    for nome in ('source_summary.json', 'dem_audit.json'):
        caminho = raiz / 'docs/reports/aleph/mvp-centro-lacerda' / nome
        if not caminho.exists():
            raise RuntimeError('Relatório de proveniência ausente: ' + nome)
        documentos[nome] = _ler_json(caminho, 'relatório de proveniência')
    if documentos['source_summary.json'].get('capture_id') != captura.name:
        raise RuntimeError('Captura diverge do registro')
    return documentos


def _amostrar_dem(captura, nodes, vias, tags):
    caminho_dem = captura / 'terrain.tif'
    with Image.open(caminho_dem) as im:
        try:
            scale = im.tag_v2[33550]
            tie = im.tag_v2[33922]
            keys = im.tag_v2[34735]
        except KeyError as exc:
            raise RuntimeError(
                f'DEM sem tag GeoTIFF obrigatória: {exc}') from exc
        if (len(scale) < 2 or not all(_numero(item) and item > 0
                                       for item in scale[:2])
                or len(tie) < 6
                or not all(_numero(item) for item in tie[:6])
                or len(keys) < 4 or not isinstance(keys[3], int)
                or keys[3] < 0 or len(keys) < 4 + keys[3] * 4):
            raise RuntimeError('DEM com scale/tiepoint/geokeys inválidos')
        entries = {keys[4 + i * 4]: list(keys[5 + i * 4:8 + i * 4])
                   for i in range(keys[3])}
        if entries.get(3072) != [0, 1, 3857]:
            raise RuntimeError('DEM precisa de EPSG3857; não presumir CRS')
        kind = entries.get(1025)
        if kind not in ([0, 1, 1], [0, 1, 2]):
            raise RuntimeError('Sem convenção raster Area/Point')
        pixel_is_point = kind == [0, 1, 2]
        shift = .5 if pixel_is_point else 0
        try:
            nodata = float(im.tag_v2[42113]) if 42113 in im.tag_v2 else None
        except (TypeError, ValueError) as exc:
            raise RuntimeError('DEM com nodata inválido') from exc
        if im.mode != 'F':
            raise RuntimeError('DEM float esperado')
        pixel = im.load()
        out = []
        for via in vias:
            points = []
            for ref in via['node_refs']:
                x, y = nodes[ref]['epsg3857']
                col = math.floor((x - tie[3]) / scale[0] + tie[0] + shift)
                row = math.floor((tie[4] - y) / scale[1] + tie[1] + shift)
                z = (pixel[col, row]
                     if 0 <= col < im.width and 0 <= row < im.height
                     else None)
                if z is not None and (not math.isfinite(z) or z == nodata):
                    z = None
                points.append({'node_id': ref,
                               'blender_xy': nodes[ref]['blender_xy'],
                               'dem_m': z})
            out.append({'osm_way_id': via['osm_way_id'],
                        'tags': tags[via['osm_way_id']],
                        'width_verified_m': None, 'points': points})
    with caminho_dem.open('rb') as stream:
        dem_sha256 = hashlib.file_digest(stream, 'sha256').hexdigest()
    return out, scale, pixel_is_point, dem_sha256


def inspecionar(raiz, captura):
    raiz = Path(raiz)
    captura = Path(captura)
    grafo = _ler_json(
        raiz / 'prototypes/threejs-water-lab/public/data/road_graph.json',
        'road_graph')
    estrutura = _ler_json(
        raiz / 'artifacts/structural-pipeline/mvp-centro-lacerda'
        / 'osm_structure.json',
        'osm_structure')
    nodes, vias = _validar_grafo(grafo)
    tags = _validar_estrutura(estrutura)
    # Proveniência validada antes de qualquer escrita: reprovação aqui
    # não deixa relatório novo nem um dos dois registros tocado.
    documentos = _validar_proveniencia(raiz, captura)
    out, scale, pixel_is_point, dem_sha256 = _amostrar_dem(
        captura, nodes, vias, tags)
    relatorio = {
        'capture_id': captura.name,
        'source_files': ['map.osm', 'terrain.tif'],
        'dem_sha256': dem_sha256,
        'dem_crs': 'EPSG:3857',
        'dem_resolution_projected_m': list(scale[:2]),
        'sampling_method': 'nearest pixel via GeoTIFF tiepoint/scale; '
                           + ('PixelIsPoint' if pixel_is_point
                              else 'PixelIsArea'),
        'ways': out,
        'vertical_fit_quality': 'insufficient; source sampling only, '
                                'not a road grade/width survey',
        'scene_changed': False,
    }
    uso = {
        'capture_id': captura.name,
        'report': 'docs/reports/blender/terrain_conceicao_source_check.json',
        'dem_sha256': dem_sha256,
        'purpose': 'revisão dos níveis das vias Montanha/Conceição; '
                   'sem aplicação automática do DEM',
        'source_modified': False,
        'road_widths_verified': False,
    }
    # Serializa tudo (allow_nan=False) antes de escrever qualquer arquivo.
    texto_relatorio = json.dumps(relatorio, ensure_ascii=False, indent=2,
                                 allow_nan=False)
    textos_proveniencia = {}
    for nome, documento in documentos.items():
        documento['latest_terrain_inspection'] = uso
        textos_proveniencia[nome] = json.dumps(
            documento, ensure_ascii=False, indent=2,
            allow_nan=False) + '\n'
    (raiz / 'docs/reports/blender/terrain_conceicao_source_check.json'
     ).write_text(texto_relatorio, encoding='utf8')
    for nome, texto in textos_proveniencia.items():
        (raiz / 'docs/reports/aleph/mvp-centro-lacerda' / nome
         ).write_text(texto, encoding='utf8')
    return relatorio


def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument('--capture', type=Path, required=True)
    args = parser.parse_args(argv)
    raiz = Path(__file__).resolve().parents[2]
    relatorio = inspecionar(raiz, args.capture)
    print(json.dumps(relatorio, ensure_ascii=False, allow_nan=False))
    return relatorio


if __name__ == '__main__':
    main()
