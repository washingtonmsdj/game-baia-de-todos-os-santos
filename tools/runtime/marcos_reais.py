#!/usr/bin/env python3
"""Gera public/data/marcos.json (boas/marcos-v1) com marcos reais do
corredor maior a partir de fonte nomeada do repo — sem inventar
coordenada.

Fontes aceitas (nesta ordem de preferencia por marco):
1. Grupos de objetos autorais do GLB da cidade (B30) pelo prefixo do
   nome (MERCADO, CAIRU, TORRE do Elevador, RIO BRANCO): posicao =
   centro do bbox XZ dos centros dos objetos do grupo em coordenadas
   de mundo do GLB (runtime X,Z,-Y, metros), y = media dos centros.
   Sem grupo, cai para objeto unico casando o padrao de nome.
2. Footprints da foundation (OSM): por nome ou pelo osm way id
   declarado em world/areas/mvp-centro-lacerda/locations.json
   (registro de locais; position_wgs84/blender_binding nulos la —
   nome sem coordenada nao vira marco). Centroide do poligono,
   convertido de Blender X,Y,Z para runtime X,Z,-Y.

Marco sem fonte casando NAO entra e e listado em `ausentes` com o
motivo. Se nenhum marco casar, o gerador falha fechado (exit 1) e
nao escreve nada. Documento sai candidate/approved=false: posicao
de objeto autoral nao aprova georreferencia nem terrain_review.

Uso:
  python tools/runtime/marcos_reais.py [--root <repo>] [--check]
"""
import argparse, hashlib, json, math, pathlib, re, struct, sys

try:
    from tools.runtime.json_estrito import carregar_json_estrito
except ImportError:  # script rodado de dentro de tools/runtime
    from json_estrito import carregar_json_estrito  # noqa: E402

SCHEMA = 'boas/marcos-v1'
# id, rotulo, kind, padrao de nome, prefixos de grupo no GLB (antes do '|')
# Prefixos medidos no GLB B30 em 2026-12-13: MERCADO 389 objetos
# centro (-113,-170), CAIRU 97 (-85,-117), TORRE 23 (-47,-50, torre
# do Elevador entre o terminal superior ~(0,-5) e o inferior
# ~(-55,-57)), RIO BRANCO 41 (3,36). Grupo generico PRAÇA (17 obj.,
# Cidade Alta) NAO vira Tomé de Sousa sem nome que prove.
MARCOS = [
    ('elevador-lacerda', 'Elevador Lacerda', 'elevador',
     re.compile(r'elevador.*lacerda|lacerda.*elevador', re.I), ('TORRE',)),
    ('praca-cairu', 'Praça Cairu', 'praca',
     re.compile(r'cairu', re.I), ('CAIRU',)),
    ('mercado-modelo', 'Mercado Modelo', 'mercado',
     re.compile(r'mercado\s*modelo', re.I), ('MERCADO', 'MERCADO corrigido')),
    ('praca-castro-alves', 'Praça Castro Alves', 'praca',
     re.compile(r'pra[çc]a\s*castro\s*alves', re.I), ()),  # Casa Castro Alves nao e a praca
    ('praca-tome-de-sousa', 'Praça Tomé de Sousa', 'praca',
     re.compile(r'tom[eé]\s*de\s*sousa', re.I), ()),
    ('palacio-rio-branco', 'Palácio Rio Branco', 'hero',
     re.compile(r'rio\s*branco', re.I), ('RIO BRANCO',)),
]

