"""Atualiza fila por IDs OSM, preservando histórico e resoluções manuais."""
import argparse,json,sys
from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parents[2]))
from tools.runtime.json_estrito import carregar_json_estrito


def _indexar(issues,origem):
    # issue_id é a identidade do histórico: duplicado fazia o último
    # vencer no dict e a reescrita do ledger apagava em silêncio a
    # resolução/histórico do registro anterior (sonda 18/12). Fail-closed:
    # dado ambíguo reprova nomeado e nada é reescrito.
    if not isinstance(issues,list):
        raise ValueError(f'issues de {origem} não é lista')
    records={}
    for item in issues:
        if not isinstance(item,dict) or not isinstance(item.get('issue_id'),str) or not item['issue_id']:
            raise ValueError(f'issue sem issue_id válido em {origem}: {item!r}')
        if item['issue_id'] in records:
            raise ValueError(f"issue_id duplicado em {origem}: {item['issue_id']!r}")
        records[item['issue_id']]=item
    return records


def merge(network, prior, cycle):
    if not isinstance(network,dict) or not isinstance(prior,dict):
        raise ValueError('rede e ledger precisam ser objetos JSON')
    if not isinstance(prior.get('applied_corrections',[]),list):
        raise ValueError('applied_corrections do ledger não é lista')
    records=_indexar(prior.get('issues',[]),'ledger')
    novas=_indexar(network.get('issues'),'rede')
    active=set(novas)
    for issue in novas.values():
        key=issue['issue_id']
        if key not in records:
            records[key]={**issue,'first_seen_cycle':cycle,'last_seen_cycle':cycle,'history':[{'cycle':cycle,'event':'detected','evidence':issue['evidence']}]}
        else:
            old=records[key]
            previous_evidence=old.get('evidence')
            if old['status'] in {'resolved','not_observed_needs_confirmation'}:
                old['status']='pending'
                old['history'].append({'cycle':cycle,'event':'observed_again','evidence':issue['evidence']})
            elif previous_evidence != issue['evidence']:
                old['history'].append({'cycle':cycle,'event':'evidence_updated','before':previous_evidence,'after':issue['evidence']})
            old['last_seen_cycle']=cycle
            old['evidence']=issue['evidence']
            old['priority']=issue['priority']
            old['classification']=issue['classification']
            old['required_action']=issue['required_action']
    for key,item in records.items():
        if key not in active and item['status']=='pending':
            item['status']='not_observed_needs_confirmation'
            item['history'].append({'cycle':cycle,'event':'not_observed','note':'Ausência no relatório não aprova correção; conferir coverage e reabertura.'})
    return {'schema':'boas/road-corrections-ledger-v1','area_id':network['area_id'],'cycle':cycle,
            'issues':sorted(records.values(),key=lambda i:(i['priority'],i['issue_id'])),
            'applied_corrections':prior.get('applied_corrections',[]),'production_ready':False}


def _carregar(path):
    # Parser estrito SSOT: chave duplicada no ledger ("issues":[...],
    # "issues":[]) fazia a última vencer e a reescrita apagava o
    # histórico inteiro com rc 0 (sonda 18/12).
    try:
        return carregar_json_estrito(path.read_text(encoding='utf8'))
    except ValueError as exc:
        raise SystemExit(f'JSON inválido em {path}: {exc}') from exc


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--network',type=Path,required=True);parser.add_argument('--ledger',type=Path,required=True);parser.add_argument('--cycle',required=True)
    args=parser.parse_args();network=_carregar(args.network);prior=_carregar(args.ledger) if args.ledger.exists() else {}
    if prior and (not isinstance(prior,dict) or not isinstance(network,dict) or prior.get('area_id')!=network.get('area_id')):
        raise SystemExit('Não misturar áreas no histórico')
    try:
        result=merge(network,prior,args.cycle)
    except ValueError as exc:
        raise SystemExit(str(exc)) from exc
    args.ledger.parent.mkdir(parents=True,exist_ok=True)
    args.ledger.write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n',encoding='utf8');print(json.dumps({'issues':len(result['issues']),'applied_corrections':len(result['applied_corrections'])}))
