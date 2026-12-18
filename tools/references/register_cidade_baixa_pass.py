"""Cataloga a referência enviada e os locais deste passe de modelagem."""
import hashlib
import json
import shutil
import subprocess
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[2]
try:
    from tools.runtime.json_estrito import carregar_json_estrito
except ModuleNotFoundError:  # rodando de dentro de tools/references
    sys.path.insert(0, str(root))
    from tools.runtime.json_estrito import carregar_json_estrito

FONTE_PADRAO = Path(
    'C:/Users/TONECOS/AppData/Local/Temp/'
    'codex-clipboard-e7c81af1-89b9-4c0f-bf7c-63445fc4739c.png')
OSM_IDS = (1263035779, 1220650665, 1220650754, 1220650857, 1220650885,
           1220650874, 574235995, 574235997)
ITEMS = [('monumento-mario-cravo',
          'Fonte da Rampa do Mercado — Monumento Mário Cravo',
          'monument', None)] + [
    (f'edificio-baixa-osm-{oid}',
     f'Edifício junto ao acesso inferior do Lacerda — OSM {oid}',
     'building', oid) for oid in OSM_IDS]


def _texto(valor):
    return isinstance(valor, str) and bool(valor.strip())


def _carregar(path, chave, id_chave, extra=None):
    # Parser estrito SSOT: "locations":[...],"locations":[] fazia a
    # última vencer no json.loads cru e a regravação apagava os locais
    # anteriores em silêncio (sonda 18/12); idem no manifesto de mídia,
    # onde "license_status" duplicado virava o carimbo preservado.
    try:
        doc = carregar_json_estrito(path.read_text(encoding='utf8'))
    except (OSError, ValueError) as exc:
        raise RuntimeError(f'{path.name} inválido: {exc}') from exc
    itens = doc.get(chave) if isinstance(doc, dict) else None
    if not isinstance(itens, list) or not all(
            isinstance(item, dict) and _texto(item.get(id_chave))
            and (extra is None or extra(item))
            for item in itens):
        raise RuntimeError(
            f'{path.name} inválido: {chave} precisa ser lista de objetos '
            f'com {id_chave} texto não-vazio')
    ids = [item[id_chave] for item in itens]
    if len(set(ids)) != len(ids):
        raise RuntimeError(f'{path.name} inválido: {id_chave} duplicado')
    return doc


def registrar(raiz=root, fonte=FONTE_PADRAO):
    area = raiz / 'world/areas/mvp-centro-lacerda'
    lp = area / 'locations.json'
    # Valida os dois documentos antes de escrever qualquer um: o fluxo
    # antigo gravava locations e só depois lia o manifesto/fonte.
    d = _carregar(lp, 'locations', 'location_id')
    manifest = _carregar(
        area / 'media-manifest.json', 'media', 'media_id',
        extra=lambda item: isinstance(item.get('storage'), dict)
        and _texto(item['storage'].get('sha256')))
    shas = [item['storage']['sha256'] for item in manifest['media']]
    if len(set(shas)) != len(shas):
        raise RuntimeError(
            'media-manifest.json inválido: storage.sha256 duplicado')
    dst = (raiz / 'world-reference/mvp-centro-lacerda/cidade-baixa/'
           'user-googlemaps-panorama-2018.png')
    with fonte.open('rb') as f:
        sha = hashlib.file_digest(f, 'sha256').hexdigest()
    ja_catalogada = any(v['storage']['sha256'] == sha
                        for v in manifest['media'])
    if not ja_catalogada and dst.exists():
        with dst.open('rb') as f:
            if hashlib.file_digest(f, 'sha256').hexdigest() != sha:
                raise RuntimeError('Não sobrescrever outra referência')
    for loc_id, name, category, osm in ITEMS:
        if any(v['location_id'] == loc_id for v in d['locations']):
            continue
        d['locations'].append({
            'location_id': loc_id, 'name': name, 'category': category,
            'fidelity_class': 'A' if category == 'monument' else 'B',
            'priority': 4, 'model_status': 'modeling',
            'reference_status': 'partial',
            'osm': {'type': 'way', 'id': osm, 'verified': False}
                   if osm else None,
            'position_wgs84': None, 'blender_binding': None,
            'required_views': (
                ['front', 'oblique_left', 'oblique_right', 'roof',
                 'street_context'] if osm else
                ['front', 'left', 'right', 'oblique_left', 'oblique_right',
                 'street_context', 'detail']),
            'production_rules': {
                'geometry_must_be_realigned': False,
                'manual_review_required': True,
                'notes': [
                    'Preservar implantação existente; leitura arquitetônica '
                    'fotográfica candidata, sem altura levantada.',
                    'Não promover approved sem vistas suficientes e '
                    'comparação direta.']},
            'notes': ['Passe R30B31; referência panorâmica fornecida '
                      'pelo usuário.']})
    texto_locations = json.dumps(d, ensure_ascii=False, indent=2,
                                 allow_nan=False) + '\n'
    lp.write_text(texto_locations, encoding='utf8')
    if not ja_catalogada:
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(fonte, dst)
        cmd = [sys.executable,
               str(raiz / 'tools/references/register_media.py'),
               '--area', 'mvp-centro-lacerda',
               '--location', 'elevador-lacerda',
               '--file', str(dst),
               '--media-root', str(raiz / 'world-reference'),
               '--view', 'panorama', '--source-type', 'other',
               '--usage-class', 'REFERENCIA_INTERNA',
               '--source-name',
               'Google Maps — captura enviada pelo usuário; foto creditada '
               'a Esteban Brandan (Alma de Aventuras)',
               '--source-url',
               'https://www.google.com/maps/place/Elevador+Lacerda/',
               '--license-status', 'unknown',
               '--notes',
               'Vista histórica: rodapé indica fevereiro de 2018; cartão '
               'indica março de 2019. Data exata não confirmada. Não usar '
               'como textura de produção.']
        for loc, view in (
                [('corredor-cidade-baixa', 'street_context'),
                 ('praca-cairu', 'street_context'),
                 ('monumento-mario-cravo', 'oblique_left')] +
                [(loc_id, 'oblique_left')
                 for loc_id, _, _, osm in ITEMS if osm]):
            cmd += ['--covers', loc + ':' + view]
        subprocess.run(cmd, cwd=raiz, check=True)


def main():
    registrar()
    print('Locais e referência panorâmica catalogados; '
          'nenhuma aprovação de asset.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