def sha256(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()

def _doc_objeto(texto, fonte):
    # Parser estrito SSOT: chave duplicada fazia a ultima fonte vencer
    # em silencio e NaN/Infinity virava posicao de marco, gerando
    # marcos.json que o JSON.parse do runtime rejeita (sonda 18/12).
    doc = carregar_json_estrito(texto)
    if not isinstance(doc, dict):
        raise ValueError(f'{fonte}: raiz nao e objeto JSON')
    return doc

# --- matriz 4x4 coluna-maior (glTF) ---
def mat_identidade():
    return [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]

def mat_mul(a, b):
    out = [0.0]*16
    for c in range(4):
        for r in range(4):
            out[c*4+r] = sum(a[k*4+r]*b[c*4+k] for k in range(4))
    return out

def mat_no(node):
    if 'matrix' in node:
        return [float(v) for v in node['matrix']]
    t = node.get('translation', [0,0,0])
    q = node.get('rotation', [0,0,0,1])
    s = node.get('scale', [1,1,1])
    x,y,z,w = q
    r = [
        1-2*(y*y+z*z), 2*(x*y+z*w),   2*(x*z-y*w),
        2*(x*y-z*w),   1-2*(x*x+z*z), 2*(y*z+x*w),
        2*(x*z+y*w),   2*(y*z-x*w),   1-2*(x*x+y*y),
    ]
    # coluna-maior: coluna c = R[:,c] * s[c]
    m = [0.0]*16
    for c in range(3):
        for lin in range(3):
            m[c*4+lin] = r[lin*3+c]*s[c]
    m[12], m[13], m[14], m[15] = t[0], t[1], t[2], 1.0
    return m

def mat_ponto(m, p):
    x,y,z = p
    return [m[0]*x+m[4]*y+m[8]*z+m[12],
            m[1]*x+m[5]*y+m[9]*z+m[13],
            m[2]*x+m[6]*y+m[10]*z+m[14]]

def ler_glb_json(p):
    with p.open('rb') as f:
        head = f.read(20)
        if head[:4] != b'glTF':
            raise ValueError(f'{p} nao e GLB binario (ponteiro LFS?)')
        clen, ctype = struct.unpack('<I4s', head[12:20])
        if ctype != b'JSON':
            raise ValueError(f'{p}: primeiro chunk nao e JSON')
        return _doc_objeto(f.read(clen), p)

def nos_mundo(js):
    """(indice, node, matriz_mundo) para todo no alcancavel da cena."""
    nodes = js.get('nodes', [])
    filhos = {}
    for i, n in enumerate(nodes):
        for f in n.get('children', []):
            filhos[f] = i
    raizes = []
    for cena in js.get('scenes', []):
        raizes += cena.get('nodes', [])
    if not raizes:
        raizes = [i for i in range(len(nodes)) if i not in filhos]
    saida = []
    pilha = [(i, mat_identidade()) for i in raizes]
    vistos = set()
    while pilha:
        i, pai = pilha.pop()
        if i in vistos or i >= len(nodes):
            continue
        vistos.add(i)
        mundo = mat_mul(pai, mat_no(nodes[i]))
        saida.append((i, nodes[i], mundo))
        for f in nodes[i].get('children', []):
            pilha.append((f, mundo))
    return saida

def centro_no(js, node, mundo):
    """Centro do bbox da malha (accessor POSITION min/max) em mundo;
    sem malha, a origem do no em mundo."""
    mesh_i = node.get('mesh')
    if mesh_i is None:
        return mat_ponto(mundo, [0,0,0]), 'origem-do-no'
    centros = []
    for prim in js['meshes'][mesh_i].get('primitives', []):
        acc_i = prim.get('attributes', {}).get('POSITION')
        if acc_i is None:
            continue
        acc = js['accessors'][acc_i]
        if 'min' in acc and 'max' in acc:
            centros.append([(acc['min'][k]+acc['max'][k])/2 for k in range(3)])
    if not centros:
        return mat_ponto(mundo, [0,0,0]), 'origem-do-no'
    c = [sum(p[k] for p in centros)/len(centros) for k in range(3)]
    return mat_ponto(mundo, c), 'centro-bbox-malha'

def marcos_do_glb(glb_path, rel):
    js = ler_glb_json(glb_path)
    nos = [(node.get('name') or '', centro_no(js, node, mundo)[0], i)
           for i, node, mundo in nos_mundo(js)]
    achados = {}
    for mid, label, kind, padrao, prefixos in MARCOS:
        grupo = [(nome, pos) for nome, pos, _ in nos
                 if nome.split('|')[0].strip() in prefixos]
        if grupo:
            xs = [pos[0] for _, pos in grupo]
            ys = [pos[1] for _, pos in grupo]
            zs = [pos[2] for _, pos in grupo]
            achados[mid] = {
                'id': mid, 'label': label, 'kind': kind,
                'position': [round((min(xs)+max(xs))/2, 3),
                             round(sum(ys)/len(ys), 3),
                             round((min(zs)+max(zs))/2, 3)],
                'source': (f'glb-grupo:{",".join(prefixos)} ({len(grupo)} objetos, '
                           f'centro do bbox XZ dos centros)'),
                'bbox_xz': [round(min(xs),1), round(max(xs),1),
                            round(min(zs),1), round(max(zs),1)],
            }
            continue
        for nome, pos, i in nos:
            if padrao.search(nome):
                achados[mid] = {
                    'id': mid, 'label': label, 'kind': kind,
                    'position': [round(v, 3) for v in pos],
                    'source': f'glb-node:{nome} (node {i})',
                }
                break
    return achados

def osm_por_local(root):
    loc = root/'world/areas/mvp-centro-lacerda/locations.json'
    if not loc.exists():
        return {}, None
    d = _doc_objeto(loc.read_text(encoding='utf-8'), loc)
    mapa = {}
    for l in d.get('locations', []):
        osm = l.get('osm') or {}
        if l.get('location_id') and osm.get('id'):
            mapa[l['location_id']] = int(osm['id'])
    return mapa, loc

def _listas_de_dicts(obj):
    if isinstance(obj, list):
        if obj and all(isinstance(x, dict) for x in obj):
            yield obj
        for x in obj:
            yield from _listas_de_dicts(x)
    elif isinstance(obj, dict):
        for v in obj.values():
            yield from _listas_de_dicts(v)

def marcos_da_foundation(found_path, osm_mapa=None):
    d = _doc_objeto(found_path.read_text(encoding='utf-8'), found_path)
    osm_mapa = osm_mapa or {}
    por_osm = {v: k for k, v in osm_mapa.items()}
    achados = {}
    for lista in _listas_de_dicts(d.get('city') or {}):
        for e in lista:
            nome = e.get('name') or ''
            osm_id = None
            for campo in ('osm_id', 'osm_way_id', 'way_id', 'id'):
                v = e.get(campo)
                if isinstance(v, int):
                    osm_id = v; break
                if isinstance(v, str):
                    m = re.fullmatch(r'(?:way|relation|node):(\d+)', v) or \
                        (re.fullmatch(r'(\d+)', v))
                    if m:
                        osm_id = int(m.group(1)); break
            pol = (e.get('footprint') or e.get('polygon') or e.get('points')
                   or e.get('outline') or e.get('coords') or [])
            pts = [p for p in pol if isinstance(p, (list, tuple)) and len(p) >= 2
                   and all(isinstance(c, (int, float)) for c in p[:2])]
            if not pts:
                continue
            for mid, label, kind, padrao, _prefixos in MARCOS:
                if mid in achados:
                    continue
                por_nome = bool(nome and padrao.search(nome))
                por_id = osm_id is not None and por_osm.get(osm_id) == mid
                if not (por_nome or por_id):
                    continue
                # foundation: blender_world_meters (X,Y[,Z]) -> runtime X,Z,-Y
                cx = sum(p[0] for p in pts)/len(pts)
                cy = sum(p[1] for p in pts)/len(pts)
                cz = e.get('base_z') or e.get('z') or e.get('height_base') or 0
                origem = (f'foundation-building:{nome} (centroide footprint OSM)'
                          if por_nome else
                          f'foundation-osm-way:{osm_id} via locations.json:{mid} '
                          f'(centroide footprint, osm nao verificado)')
                achados[mid] = {
                    'id': mid, 'label': label, 'kind': kind,
                    'position': [round(cx, 3), round(float(cz), 3), round(-cy, 3)],
                    'source': origem,
                }
    return achados

def gerar(root):
    lab = root/'prototypes/threejs-water-lab'
    glb = lab/'public/assets/city/salvador_lacerda_mvp_r30a11_full.glb'
    found = lab/'public/data/foundation_runtime.json'
    fontes = []
    achados = {}
    if glb.exists():
        achados.update(marcos_do_glb(glb, glb.relative_to(root).as_posix()))
        fontes.append({'file': glb.relative_to(root).as_posix(), 'sha256': sha256(glb)})
    osm_mapa, loc = osm_por_local(root)
    if found.exists():
        for mid, m in marcos_da_foundation(found, osm_mapa).items():
            if mid in achados and 'bbox_xz' in achados[mid]:
                bx = achados[mid]['bbox_xz']; fx, _, fz = m['position']
                dentro = bx[0] <= fx <= bx[1] and bx[2] <= fz <= bx[3]
                achados[mid]['verificacao'] = (
                    f'foundation {m["source"]} centroide=({fx},{fz}) '
                    f'{"dentro" if dentro else "fora"} do bbox do grupo GLB')
            achados.setdefault(mid, m)
        fontes.append({'file': found.relative_to(root).as_posix(), 'sha256': sha256(found)})
    if loc is not None:
        fontes.append({'file': loc.relative_to(root).as_posix(), 'sha256': sha256(loc)})
    marcos = [achados[mid] for mid, *_ in MARCOS if mid in achados]
    ausentes = [{'id': mid, 'label': label,
                 'motivo': 'nenhum objeto/footprint nomeado casando o padrao nas fontes'}
                for mid, label, *_ in MARCOS if mid not in achados]
    if not marcos:
        raise SystemExit('marcos_reais: nenhum marco com fonte nomeada; '
                         'nada escrito (fail-closed). Ausentes: '
                         + ', '.join(a['id'] for a in ausentes))
    doc = {
        'schema': SCHEMA,
        'status': 'candidate',
        'approved': False,
        'coordinate_space': 'runtime X,Z,-Y metros (GLB)',
        'source_file': fontes[0]['file'] if fontes else None,
        'source_sha256': fontes[0]['sha256'] if fontes else None,
        'sources': fontes,
        'marcos': marcos,
        'ausentes': ausentes,
        'notes': 'Posicao de objeto autoral/footprint nomeado; nao aprova '
                 'georreferencia candidate nem terrain_review.',
    }
    return doc

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--root', default='.')
    ap.add_argument('--out', default=None)
    ap.add_argument('--check', action='store_true')
    args = ap.parse_args()
    root = pathlib.Path(args.root).resolve()
    out = pathlib.Path(args.out) if args.out else \
        root/'prototypes/threejs-water-lab/public/data/marcos.json'
    doc = gerar(root)
    texto = json.dumps(doc, ensure_ascii=False, indent=2, allow_nan=False) + '\n'
    if args.check:
        atual = out.read_text(encoding='utf-8') if out.exists() else None
        if atual != texto:
            print(f'marcos_reais --check: {out} desatualizado ou ausente', file=sys.stderr)
            return 1
        print(f'marcos_reais --check ok: {len(doc["marcos"])} marcos, '
              f'{len(doc["ausentes"])} ausentes declarados')
        return 0
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_suffix('.json.tmp')
    tmp.write_text(texto, encoding='utf-8')
    tmp.replace(out)
    print(f'marcos_reais: {len(doc["marcos"])} marcos -> {out} '
          f'({[m["id"] for m in doc["marcos"]]}); ausentes: '
          f'{[a["id"] for a in doc["ausentes"]]}')
    return 0

if __name__ == '__main__':
    raise SystemExit(main())
