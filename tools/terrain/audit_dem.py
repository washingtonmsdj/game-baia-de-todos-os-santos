#!/usr/bin/env python3
"""Audita um DEM/GeoTIFF e exporta metadados estruturais/proveniência.

Tenta rasterio primeiro; se indisponível, usa `gdalinfo -json`. Não modifica o raster.
Com `--statistics`, calcula/solicita estatísticas verticais sem reamostrar o DEM.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import shutil
import subprocess
import sys
from pathlib import Path

try:
    from tools.runtime.json_estrito import carregar_json_estrito
except ImportError:  # script rodado de dentro de tools/terrain
    sys.path.insert(0, os.path.dirname(os.path.dirname(
        os.path.dirname(os.path.abspath(__file__)))))
    from tools.runtime.json_estrito import carregar_json_estrito  # noqa: E402


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def normalize_crs(value) -> str | None:
    if not isinstance(value, str):
        return None
    return value.strip() or None


def _numero_finito(value) -> float | None:
    """Número de verdade finito (sem bool/texto); senão None."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    try:
        numero = float(value)
    except OverflowError:
        return None
    return numero if math.isfinite(numero) else None


def _campo_numero(value, nome: str):
    """Campo presente do gdalinfo: finito ou reprovação nomeada."""
    if value is None:
        return None
    numero = _numero_finito(value)
    if numero is None:
        raise ValueError(f"gdalinfo: {nome} não é número finito: {value!r}")
    return numero


def _vetor_numerico(value, tamanho: int, nome: str) -> list:
    if value is None:
        return [None] * tamanho
    if not isinstance(value, list) or len(value) != tamanho:
        raise ValueError(f"gdalinfo: {nome} não é lista de {tamanho} números")
    return [_campo_numero(item, nome) for item in value]


def rasterio_statistics(dataset) -> dict | None:
    if dataset.count < 1:
        return None
    valid_count = 0
    total = 0.0
    total_sq = 0.0
    minimum = None
    maximum = None
    for _, window in dataset.block_windows(1):
        values = dataset.read(1, window=window, masked=True).compressed()
        if values.size == 0:
            continue
        block_min = float(values.min())
        block_max = float(values.max())
        minimum = block_min if minimum is None else min(minimum, block_min)
        maximum = block_max if maximum is None else max(maximum, block_max)
        valid_count += int(values.size)
        total += float(values.sum(dtype="float64"))
        total_sq += float((values.astype("float64") ** 2).sum())
    if valid_count == 0:
        return {"valid_pixel_count": 0, "minimum_m": None, "maximum_m": None, "mean_m": None, "stddev_m": None}
    mean = total / valid_count
    variance = max(0.0, total_sq / valid_count - mean * mean)
    return {
        "valid_pixel_count": valid_count,
        "minimum_m": minimum,
        "maximum_m": maximum,
        "mean_m": mean,
        "stddev_m": math.sqrt(variance),
    }


def from_rasterio(path: Path, statistics: bool = False) -> dict | None:
    try:
        import rasterio  # type: ignore
    except ImportError:
        return None
    with rasterio.open(path) as dataset:
        bounds = dataset.bounds
        transform = dataset.transform
        result = {
            "backend": "rasterio",
            "driver": dataset.driver,
            "width": dataset.width,
            "height": dataset.height,
            "band_count": dataset.count,
            "dtype": list(dataset.dtypes),
            "crs": normalize_crs(dataset.crs),
            # nodata NaN do rasterio vira null declarado: NaN literal no
            # relatório é JSON que o runtime rejeita.
            "nodata": [_numero_finito(v) for v in dataset.nodatavals],
            "bounds": {"left": bounds.left, "bottom": bounds.bottom, "right": bounds.right, "top": bounds.top},
            "pixel_size": {"x": abs(transform.a), "y": abs(transform.e)},
            "transform": [transform.a, transform.b, transform.c, transform.d, transform.e, transform.f],
            "vertical_statistics": rasterio_statistics(dataset) if statistics else None,
        }
        return result


