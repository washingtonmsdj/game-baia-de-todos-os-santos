"""Amostra densamente o DEM-fonte ao longo da Rua da Misericórdia, sem alterar Blender."""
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

VIA_ALVO = 803899198
COORD_MAX_M = 50_000.0
EPSG3857_MAX_M = 20_037_508.342789244
MAX_AMOSTRAS = 1_000_000


def _numero(valor):
    return (isinstance(valor, (int, float)) and not isinstance(valor, bool)
            and math.isfinite(valor))


def _par(valor, rotulo, teto):
    if (not isinstance(valor, list) or len(valor) != 2
            or not all(_numero(item) and abs(item) <= teto
                       for item in valor)):
        raise RuntimeError(f'{rotulo} inválido: {valor!r}')
    return [float(valor[0]), float(valor[1])]


def _validar_grafo(grafo):
    if not isinstance(grafo, dict):
        raise RuntimeError('road_graph inválido: raiz não é objeto')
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
        nodes[node_id] = {
            'epsg3857': _par(no.get('epsg3857'),
                             f'epsg3857 do nó {node_id}', EPSG3857_MAX_M),
            'blender_xy': _par(no.get('blender_xy'),
                               f'blender_xy do nó {node_id}', COORD_MAX_M),
        }
    alvo = None
    vistos = set()
    for via in vias_brutas:
        if not isinstance(via, dict):
            raise RuntimeError('road_graph inválido: via não é objeto')
        osm_way_id = via.get('osm_way_id')
        if (not isinstance(osm_way_id, int)
                or isinstance(osm_way_id, bool) or osm_way_id <= 0):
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
        if osm_way_id == VIA_ALVO:
            alvo = refs
    if alvo is None:
        raise RuntimeError(f'road_graph sem a via alvo {VIA_ALVO}')
    return nodes, alvo


def _ler_grafo(raiz):
    caminho = (raiz / 'prototypes/threejs-water-lab/public/data'
               / 'road_graph.json')
    try:
        grafo = carregar_json_estrito(caminho.read_text(encoding='utf8'))
    except (OSError, UnicodeDecodeError, ValueError) as exc:
        raise RuntimeError(f'road_graph inválido {caminho}: {exc}') from exc
    return _validar_grafo(grafo)


def _validar_spacing(spacing_m):
    if not _numero(spacing_m) or spacing_m <= 0:
        raise RuntimeError(f'spacing-m inválido: {spacing_m!r}')
    return float(spacing_m)


def _abrir_dem(captura):
    caminho_dem = captura / 'terrain.tif'
    try:
        im = Image.open(caminho_dem)
    except (OSError, ValueError) as exc:
        raise RuntimeError(f'DEM ilegível {caminho_dem}: {exc}') from exc
    try:
        try:
            scale = im.tag_v2[33550]
            tie = im.tag_v2[33922]
            keys = im.tag_v2[34735]
        except KeyError as exc:
            raise RuntimeError(
                f'DEM sem tag GeoTIFF obrigatória: {exc}') from exc
        if (len(scale) < 2
                or not all(_numero(item) and item > 0
                           for item in scale[:2])
                or len(tie) < 6
                or not all(_numero(item) for item in tie[:6])
                or len(keys) < 4
                or not all(isinstance(item, int)
                           and not isinstance(item, bool) for item in keys)
                or keys[3] < 0 or len(keys) < 4 + keys[3] * 4):
            raise RuntimeError('DEM com scale/tiepoint/geokeys inválidos')
        entries = {}
        for i in range(keys[3]):
            chave = keys[4 + i * 4]
            if chave in entries:
                raise RuntimeError(f'DEM com geokey duplicada: {chave}')
            entries[chave] = list(keys[5 + i * 4:8 + i * 4])
        if entries.get(3072) != [0, 1, 3857]:
            raise RuntimeError('DEM precisa de EPSG:3857')
        kind = entries.get(1025)
        if kind not in ([0, 1, 1], [0, 1, 2]):
            raise RuntimeError('Convenção raster não suportada')
        try:
            nodata = float(im.tag_v2[42113]) if 42113 in im.tag_v2 else None
        except (TypeError, ValueError) as exc:
            raise RuntimeError('DEM com nodata inválido') from exc
        if im.mode != 'F':
            raise RuntimeError('DEM float esperado')
        return im, scale, tie, .5 if kind == [0, 1, 2] else 0, nodata
    except Exception:
        im.close()
        raise


