"""Reutiliza a foto já catalogada; adiciona cobertura sem duplicar a imagem."""
import json
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[2]
try:
    from tools.runtime.json_estrito import carregar_json_estrito
except ModuleNotFoundError:  # rodando de dentro de tools/references
    sys.path.insert(0, str(root))
    from tools.runtime.json_estrito import carregar_json_estrito

FOTO_ID = 'elevador-lacerda-panorama-783a31279c0d'
OSM_IDS = (1263035780, 1220650507, 1220650503)


def _carregar(path, chave, id_chave):
    # Parser estrito SSOT: "locations":[...],"locations":[] fazia a
    # última vencer no json.loads cru e a regravação apagava os locais
    # anteriores em silêncio (sonda 18/12); idem no manifesto de mídia.
    try:
        doc = carregar_json_estrito(path.read_text(encoding='utf8'))
    except (OSError, ValueError) as exc:
        raise RuntimeError(f'{path.name} inválido: {exc}') from exc
    itens = doc.get(chave) if isinstance(doc, dict) else None
    if not isinstance(itens, list) or not all(
            isinstance(item, dict)
            and isinstance(item.get(id_chave), str)
            and item[id_chave].strip()
            for item in itens):
        raise RuntimeError(
            f'{path.name} inválido: {chave} precisa ser lista de objetos '
            f'com {id_chave} texto não-vazio')
    ids = [item[id_chave] for item in itens]
    if len(set(ids)) != len(ids):
        raise RuntimeError(f'{path.name} inválido: {id_chave} duplicado')
    return doc


def registrar(raiz=root):
    area = raiz / 'world/areas/mvp-centro-lacerda'
    lp = area / 'locations.json'
    mp = area / 'media-manifest.json'
    d = _carregar(lp, 'locations', 'location_id')
    m = _carregar(mp, 'media', 'media_id')
    fotos = [x for x in m['media'] if x['media_id'] == FOTO_ID]
    if len(fotos) != 1:
        raise RuntimeError(
            f'media-manifest.json inválido: foto {FOTO_ID} '
            f'esperada 1 vez, achada {len(fotos)}')
    photo = fotos[0]
    coverage = photo.setdefault('coverage', [])
    if not isinstance(coverage, list) or not all(
            isinstance(item, dict)
            and isinstance(item.get('location_id'), str)
            and isinstance(item.get('view'), str)
            for item in coverage):
        raise RuntimeError(
            'media-manifest.json inválido: coverage da foto precisa ser '
            'lista de objetos com location_id/view texto')
    for oid in OSM_IDS:
        location = f'edificio-baixa-osm-{oid}'
        if not any(x['location_id'] == location for x in d['locations']):
            d['locations'].append({'location_id': location, 'name': f'Edifício Cidade Baixa — OSM {oid}', 'category': 'building', 'fidelity_class': 'B', 'priority': 4, 'model_status': 'modeling', 'reference_status': 'partial', 'osm': {'type': 'way', 'id': oid, 'verified': False}, 'position_wgs84': None, 'blender_binding': None, 'required_views': ['front', 'oblique_left', 'oblique_right', 'roof', 'street_context'], 'production_rules': {'geometry_must_be_realigned': False, 'manual_review_required': True, 'notes': ['Planta OSM existente preservada; correspondência fotográfica candidata.', 'Altura proporcional à foto, não medida; não aprovar com apenas a vista panorâmica.']}, 'notes': ['Passe R30B33, fonte B32; fachada observável na foto enviada pelo usuário.']})
        if not any(x['location_id'] == location and x['view'] == 'oblique_left' for x in coverage):
            coverage.append({'location_id': location, 'view': 'oblique_left', 'notes': 'Associação fotográfica candidata; implantação pela parcela existente, sem inventar footprint.'})
    # Serializa os dois antes de escrever qualquer um: reprovação não
    # deixa locations novo com manifesto velho (nem NaN literal no JSON).
    texto_locations = json.dumps(d, ensure_ascii=False, indent=2,
                                 allow_nan=False) + '\n'
    texto_manifest = json.dumps(m, ensure_ascii=False, indent=2,
                                allow_nan=False) + '\n'
    lp.write_text(texto_locations, encoding='utf8')
    mp.write_text(texto_manifest, encoding='utf8')


def main():
    registrar()
    print('Três locais candidatos e cobertura na mesma foto; nenhum binário duplicado ou aprovação nova.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
