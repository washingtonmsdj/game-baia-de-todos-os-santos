"""Valida o grafo de proveniência: todo par caminho+sha256 carimbado em
public/data/**, public/world/** e world/** tem de bater com o arquivo em
disco (oid de
ponteiro LFS conta como o hash do objeto). Inclui o gate do drape das
travessias: crossing-geometry.json tem de estar drapado em relação às
superfícies vigentes (regenerar sem o 2º passo reprova, não degrada
calado). Fail-closed, stdlib apenas.

Uso: python tools/runtime/validar_proveniencia.py [--root <repo>]
Exit 0 = grafo íntegro; 1 = defasado/ausente (lista nominal); 2 = uso.
"""
import argparse, hashlib, json, re, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from tools.runtime.lfs_pointer import read_lfs_pointer
from tools.runtime.json_estrito import carregar_json_estrito
from tools.runtime.drape_crossing_geometry import drape, load_surfaces

SHA = re.compile(r'^[0-9a-fA-F]{64}$')
CHAVES_SHA = ('sha256', 'source_sha256', 'export_sha256')
CHAVES_CAMINHO = ('file', 'source_file', 'arquivo', 'path')
# Histórico declarado, não é dado de runtime: caminhos absolutos de outra
# máquina, mantidos como registro. Qualquer outra exceção entra aqui com
# motivo, nunca como skip silencioso.
ALLOWLIST = {
    'world/areas/mvp-centro-lacerda/aleph-quality-source.json':
        'registro histórico Aleph (caminhos absolutos); não alimenta runtime',
}
# Carimbos cujo destino é artefato declarado fora do Git (ausente na VM/CI
# por desenho, com nota no próprio JSON). Por trilha, para não esconder
# defasado real no mesmo arquivo. Se o artefato entrar no repo, remover.
ALLOWLIST_TRILHA = {
    ('prototypes/threejs-water-lab/public/data/shore-edge.json', '/source/sha256'):
        'official_surfaces.json (14 MB) fora do Git; regenerar costa no PC',
    ('world/areas/mvp-centro-lacerda/authored-streets/mvp-network.report.json', '/bulk/sha256'):
        'bulk declarado fora do Git (artifacts/); nota no próprio report',
    ('world/areas/mvp-centro-lacerda/authored-streets/mvp-network.report.json', '/provenance/inputs[1]/sha256'):
        'official_surfaces.json fora do Git; idem shore-edge',
    # Report é registro da geração da rede (rev. candidata): entradas
    # mudaram nas ondas sem regenerar a rede (documento-fonte fora do
    # Git, rev. 8-10 não sincronizadas). Carimbo histórico declarado;
    # remover quando a rede regenerar e o report for reemitido.
    ('world/areas/mvp-centro-lacerda/authored-streets/mvp-network.report.json', '/provenance/inputs[2]/sha256'):
        'road_graph mudou após a geração registrada; regenerar rede pendente (D8)',
    ('world/areas/mvp-centro-lacerda/authored-streets/mvp-network.report.json', '/provenance/inputs[3]/sha256'):
        'transport-network mudou após a geração registrada; idem inputs[2]',
    # marcos.json só regenera com o GLB da cidade materializado
    # (ponteiro LFS na VM/CI); locations.json mudou desde a geração.
    ('prototypes/threejs-water-lab/public/data/marcos.json', '/sources[2]/sha256'):
        'locations.json mudou; regenerar marcos exige GLB materializado (LFS/D1)',
    ('world/vehicles/hilux-dimensions.json', '/media_acquisition[0]/sha256'):
        'mídia REFERENCIA_INTERNA, licença pendente, fora do repo',
    ('world/vehicles/hilux-dimensions.json', '/media_acquisition[2]/sha256'):
        'mídia REFERENCIA_INTERNA, licença pendente, fora do repo',
    # source descritivo sem source_file no dado atual; o hash confere com
    # foundation_runtime.json (verificado 17/12) e o gerador já emite
    # source_file — entra na próxima regeneração, junto do carimbo da
    # costa que hasheia este arquivo (editar só o metadado quebraria o
    # grafo sem regenerar a costa).
    ('prototypes/threejs-water-lab/public/data/water-polygon.json',
     '/source_sha256'):
        'hash = foundation_runtime.json; source_file na próxima regeneração',
    # map.osm da captura Aleph vive fora do Git (D1); carimbo é o registro.
    ('world/areas/mvp-centro-lacerda/transport-network.json', '/source/sha256'):
        'map.osm da captura Aleph fora do Git; receita D7 pendente',
    # Hashes históricos de revisão .blend sem campo de caminho no registro;
    # conferem com blender-revisions.json (B40/B41) e o oid LFS dos .blend.
    ('world/areas/mvp-centro-lacerda/road-corrections.json',
     '/issues[188]/acceptance/source_sha256'):
        'hash histórico R30B.40; ver blender-revisions.json',
    ('world/areas/mvp-centro-lacerda/road-corrections.json',
     '/issues[188]/history[2]/evidence/source_sha256'):
        'hash histórico R30B.40; ver blender-revisions.json',
    ('world/areas/mvp-centro-lacerda/road-corrections.json',
     '/applied_corrections[2]/before/source_sha256'):
        'hash histórico R30B.40; ver blender-revisions.json',
    ('world/areas/mvp-centro-lacerda/road-corrections.json',
     '/applied_corrections[2]/after/source_sha256'):
        'hash histórico R30B.41; ver blender-revisions.json',
    # Overlay de costura: carimbo da geração (grafo 456 nós/435 arestas);
    # grafo regenerou depois (459/442) e os endpoints seguem vivos e sem
    # duplicar (conferido 17/12) — revalidar a costura na próxima geração
    # do grafo e reemitir o overlay com o carimbo novo.
    ('prototypes/threejs-water-lab/public/world/'
     'pedestrian-stitch-overlay.json', '/fontes/grafo_sha256'):
        'grafo pedonal regenerou após o overlay; endpoints vivos 17/12',
    ('prototypes/threejs-water-lab/public/world/'
     'pedestrian-stitch-overlay.json', '/fontes/superficies_sha256'):
        'official_surfaces.json fora do Git; idem shore-edge',
    # circuit_surfaces.json ganhou só source_file nas ondas (metadado);
    # sidecar_sha256 dos consumidores é o hash anterior, conferido contra
    # o HEAD. Remover quando os consumidores regenerarem.
    ('prototypes/threejs-water-lab/public/data/urban_slice.json',
     '/source/sidecar_sha256'):
        'circuit_surfaces ganhou source_file; carimbo anterior ao metadado',
    ('prototypes/threejs-water-lab/public/data/authored-streets/'
     'chile-ajuda-vassouras.json',
     '/provenance/slice_source/sidecar_sha256'):
        'circuit_surfaces ganhou source_file; carimbo anterior ao metadado',
    ('world/areas/mvp-centro-lacerda/authored-streets/'
     'chile-ajuda-vassouras.json',
     '/provenance/slice_source/sidecar_sha256'):
        'circuit_surfaces ganhou source_file; carimbo anterior ao metadado',
    ('world/areas/mvp-centro-lacerda/authored-streets/'
     'mvp-network.report.json',
     '/provenance/slice_source/sidecar_sha256'):
        'circuit_surfaces ganhou source_file; carimbo anterior ao metadado',
    ('prototypes/threejs-water-lab/public/data/sidewalk-network.json',
     '/provenance/superficies_source/sidecar_sha256'):
        'circuit_surfaces ganhou source_file; carimbo anterior ao metadado',
    ('prototypes/threejs-water-lab/public/data/signal-nodes.json',
     '/provenance/source_slice_source/sidecar_sha256'):
        'circuit_surfaces ganhou source_file; carimbo anterior ao metadado',
    ('world/areas/mvp-centro-lacerda/urban_slice.json',
     '/source/sidecar_sha256'):
        'circuit_surfaces ganhou source_file; carimbo anterior ao metadado',
}
# Mídia catalogada vive em world-reference/ (fora do Git, AGENTS.md):
# logical_path resolve contra essa raiz; sem a raiz, aviso agrupado
# declarado; com a raiz, arquivo ausente/defasado reprova como os demais.
MEDIA_ROOT = 'world-reference'
LAB = 'prototypes/threejs-water-lab'