def amostrar(raiz, captura, spacing_m=0.5):
    raiz = Path(raiz)
    captura = Path(captura)
    spacing_m = _validar_spacing(spacing_m)
    nodes, refs = _ler_grafo(raiz)

    # Segmentos e total de amostras validados antes de abrir o DEM:
    # espaçamento minúsculo não vira bilhões de linhas em memória.
    segmentos = []
    total_amostras = 0
    for seg in range(len(refs) - 1):
        a, b = nodes[refs[seg]], nodes[refs[seg + 1]]
        ax, ay = a['epsg3857']
        bx, by = b['epsg3857']
        length = math.hypot(bx - ax, by - ay)
        if not math.isfinite(length) or length <= 0:
            raise RuntimeError(
                f'road_graph inválido: segmento degenerado {seg} '
                f'da via {VIA_ALVO}')
        steps = max(1, math.ceil(length / spacing_m))
        total_amostras += steps if seg else steps + 1
        if total_amostras > MAX_AMOSTRAS:
            raise RuntimeError(
                f'spacing-m gera amostras demais: > {MAX_AMOSTRAS}')
        segmentos.append((a, b, length, steps))

    caminho_dem = captura / 'terrain.tif'
    im, scale, tie, shift, nodata = _abrir_dem(captura)
    with im:
        pix = im.load()

        def sample(x, y):
            col = (x - tie[3]) / scale[0] + tie[0] + shift
            row = (tie[4] - y) / scale[1] + tie[1] + shift
            # bilinear in raster index space; reject outside/nodata.
            if not (math.isfinite(col) and math.isfinite(row)
                    and 0 <= col < im.width - 1
                    and 0 <= row < im.height - 1):
                return None
            c0 = math.floor(col)
            r0 = math.floor(row)
            tx = col - c0
            ty = row - r0
            vals = []
            for rr in (r0, r0 + 1):
                rowv = []
                for cc in (c0, c0 + 1):
                    z = float(pix[cc, rr])
                    if not math.isfinite(z) or z == nodata:
                        return None
                    rowv.append(z)
                vals.append(rowv)
            z0 = vals[0][0] * (1 - tx) + vals[0][1] * tx
            z1 = vals[1][0] * (1 - tx) + vals[1][1] * tx
            return z0 * (1 - ty) + z1 * ty

        rows = []
        cumulative = 0.0
        for seg, (a, b, length, steps) in enumerate(segmentos):
            ax, ay = a['epsg3857']
            bx, by = b['epsg3857']
            abx, aby = bx - ax, by - ay
            bx0, by0 = a['blender_xy']
            bx1, by1 = b['blender_xy']
            for i in range(steps + 1):
                if seg and i == 0:
                    continue
                t = i / steps
                x = ax + abx * t
                y = ay + aby * t
                blender = [bx0 + (bx1 - bx0) * t,
                           by0 + (by1 - by0) * t]
                dist = cumulative + length * t
                rows.append({'segment': seg, 'fraction': t,
                             'distance_m': dist, 'epsg3857': [x, y],
                             'blender_xy': blender, 'dem_m': sample(x, y)})
            cumulative += length
    valid = [r for r in rows if r['dem_m'] is not None]
    if not valid:
        raise RuntimeError(
            'DEM sem amostra válida ao longo da via alvo; '
            'nada gravado')
    grades = []
    for a, b in zip(valid, valid[1:]):
        dd = b['distance_m'] - a['distance_m']
        if dd > 0:
            grades.append((b['dem_m'] - a['dem_m']) / dd)
    try:
        with caminho_dem.open('rb') as stream:
            dem_sha256 = hashlib.file_digest(stream, 'sha256').hexdigest()
    except OSError as exc:
        raise RuntimeError(f'DEM ilegível {caminho_dem}: {exc}') from exc
    report = {
        'schema': 'boas/misericordia-dem-profile-v1',
        'capture_id': captura.name,
        'dem_sha256': dem_sha256,
        'osm_way_id': VIA_ALVO, 'node_refs': refs,
        'spacing_requested_m': spacing_m,
        'sampling_method': 'bilinear GeoTIFF EPSG:3857; source shape only, '
                           'absolute vertical fit not approved',
        'rows': rows,
        'summary': {'samples': len(rows), 'valid': len(valid),
                    'distance_m': cumulative,
                    'z_min_m': min(r['dem_m'] for r in valid),
                    'z_max_m': max(r['dem_m'] for r in valid),
                    'max_abs_local_grade':
                        max(abs(x) for x in grades) if grades else None},
        'scene_changed': False, 'approved_as_absolute_elevation': False,
    }
    # Serializa (allow_nan=False) antes de tocar a saída: reprovação
    # não deixa perfil novo nem apaga o anterior.
    texto = json.dumps(report, ensure_ascii=False, indent=2,
                       allow_nan=False) + '\n'
    out = raiz / 'artifacts/roads/rondesp/misericordia_dem_profile.json'
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(texto, encoding='utf8')
    return report


def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument('--capture', type=Path, required=True)
    parser.add_argument('--spacing-m', type=float, default=0.5)
    args = parser.parse_args(argv)
    raiz = Path(__file__).resolve().parents[2]
    report = amostrar(raiz, args.capture, args.spacing_m)
    print(json.dumps(report['summary'], ensure_ascii=False,
                     allow_nan=False))
    return report


if __name__ == '__main__':
    main()
