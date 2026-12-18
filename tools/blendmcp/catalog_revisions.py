"""Catálogo explícito de revisões. Nunca seleciona pelo sufixo ou mtime."""
import argparse,hashlib,json,re,sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT))
from tools.runtime.json_estrito import carregar_json_estrito
from tools.runtime.lfs_pointer import read_lfs_pointer
CATALOG=ROOT/'world/areas/mvp-centro-lacerda/blender-revisions.json'
REPORTS={24:'terrain_junction_correction',25:'terrain_junction_finish',26:'terrain_proxy_binding',27:'terrain_proxy_applied_transform',28:'terrain_proxy_refinement',29:'terrain_proxy_network_refinement',30:'terrain_real_boundary_extension',31:'cidade_baixa_r30b31',32:'cidade_baixa_r30b32',33:'cidade_baixa_r30b33'}

def carregar_doc_objeto(p,rotulo):
    # Parser estrito SSOT: chave duplicada (ex.: "approved":false,true ou
    # dois "world_source") fazia a última vencer em silêncio e NaN
    # atravessava para o catálogo regravado; raiz não-objeto crashava
    # com AttributeError opaco em vez de reprovar nomeado.
    try:doc=carregar_json_estrito(p.read_text(encoding='utf8'))
    except (OSError,ValueError) as e:raise SystemExit(f'{rotulo} inválido: {p}: {e}') from None
    if not isinstance(doc,dict):raise SystemExit(f'{rotulo} inválido: {p}: raiz deve ser objeto')
    return doc

def _texto_obrigatorio(doc,campo,rotulo):
    valor=doc.get(campo)
    if not isinstance(valor,str) or not valor:raise SystemExit(f'{rotulo} inválido: {campo} deve ser texto não-vazio')
    return valor

def validar_catalogo_prior(prior):
    revisoes=prior.get('revisions',[])
    if not isinstance(revisoes,list):raise SystemExit('Catálogo anterior inválido: revisions deve ser lista')
    vistos=set()
    for r in revisoes:
        if not isinstance(r,dict):raise SystemExit('Catálogo anterior inválido: revisão deve ser objeto')
        arquivo=_texto_obrigatorio(r,'file','Catálogo anterior')
        if arquivo in vistos:raise SystemExit(f'Catálogo anterior inválido: revisão duplicada {arquivo}')
        vistos.add(arquivo)
        for campo in ('revision','status','parent_file','evidence','sha256','notes'):
            if campo in r and r[campo] is not None and not isinstance(r[campo],str):
                raise SystemExit(f'Catálogo anterior inválido: {campo} deve ser texto ou null')
        # approved coagido ("false" truthy) preservado promoveria a
        # candidata no catálogo regravado sem gate humano.
        if 'approved' in r and not isinstance(r['approved'],bool):
            raise SystemExit('Catálogo anterior inválido: approved deve ser booleano')
    for campo in ('authoring_source','validation_source'):
        fonte=prior.get(campo)
        if fonte is not None and not isinstance(fonte,dict):
            raise SystemExit(f'Catálogo anterior inválido: {campo} deve ser objeto')
    fonte=prior.get('authoring_source') or {}
    if 'file' in fonte:_texto_obrigatorio(fonte,'file','Catálogo anterior')
    return prior

def fonte_producao(contract):
    production=contract.get('world_source')
    if not isinstance(production,dict):raise SystemExit('Contrato de produção inválido: world_source deve ser objeto')
    for campo in ('file','sha256','scene'):_texto_obrigatorio(production,campo,'Contrato de produção')
    return production

def pai_do_relatorio(d,exigir_after=False):
    antes=d.get('source_before')
    if not isinstance(antes,dict):raise SystemExit('Relatório de origem inválido: source_before deve ser objeto')
    pai=_texto_obrigatorio(antes,'file','Relatório de origem')
    if exigir_after:
        depois=d.get('source_after')
        if not isinstance(depois,dict):raise SystemExit('Relatório de origem inválido: source_after deve ser objeto')
        _texto_obrigatorio(depois,'file','Relatório de origem')
        _texto_obrigatorio(depois,'sha256','Relatório de origem')
    return pai