def hash_arquivo(p: Path):
    """(sha256, origem). Ponteiro LFS -> oid declarado; senão bytes reais.

    Parser único em tools/runtime/lfs_pointer.py (SSOT): ponteiro
    malformado reprova nomeado, nunca vira hash de bytes do ponteiro.
    """
    try:
        ponteiro = read_lfs_pointer(p)
    except ValueError:
        return None, 'ponteiro LFS malformado'
    if ponteiro is not None:
        return ponteiro['oid'], 'lfs-oid'
    h = hashlib.sha256()
    with p.open('rb') as f:
        for bloco in iter(lambda: f.read(1 << 20), b''):
            h.update(bloco)
    return h.hexdigest(), 'bytes'

def resolver_candidatos(root: Path, dono: Path, caminho: str):
    """Arquivos distintos que o caminho carimbado pode denotar.

    Caminho pode ser relativo à raiz, ao lab ou ao dono; se mais de
    uma base resolve para arquivos diferentes, o carimbo é ambíguo e
    conferir só o primeiro mascararia o defasado pretendido."""
    if re.match(r'^[A-Za-z]:', caminho) or caminho.startswith(('/', '\\\\', '~/')):
        return []  # absoluto: nunca resolve fora da máquina de origem
    candidatos = []
    for base in (root, root / LAB, dono.parent):
        cand = (base / caminho).resolve()
        if cand.is_file() and cand.is_relative_to(root.resolve()) \
                and cand not in candidatos:
            candidatos.append(cand)
    return candidatos

