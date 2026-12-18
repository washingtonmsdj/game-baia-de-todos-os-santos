"""Três referências novas fornecidas pelo usuário; somente referência interna."""
import hashlib
import json
import shutil
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[2]
try:
    from tools.runtime.json_estrito import carregar_json_estrito
except ModuleNotFoundError:  # rodando de dentro de tools/references
    sys.path.insert(0, str(root))
    from tools.runtime.json_estrito import carregar_json_estrito

FONTE_PADRAO = Path('C:/Users/TONECOS/AppData/Local/Temp')
ITEMS = [
    ('7b789140-cfe0-4cff-a0c3-fe69e2d990cc', 'detail', 'Paula Monte Verde',
     'Vídeo jan/2023; frame da fachada envidraçada do apoio'),
    ('6eca5fd8-fe2b-4119-ba9b-9fd790c08508', 'panorama',
     'Arnaldo Rodrigues do Prado',
     'Cartão out/2019; rodapé nov/2019; datas divergentes'),
    ('54231ad7-4d0c-4a7c-9611-8761089062aa', 'street_context',
     'Esteban Brandan (Alma de Aventuras)',
     'Cartão mar/2019; rodapé fev/2018; datas divergentes'),
]


def _texto(valor):
    return isinstance(valor, str) and bool(valor.strip())


def _carregar_manifesto(path):
    # Parser estrito SSOT: "media":[...],"media":[] fazia a última vencer
    # no json.loads cru e a regravação apagava o manifesto anterior em
    # silêncio (sonda 18/12); idem "license_status" duplicado virando o
    # carimbo que a regravação preserva.
    try:
        doc = carregar_json_estrito(path.read_text(encoding='utf8'))
    except (OSError, ValueError) as exc:
        raise RuntimeError(f'{path.name} inválido: {exc}') from exc
    media = doc.get('media') if isinstance(doc, dict) else None
    if not isinstance(media, list) or not all(
            isinstance(item, dict)
            and _texto(item.get('media_id'))
            and _texto(item.get('location_id'))
            and _texto(item.get('view'))
            and isinstance(item.get('storage'), dict)
            and _texto(item['storage'].get('sha256'))
            for item in media):
        raise RuntimeError(
            f'{path.name} inválido: media precisa ser lista de objetos com '
            'media_id/location_id/view/storage.sha256 texto não-vazio')
    ids = [item['media_id'] for item in media]
    if len(set(ids)) != len(ids):
        raise RuntimeError(f'{path.name} inválido: media_id duplicado')
    shas = [item['storage']['sha256'] for item in media]
    if len(set(shas)) != len(shas):
        raise RuntimeError(f'{path.name} inválido: storage.sha256 duplicado')
    return doc


def registrar(raiz=root, fonte=FONTE_PADRAO):
    path = raiz / 'world/areas/mvp-centro-lacerda/media-manifest.json'
    r = _carregar_manifesto(path)
    ids = []
    copias = []
    for stem, view, credit, date in ITEMS:
        src = fonte / f'codex-clipboard-{stem}.png'
        with src.open('rb') as f:
            sha = hashlib.file_digest(f, 'sha256').hexdigest()
        item = next((x for x in r['media']
                     if x['storage']['sha256'] == sha), None)
        if not item:
            logical = f'mvp-centro-lacerda/elevador-lacerda/detalhe-{sha[:12]}.png'
            dst = raiz / 'world-reference' / logical
            if not dst.exists():
                copias.append((src, dst))
            item = {
                'media_id': f'elevador-lacerda-{view}-{sha[:12]}',
                'location_id': 'elevador-lacerda', 'source_type': 'other',
                'usage_class': 'REFERENCIA_INTERNA', 'view': view,
                'capture': None,
                'storage': {'logical_path': logical, 'sha256': sha},
                'provenance': {
                    'source_name': 'Google Maps — captura enviada pelo '
                                   'usuário; crédito visível: ' + credit,
                    'license_status': 'unknown', 'license': None,
                    'source_url': 'https://www.google.com/maps/place/Elevador+Lacerda/',
                    'notes': date + '. Pose e dimensões não verificadas.'},
                'coverage': [{
                    'location_id': 'praca-tome-de-sousa',
                    'view': 'street_context',
                    'notes': 'Galerias, barranco e contenção visíveis.'}],
                'notes': [
                    'Corrigir proporções e estrutura; nenhuma licença de '
                    'textura de produção. Não reproduzir pessoas, obras, '
                    'veículos ou instalações temporárias.']}
            r['media'].append(item)
        ids.append(item['media_id'])
    r['media'].sort(key=lambda x: (x['location_id'], x['view'], x['media_id']))
    # Serializa antes de copiar/escrever: reprovação não deixa binário
    # copiado sem manifesto (nem NaN literal no JSON).
    texto_manifest = json.dumps(r, ensure_ascii=False, indent=2,
                                allow_nan=False) + '\n'
    texto_out = json.dumps(
        {'media_ids': ids, 'usage_class': 'REFERENCIA_INTERNA'},
        ensure_ascii=False, indent=2, allow_nan=False) + '\n'
    for src, dst in copias:
        dst.parent.mkdir(parents=True, exist_ok=True)
        if not dst.exists():
            shutil.copy2(src, dst)
    path.write_text(texto_manifest, encoding='utf8')
    out = raiz / 'artifacts/palacio-rio-branco/reference_detail_r35.json'
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(texto_out, encoding='utf8')
    return ids


def main():
    ids = registrar()
    print(json.dumps({'media_ids': ids}, ensure_ascii=False))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
