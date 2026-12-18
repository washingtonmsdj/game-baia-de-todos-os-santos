"""Cataloga as nove capturas fornecidas; sem pesquisa ou textura fotográfica."""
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
    ('b03b2ab2-aed9-4374-b1ff-50c989906cde', 'oblique_left', 'Paulo Gomes',
     'cartão fev/2019; rodapé jan/2019'),
    ('06c40270-c664-428f-b8d9-17fdf6697f1f', 'front', 'MuySandy OK',
     'dez/2019; vegetação e instalação natalina ocultam parte da fachada'),
    ('f97edae3-f69a-498b-8447-e0c5d64aeaa1', 'oblique_right', 'Ivan Newton',
     'mar/2020'),
    ('70840d30-aa99-4ec7-a73c-1a2533071258', 'right', 'Raul Guerrero Ávila',
     'out/2021'),
    ('a14cbfd6-07f5-49c2-a33f-3c938fd5a0f8', 'oblique_right',
     'Alexandre Sousa Santos', 'out/2022'),
    ('4392a820-701c-408b-afa5-ebf72f11097d', 'street_context', 'Lancha Salvador',
     'fev/2023'),
    ('6650de34-8d30-4771-989c-ee5412f856ca', 'panorama', 'carlos reis',
     'out/2019'),
    ('a384bf2b-19ce-4d43-8a9b-3e6b34dba903', 'front', 'Ricardo Silva',
     'nov/2018'),
    ('49b26637-ecdc-4d66-89f8-dec69989add9', 'detail', 'Francilene Fonseca',
     'out/2025; galerias sob a Prefeitura no lado oposto ao palácio'),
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
            and ('coverage' not in item or (
                isinstance(item['coverage'], list) and all(
                    isinstance(c, dict) and _texto(c.get('location_id'))
                    and _texto(c.get('view'))
                    for c in item['coverage'])))
            for item in media):
        raise RuntimeError(
            f'{path.name} inválido: media precisa ser lista de objetos com '
            'media_id/location_id/view/storage.sha256 texto não-vazio')
    for chave in ('media_id',):
        valores = [item[chave] for item in media]
        if len(set(valores)) != len(valores):
            raise RuntimeError(f'{path.name} inválido: {chave} duplicado')
    shas = [item['storage']['sha256'] for item in media]
    if len(set(shas)) != len(shas):
        raise RuntimeError(f'{path.name} inválido: storage.sha256 duplicado')
    return doc


def registrar(raiz=root, fonte=FONTE_PADRAO):
    area = raiz / 'world/areas/mvp-centro-lacerda'
    path = area / 'media-manifest.json'
    manifest = _carregar_manifesto(path)
    ids = []
    copias = []
    for stem, view, credit, date_note in ITEMS:
        src = fonte / ('codex-clipboard-' + stem + '.png')
        with src.open('rb') as f:
            sha = hashlib.file_digest(f, 'sha256').hexdigest()
        found = next((x for x in manifest['media']
                      if x['storage']['sha256'] == sha), None)
        if not found:
            loc = 'praca-tome-de-sousa' if view == 'detail' else 'palacio-rio-branco'
            logical = f'mvp-centro-lacerda/palacio-rio-branco/captura-{sha[:12]}.png'
            dst = raiz / 'world-reference' / logical
            if not dst.exists():
                copias.append((src, dst))
            found = {
                'media_id': f'{loc}-{view}-{sha[:12]}', 'location_id': loc,
                'source_type': 'other', 'usage_class': 'REFERENCIA_INTERNA',
                'view': view, 'capture': None,
                'storage': {'logical_path': logical, 'sha256': sha},
                'provenance': {
                    'source_name': 'Google Maps — captura enviada pelo '
                                   'usuário; crédito visível: ' + credit,
                    'license_status': 'unknown', 'license': None,
                    'source_url': 'https://www.google.com/maps/place/Elevador+Lacerda/',
                    'notes': 'Data indicada na interface: ' + date_note +
                             '; dia e pose não verificados.'},
                'notes': [
                    'Modelagem arquitetônica R30B34. Não usar como textura '
                    'de produção; nenhuma pesquisa nova.',
                    'Excluir pessoas, instalações temporárias e objetos que '
                    'ocultam elementos permanentes.']}
            manifest['media'].append(found)
        for loc, v in [('praca-tome-de-sousa', 'detail'),
                       ('elevador-lacerda', 'street_context')]:
            if (loc, v) != (found['location_id'], found['view']) and not any(
                    x['location_id'] == loc and x['view'] == v
                    for x in found.get('coverage', [])):
                found.setdefault('coverage', []).append(
                    {'location_id': loc, 'view': v,
                     'notes': 'Encosta, contenção e galerias visíveis; '
                              'dimensões não levantadas.'})
        ids.append(found['media_id'])
    manifest['media'].sort(
        key=lambda x: (x['location_id'], x['view'], x['media_id']))
    # Serializa antes de copiar/escrever: reprovação não deixa binário
    # copiado sem manifesto (nem NaN literal no JSON).
    texto_manifest = json.dumps(manifest, ensure_ascii=False, indent=2,
                                allow_nan=False) + '\n'
    texto_out = json.dumps(
        {'media_ids': ids, 'status': 'REFERENCIA_INTERNA'},
        indent=2, allow_nan=False)
    for src, dst in copias:
        dst.parent.mkdir(parents=True, exist_ok=True)
        if not dst.exists():
            shutil.copy2(src, dst)
    path.write_text(texto_manifest, encoding='utf8')
    out = raiz / 'artifacts/palacio-rio-branco/reference_pass.json'
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(texto_out, encoding='utf8')
    return ids


def main():
    ids = registrar()
    print(json.dumps({'registered_or_reused': len(ids), 'media_ids': ids}))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