def resolver(root: Path, dono: Path, caminho: str):
    candidatos = resolver_candidatos(root, dono, caminho)
    return candidatos[0] if len(candidatos) == 1 else None

def _logical_seguro(logical):
    """logical_path é relativo ao acervo: traversal/absoluto não pode
    virar 'world-reference/../...' e cair no skip de raiz ausente."""
    return (bool(logical.strip()) and '\\' not in logical
            and not logical.startswith(('/', '~/'))
            and not re.match(r'^[A-Za-z]:', logical)
            and '..' not in Path(logical).parts)


def _eh_caminho_txt(v):
    """Texto que denota caminho: sem espaço e com barra ou extensão.
    Texto livre (descrição) não vira caminho."""
    return isinstance(v, str) and bool(v.strip()) \
        and not any(c.isspace() for c in v) \
        and ('/' in v or '\\' in v or '.' in v)


def _mapa_hashes(k, v):
    """Mapa nome->sha256 nu (`input_hashes: {graph: <64hex>, ...}`),
    forma que o gerador da rede de transporte emite. Sem esta régua os
    carimbos do mapa sumiam de pares() e de carimbos_malformados():
    o production_contract real defasou em silêncio (sonda 18/12)."""
    chave = k.strip().lower()
    return isinstance(v, dict) and (
        chave == 'hashes' or chave.endswith('_hashes'))