def digest(p):
    try:ponteiro=read_lfs_pointer(p)
    except ValueError:raise SystemExit(f'Ponteiro LFS malformado: {p}')
    if ponteiro is not None:return ponteiro['oid']
    with p.open('rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--authoring-file');parser.add_argument('--parent-file');parser.add_argument('--evidence',help='Relatório de origem/conferência da nova revisão, relativo ao repositório.');args=parser.parse_args()
    prior=validar_catalogo_prior(carregar_doc_objeto(CATALOG,'Catálogo anterior')) if CATALOG.exists() else {}
    chosen=args.authoring_file or prior.get('authoring_source',{}).get('file')
    if not chosen:raise SystemExit('Indique --authoring-file; não existe seleção automática.')
    selected=(ROOT/chosen).resolve()
    if not selected.is_relative_to(ROOT/'blender') or not selected.is_file():raise SystemExit('Fonte de trabalho fora de blender/ ou ausente')
    contract=carregar_doc_objeto(ROOT/'world/areas/mvp-centro-lacerda/production.json','Contrato de produção');production=fonte_producao(contract);rows=[];choice=None
    for p in sorted((ROOT/'blender').glob('*.blend')):
        rel=p.relative_to(ROOT).as_posix();match=re.fullmatch(r'salvador_lacerda_r30b(\d+)_.*',p.stem);n=int(match[1]) if match else None
        status='historical';parent=None;evidence=None;changes=None
        if 'r30c' in p.name:status='rejected_experiment'
        if n==23:status='historical_baseline';changes='Base escolhida pelo usuário; antecessora da cadeia estrutural B24–B30.'
        if n in REPORTS:
            rp=ROOT/f'docs/reports/blender/{REPORTS[n]}.json';d=carregar_doc_objeto(rp,'Relatório de origem');parent=pai_do_relatorio(d);evidence=rp.relative_to(ROOT).as_posix()
        if rel==production['file']:status='registered_production';changes='Fonte registrada no contrato; aprovação estrutural parcial, não gameplay completo.'
        if p.resolve()==selected:
            status='authoring_candidate';changes='Revisão de trabalho explicitamente selecionada; não equivale a aprovação para exportação.'
            if n==31:changes='Passe dos prédios da Cidade Baixa e Mário Cravo; mantém a cadeia B23–B30; revisão parcial.'
            if args.evidence:
                rp=(ROOT/args.evidence).resolve()
                if not rp.is_relative_to(ROOT/'docs/reports/blender'):raise SystemExit('Evidência deve estar em docs/reports/blender/')
                d=carregar_doc_objeto(rp,'Relatório de origem');parent=pai_do_relatorio(d,exigir_after=True);evidence=rp.relative_to(ROOT).as_posix()
                after=d['source_after']
                if after['file']!=rel or after['sha256']!=digest(p):raise SystemExit('Relatório não corresponde à fonte salva')
            if args.parent_file and parent and args.parent_file!=parent:raise SystemExit('Pai explícito diverge do relatório de origem')
            if parent is None:
                old=next((r for r in prior.get('revisions',[]) if r['file']==rel),None)
                parent=args.parent_file or (old or {}).get('parent_file')
                if n!=23 and parent is None:raise SystemExit('Indique --parent-file para uma nova revisão sem relatório de origem.')
        old=next((r for r in prior.get('revisions',[]) if r['file']==rel),None)
        if old and parent is None:parent=old.get('parent_file');evidence=old.get('evidence')
        # Preservação: status especial e notes são decisão humana registrada
        # no catálogo; regenerar não pode resetar proveniência (D4).
        if old and old.get('status') in ('superseded_validation','validation_candidate','candidate') and status=='historical':status=old['status']
        if old and evidence is None:evidence=old.get('evidence')
        if old and old.get('notes') and (changes is None or (p.resolve()==selected and n!=31)):changes=old['notes']
        record={'file':rel,'revision':f'R30B.{n:02d}' if n else None,'status':status,'parent_file':parent,'evidence':evidence,'sha256':digest(p) if n and n>=23 else None,'notes':changes}
        if old and 'approved' in old:record['approved']=old['approved']
        rows.append(record)
        if p.resolve()==selected:choice=record.copy()
    # Revisão registrada cujo .blend não está neste clone (ex.: r30c na VM)
    # continua no catálogo: regenerar não apaga proveniência histórica (D4).
    presentes={r['file'] for r in rows}
    rows.extend(r for r in prior.get('revisions',[]) if r['file'] not in presentes)
    rows.sort(key=lambda r:r['file'])
    if choice is None:raise SystemExit('A fonte selecionada deve estar no catálogo da composição')
    if digest(ROOT/production['file'])!=production['sha256']:raise SystemExit('Fonte de produção alterada sem atualização do contrato')
    data={'schema':'boas/blender-revisions-v1','area_id':'mvp-centro-lacerda','production_source_reference':'production.json#/world_source','authoring_source':{k:choice[k] for k in ('file','sha256','revision','status','parent_file','evidence')},'authoring_scene':production['scene'],'selection_policy':'explicit_pointer_never_filename_mtime_or_open_window','session_recovery_reference':'artifacts/blender-sessions/current-session.json','revisions':rows}
    if prior.get('authoring_source',{}).get('file')==choice['file'] and prior['authoring_source'].get('notes'):data['authoring_source']['notes']=prior['authoring_source']['notes']
    if prior.get('validation_source'):data['validation_source']=prior['validation_source']
    texto=json.dumps(data,ensure_ascii=False,indent=2,allow_nan=False)+'\n'
    CATALOG.write_text(texto,encoding='utf8');print(json.dumps({'production':production['file'],'authoring':choice['file'],'entries':len(rows)},ensure_ascii=False,allow_nan=False))