def gdal_band_statistics(band: dict) -> dict | None:
    if not isinstance(band, dict):
        raise ValueError("gdalinfo: banda não é objeto")
    metadata = band.get("metadata") or {}
    if not isinstance(metadata, dict):
        raise ValueError("gdalinfo: metadata da banda não é objeto")
    flat = {}
    for value in metadata.values():
        if isinstance(value, dict):
            flat.update(value)
    def number(key):
        if key not in flat or isinstance(flat[key], bool):
            return None
        try:
            numero = float(flat[key])
        except (TypeError, ValueError, OverflowError):
            return None
        # "nan"/"inf" em texto passavam pelo float() e saíam literais
        # no relatório; estatística não-finita é ausência declarada.
        return numero if math.isfinite(numero) else None
    minimum = number("STATISTICS_MINIMUM")
    maximum = number("STATISTICS_MAXIMUM")
    mean = number("STATISTICS_MEAN")
    stddev = number("STATISTICS_STDDEV")
    if all(value is None for value in (minimum, maximum, mean, stddev)):
        return None
    return {"valid_pixel_count": None, "minimum_m": minimum, "maximum_m": maximum, "mean_m": mean, "stddev_m": stddev}


def parse_gdalinfo_json(data: dict) -> dict:
    # Estrutura presente mas quebrada reprova nomeada: size curto,
    # bands não-lista ou geoTransform texto crashavam com
    # IndexError/AttributeError/TypeError opacos, e bounds/stats
    # NaN atravessavam para o relatório (sonda 18/12). Campo ausente
    # segue null declarado, como antes.
    if not isinstance(data, dict):
        raise ValueError("gdalinfo: raiz não é objeto")
    size_bruto = data.get("size")
    if size_bruto is None:
        size = [None, None]
    elif (not isinstance(size_bruto, list) or len(size_bruto) != 2
          or any(isinstance(v, bool) or not isinstance(v, int) or v < 0
                 for v in size_bruto)):
        raise ValueError(f"gdalinfo: size inválido: {size_bruto!r}")
    else:
        size = size_bruto
    geo = _vetor_numerico(data.get("geoTransform"), 6, "geoTransform")
    corners = data.get("cornerCoordinates") or {}
    if not isinstance(corners, dict):
        raise ValueError("gdalinfo: cornerCoordinates não é objeto")
    lower_left = _vetor_numerico(corners.get("lowerLeft"), 2, "lowerLeft")
    upper_right = _vetor_numerico(corners.get("upperRight"), 2, "upperRight")
    bands = data.get("bands") or []
    if not isinstance(bands, list) or any(not isinstance(b, dict) for b in bands):
        raise ValueError("gdalinfo: bands não é lista de objetos")
    coord = data.get("coordinateSystem") or {}
    if not isinstance(coord, dict):
        raise ValueError("gdalinfo: coordinateSystem não é objeto")
    driver = data.get("driverShortName") or data.get("driverLongName")
    return {
        "backend": "gdalinfo",
        "driver": driver if isinstance(driver, str) and driver else None,
        "width": size[0],
        "height": size[1],
        "band_count": len(bands),
        "dtype": [band.get("type") if isinstance(band.get("type"), str) else None
                  for band in bands],
        "crs": normalize_crs(coord.get("wkt")),
        "nodata": [_campo_numero(band.get("noDataValue"), "noDataValue")
                   for band in bands],
        "bounds": {
            "left": lower_left[0],
            "bottom": lower_left[1],
            "right": upper_right[0],
            "top": upper_right[1],
        },
        "pixel_size": {
            "x": abs(geo[1]) if geo[1] is not None else None,
            "y": abs(geo[5]) if geo[5] is not None else None,
        },
        "transform": geo,
        "vertical_statistics": gdal_band_statistics(bands[0]) if bands else None,
    }

def from_gdal(path: Path, statistics: bool = False) -> dict | None:
    executable = shutil.which("gdalinfo")
    if not executable:
        return None
    command = [executable, "-json"]
    if statistics:
        command.append("-stats")
    command.append(str(path))
    proc = subprocess.run(command, capture_output=True, text=True)
    if proc.returncode != 0:
        raise SystemExit(
            f"gdalinfo falhou (rc={proc.returncode}): {proc.stderr.strip()[:200]}")
    # Parser estrito SSOT: chave duplicada fazia a última vencer
    # (driver trocado em silêncio) e NaN/Infinity saíam literais no
    # relatório de proveniência (sonda 18/12).
    try:
        return parse_gdalinfo_json(carregar_json_estrito(proc.stdout))
    except ValueError as exc:
        raise SystemExit(f"saída do gdalinfo inválida: {exc}") from exc