def pares(obj, dono_rel, trilha=''):
    """Gera (trilha, caminho|None, sha) de todo carimbo no JSON."""
    if isinstance(obj, dict):
        caminho = next((obj[k] for k in CHAVES_CAMINHO
                        if isinstance(obj.get(k), str)), None)
        if caminho is None and isinstance(obj.get('logical_path'), str):
            logical = obj['logical_path']
            caminho = (f"{MEDIA_ROOT}/{logical}" if _logical_seguro(logical)
                       else f"logical_path-invalido:{logical}")
        for k in CHAVES_SHA:
            v = obj.get(k)
            if isinstance(v, str) and SHA.match(v):
                yield f'{trilha}/{k}', caminho, v.lower()
        # Carimbo <prefixo>_sha256 pareia com o irmão <prefixo> quando ele
        # é caminho (sidecar/grafo/superficies/declared_source...). Sem
        # irmão-caminho, entra como não verificável (aviso), nunca some:
        # era assim que sidecar/grafo defasados passavam calados.
        for k, v in obj.items():
            if (k.endswith('_sha256') and k not in CHAVES_SHA
                    and isinstance(v, str) and SHA.match(v)):
                irmao = obj.get(k[:-len('_sha256')])
                # Nome de arquivo solto (sem barra) também é caminho:
                # resolvia só como aviso não verificável. Texto livre
                # tem espaço e segue None (aviso declarado).
                yield (f'{trilha}/{k}',
                       irmao if _eh_caminho_txt(irmao) else None,
                       v.lower())
        # Mapa de hashes nus: cada entrada é carimbo como os demais —
        # pareia com irmão-caminho do pai (<nome>, <nome>_file ou
        # <nome>_path) quando existe; sem irmão, não verificável
        # (aviso), nunca some. Chave fora da convenção (caixa/espaço)
        # reprova em carimbos_malformados, como SHA256.
        for k, v in obj.items():
            if _mapa_hashes(k, v) and k == k.strip().lower():
                for nome, carimbo in v.items():
                    if isinstance(carimbo, str) and SHA.match(carimbo):
                        irmao = next(
                            (obj[c] for c in (nome, f'{nome}_file',
                                              f'{nome}_path')
                             if _eh_caminho_txt(obj.get(c))), None)
                        yield (f'{trilha}/{k}/{nome}', irmao,
                               carimbo.lower())
        for k, v in obj.items():
            yield from pares(v, dono_rel, f'{trilha}/{k}')
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            yield from pares(v, dono_rel, f'{trilha}[{i}]')

def carimbos_malformados(obj, trilha=''):
    """Chave *_sha256 com valor não-nulo que não é sha256 de 64 hex.

    Antes, carimbo truncado/numérico era ignorado em silêncio (pares só
    gera sha válido): proveniência quebrada passava verde. null segue
    sendo pendência declarada explícita (ex.: blender-revisions)."""
    if isinstance(obj, dict):
        for k, v in obj.items():
            # Variante de caixa/espaço ("SHA256", "sha256 ") era
            # ignorada por pares() e por esta varredura: carimbo fora
            # da convenção reprova, não some.
            chave_carimbo = k.strip().lower()
            if (chave_carimbo == 'sha256'
                    or chave_carimbo.endswith('_sha256')) and (
                    k != chave_carimbo or (v is not None and not (
                        isinstance(v, str) and SHA.match(v)))):
                yield f'{trilha}/{k}', v
            # Mapa de hashes nus: entrada truncada/numérica reprova
            # nomeada e chave fora da convenção idem; null segue
            # pendência declarada, como nos carimbos *_sha256.
            if _mapa_hashes(k, v):
                if k != chave_carimbo:
                    yield f'{trilha}/{k}', v
                for nome, carimbo in v.items():
                    if carimbo is not None and not (
                            isinstance(carimbo, str)
                            and SHA.match(carimbo)):
                        yield f'{trilha}/{k}/{nome}', carimbo
            yield from carimbos_malformados(v, f'{trilha}/{k}')
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            yield from carimbos_malformados(v, f'{trilha}[{i}]')

ABSOLUTO = re.compile(
    r'^([A-Za-z]:|\\\\|//|~/|file:'
    r'|/(home|Users|tmp|etc|opt|var|root|mnt|media|private|srv|data|'
    r'workspace|usr|bin|sbin|boot|dev|proc|sys)/)')

def caminhos_absolutos(obj, trilha=''):
    """Strings de caminho absoluto de outra máquina (C:\\Users\\...,
    /home/..., /tmp/..., UNC, file://) em dado versionado: vazam a
    máquina de origem e nunca resolvem fora dela. URL de runtime
    (/assets/...) não é caminho de filesystem e não entra. Histórico
    declarado vive em ALLOWLIST."""
    if isinstance(obj, dict):
        for k, v in obj.items():
            yield from caminhos_absolutos(v, f'{trilha}/{k}')
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            yield from caminhos_absolutos(v, f'{trilha}[{i}]')
    elif isinstance(obj, str) and ABSOLUTO.match(obj):
        yield trilha

# Cópia servida pelo runtime tem de ser byte-idêntica à fonte versionada;
# o package_world já confere ao empacotar, mas divergência só aparecia lá.
COPIAS_RUNTIME = (
    ('world/areas/mvp-centro-lacerda/authored-streets/'
     'chile-ajuda-vassouras.json',
     f'{LAB}/public/data/authored-streets/chile-ajuda-vassouras.json'),
)

def verificar_copias_runtime(root: Path):
    problemas = []
    for fonte_rel, copia_rel in COPIAS_RUNTIME:
        fonte, copia = root / fonte_rel, root / copia_rel
        if not fonte.is_file() or not copia.is_file():
            problemas.append(
                f'{copia_rel}: cópia runtime sem par '
                f'(fonte={fonte.is_file()} cópia={copia.is_file()})')
        elif fonte.read_bytes() != copia.read_bytes():
            problemas.append(
                f'{copia_rel}: DIVERGE da fonte {fonte_rel} '
                '(sincronizar antes de empacotar)')
    return problemas

def verificar_drape_crossings(root: Path):
    """Gate do pipeline de 2 passos das travessias.

    crossing_geometry.py emite support=pending; drape_crossing_geometry.py
    enriquece no mesmo arquivo. Sem este gate, regenerar só o 1º passo
    publica zebra plana e nenhuma rampa, calado. Reusa drape() do próprio
    gerador (SSOT): o arquivo em disco tem de ser o drape das entradas
    vigentes, ignorando input_sha256 (muda quando já está drapado).
    Retorna lista de problemas nomeados (vazia = íntegro)."""
    base = root / LAB / 'public/data'
    geo, surf = base / 'crossing-geometry.json', base / 'urban_slice.json'
    rel = f'{LAB}/public/data/crossing-geometry.json'
    for p in (geo, surf):
        if not p.is_file():
            return [f'{rel}: gate drape sem entrada '
                    f'{p.relative_to(root).as_posix()} ausente']
    try:
        raw_geo, raw_surf = geo.read_bytes(), surf.read_bytes()
        doc = carregar_json_estrito(raw_geo)
        surfaces = load_surfaces(carregar_json_estrito(raw_surf))
    except (OSError, ValueError) as e:
        return [f'{rel}: gate drape ilegível ({e})']
    esperado, erros = drape(
        carregar_json_estrito(raw_geo), surfaces,
        hashlib.sha256(raw_surf).hexdigest(),
        hashlib.sha256(raw_geo).hexdigest())
    if erros:
        return [f'{rel}: gate drape: {e}' for e in erros]
    def canon(d):
        d = json.loads(json.dumps(d))
        d.get('drape', {}).pop('input_sha256', None)
        return json.dumps(d, ensure_ascii=False, sort_keys=True)
    if canon(doc) != canon(esperado):
        return [f'{rel}: DEFASADO em relação ao drape das entradas '
                '(regenerado sem drapear ou superfícies mudaram) — '
                'rodar tools/runtime/drape_crossing_geometry.py']
    return []