def projected_extent(meta: dict) -> dict | None:
    bounds = meta.get("bounds") if isinstance(meta, dict) else None
    if not isinstance(bounds, dict):
        return None
    # Só número de verdade finito: texto/bool coagidos pelo float()
    # inventavam extensão, e bound inf gerava área inf (sonda 18/12).
    valores = [_numero_finito(bounds.get(k))
               for k in ("left", "bottom", "right", "top")]
    if any(v is None for v in valores):
        return None
    left, bottom, right, top = valores
    width, height = right - left, top - bottom
    area = width * height
    if width < 0 or height < 0 or not math.isfinite(area):
        return None
    return {"width_m_projected": width, "height_m_projected": height, "area_m2_projected": area}


def audit(path: Path, statistics: bool = False) -> dict:
    meta = from_rasterio(path, statistics=statistics) or from_gdal(path, statistics=statistics)
    if meta is None:
        raise SystemExit(
            "Não foi possível auditar o DEM: instale `rasterio` ou disponibilize `gdalinfo` no PATH. "
            "O script não tenta interpretar TIFF geoespacial parcialmente."
        )
    warnings = []
    crs = (meta.get("crs") or "").upper()
    if "3857" not in crs and "WEB MERCATOR" not in crs and "PSEUDO-MERCATOR" not in crs:
        warnings.append("CRS não identificado como EPSG:3857/Web Mercator; conferir contra o manifest Aleph.")
    if not meta.get("width") or not meta.get("height"):
        warnings.append("Dimensões do raster não foram obtidas.")
    pixel = meta.get("pixel_size") or {}
    if pixel.get("x") is None or pixel.get("y") is None:
        warnings.append("Resolução/pixel size não foi obtida.")
    stats = meta.get("vertical_statistics")
    if statistics and stats is None:
        warnings.append("Estatísticas verticais foram solicitadas, mas o backend não as retornou.")
    if stats and stats.get("minimum_m") is not None and stats.get("maximum_m") is not None:
        if stats["minimum_m"] < -500 or stats["maximum_m"] > 1000:
            warnings.append("Faixa de elevação incomum para o recorte; revisar nodata, unidade ou artefatos do DEM.")

    return {
        "schema": "bay-of-all-saints/dem-audit-v2",
        "source": {
            "path": str(path.resolve()),
            "filename": path.name,
            "size_bytes": path.stat().st_size,
            "sha256": sha256_file(path),
        },
        "metadata": meta,
        "projected_extent": projected_extent(meta),
        "statistics_requested": statistics,
        "warnings": warnings,
        "notes": [
            "Nenhuma elevação foi corrigida, suavizada ou reamostrada.",
            "EPSG:3857 mede o raster em coordenadas projetadas; métricas horizontais servem para QA estrutural e não substituem levantamento local.",
            "O terrain.tif histórico do Aleph é composto a partir dos Mapzen/Tilezen Terrain Tiles no bucket público elevation-tiles-prod.",
            "A origem/licença dos dados de elevação subjacentes deve permanecer registrada separadamente da licença do software Aleph.",
        ],
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Audita CRS, bounds, resolução, hash e opcionalmente estatísticas de um terrain.tif/DEM.")
    parser.add_argument("--dem", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--statistics", action="store_true", help="calcular/solicitar min, max, média e desvio sem reamostrar")
    args = parser.parse_args()
    if not args.dem.is_file():
        raise SystemExit(f"DEM não encontrado: {args.dem}")
    payload = audit(args.dem, statistics=args.statistics)
    # Serializa antes de escrever, sem NaN/Infinity literais: valor
    # não-finito do backend reprova nomeado sem gravar parcial.
    try:
        texto = json.dumps(payload, ensure_ascii=False, indent=2,
                           allow_nan=False) + "\n"
        resumo = json.dumps({
            "source": payload["source"],
            "metadata": payload["metadata"],
            "projected_extent": payload["projected_extent"],
        }, ensure_ascii=False, indent=2, allow_nan=False)
    except ValueError as exc:
        raise SystemExit(f"auditoria com valor não-finito: {exc}") from exc
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(texto, encoding="utf-8")
    print(resumo)
    for warning in payload["warnings"]:
        print(f"WARNING: {warning}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