def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument('--root', default='.')
    args = ap.parse_args(argv)
    root = Path(args.root).resolve()
    alvos = sorted((root / LAB / 'public/data').rglob('*.json')) + \
            sorted((root / LAB / 'public/world').rglob('*.json')) + \
            sorted((root / 'world').rglob('*.json'))
    problemas, avisos, ok = [], [], 0
    problemas += verificar_drape_crossings(root)
    problemas += verificar_copias_runtime(root)
    media_sem_raiz = 0
    allowlist_usada, trilha_usada = set(), set()
    for dono in alvos:
        rel = dono.relative_to(root).as_posix()
        if rel in ALLOWLIST:
            allowlist_usada.add(rel)
            avisos.append(f'{rel}: allowlist ({ALLOWLIST[rel]})')
            continue
        try:
            doc = carregar_json_estrito(dono.read_text(encoding='utf-8'))
        except (OSError, ValueError) as e:
            problemas.append(f'{rel}: JSON ilegível ({e})')
            continue
        for trilha, valor in carimbos_malformados(doc):
            problemas.append(
                f'{rel}{trilha}: carimbo sha256 malformado: {valor!r}')
        for trilha in caminhos_absolutos(doc):
            problemas.append(
                f'{rel}{trilha}: caminho absoluto de outra máquina '
                'em dado versionado (usar caminho relativo ao repo)')
        for trilha, caminho, carimbo in pares(doc, rel):
            if (rel, trilha) in ALLOWLIST_TRILHA:
                trilha_usada.add((rel, trilha))
                avisos.append(f'{rel}{trilha}: allowlist ({ALLOWLIST_TRILHA[(rel, trilha)]})')
                continue
            destino_txt = caminho
            if destino_txt is None:
                avisos.append(f'{rel}{trilha}: sha sem caminho, não verificável')
                continue
            if (destino_txt.startswith(MEDIA_ROOT + '/')
                    and '..' not in Path(destino_txt).parts
                    and '\\' not in destino_txt
                    and not (root / MEDIA_ROOT).is_dir()):
                media_sem_raiz += 1
                continue
            candidatos = resolver_candidatos(root, dono, destino_txt)
            if len(candidatos) > 1:
                problemas.append(
                    f'{rel}{trilha}: caminho carimbado ambíguo: {destino_txt} '
                    f'resolve para {[c.relative_to(root).as_posix() for c in candidatos]}')
                continue
            destino = candidatos[0] if candidatos else None
            if destino is None:
                problemas.append(
                    f'{rel}{trilha}: destino ausente/não resolvível: {destino_txt}')
                continue
            atual, origem = hash_arquivo(destino)
            if atual != carimbo:
                problemas.append(
                    f'{rel}{trilha}: DEFASADO carimbo={carimbo[:12]}… '
                    f'atual={str(atual)[:12]}… ({origem}) '
                    f'destino={destino.relative_to(root).as_posix()}')
            else:
                ok += 1
    # Allowlist que não casa mais nada é exceção morta escondendo o
    # próximo defasado na mesma trilha: reprova até ser removida.
    for rel in sorted(set(ALLOWLIST) - allowlist_usada):
        problemas.append(f'{rel}: allowlist obsoleta (arquivo fora da varredura)')
    for rel, trilha in sorted(set(ALLOWLIST_TRILHA) - trilha_usada):
        problemas.append(f'{rel}{trilha}: allowlist de trilha obsoleta '
                         '(carimbo sumiu/mudou de trilha; remover a exceção)')
    if media_sem_raiz:
        avisos.append(
            f'{media_sem_raiz} carimbo(s) de mídia em {MEDIA_ROOT}/ '
            '(acervo fora do Git, raiz ausente nesta máquina; '
            'conferir onde o acervo existe)')
    for a in avisos:
        print(f'aviso: {a}')
    for p in problemas:
        print(f'FALHA: {p}', file=sys.stderr)
    print(f'proveniência: {ok} ok, {len(problemas)} falha(s), '
          f'{len(avisos)} aviso(s)')
    return 1 if problemas else 0

if __name__ == '__main__':
    raise SystemExit(main())
