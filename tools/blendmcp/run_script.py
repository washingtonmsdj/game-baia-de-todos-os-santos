"""Executa script versionável na janela BlendMCP existente; nunca abre Blender."""
import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from healthcheck import request
from tools.runtime.json_estrito import carregar_json_estrito


def _doc_objeto_estrito(texto, rotulo):
    # Parser estrito SSOT: chave duplicada fazia a última vencer em
    # silêncio (dois "file"/"source_file" trocavam a janela adotada) e
    # NaN atravessava para o current-session.json regravado; raiz
    # não-objeto crashava com TypeError opaco em vez de reprovar nomeado.
    try:
        doc = carregar_json_estrito(texto)
    except ValueError as exc:
        raise ValueError(f'{rotulo} inválido: {exc}') from None
    if not isinstance(doc, dict):
        raise ValueError(f'{rotulo} inválido: raiz deve ser objeto')
    return doc


def adotar_sessao(result, root, port):
    """Registra a janela observada em current-session.json; devolve o doc."""
    bruto = result.get('result', {}).get('result') if isinstance(result.get('result'), dict) else None
    if not isinstance(bruto, str):
        raise ValueError('Sessão observada inválida: resultado deve ser texto JSON')
    observed = _doc_objeto_estrito(bruto.strip(), 'Sessão observada')
    arquivo = observed.get('file')
    if not isinstance(arquivo, str) or not arquivo:
        raise ValueError('Sessão observada inválida: file deve ser texto não-vazio')
    pid = observed.get('pid')
    if not isinstance(pid, int) or isinstance(pid, bool) or pid <= 0:
        raise ValueError('Sessão observada inválida: pid deve ser inteiro positivo')
    cena = observed.get('scene')
    if not isinstance(cena, str) or not cena:
        raise ValueError('Sessão observada inválida: scene deve ser texto não-vazio')
    observed_path = Path(arquivo).resolve()
    if not observed_path.is_relative_to(root / 'blender'):
        raise ValueError('Janela de outro projeto; não adotar')
    session = root / 'artifacts/blender-sessions/current-session.json'
    existing = _doc_objeto_estrito(session.read_text(encoding='utf8'), 'Sessão atual') if session.exists() else {}
    if 'source_file' in existing:
        existing['recovered_source_file'] = existing.pop('source_file')
    if 'source_sha256' in existing:
        existing['recovered_source_sha256'] = existing.pop('source_sha256')
    existing.update({'pid': pid, 'mcp_port': port,
                     'observed_file': observed_path.relative_to(root).as_posix(), 'scene': cena})
    # Serializa antes de escrever: não-finito herdado da sessão anterior
    # reprova sem gravar parcial nem literal NaN no arquivo.
    texto = json.dumps(existing, ensure_ascii=False, indent=2, allow_nan=False)
    session.parent.mkdir(parents=True, exist_ok=True)
    session.write_text(texto, encoding='utf8')
    return existing


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('script')
    parser.add_argument('--port', type=int, default=9876)
    parser.add_argument('--timeout', type=float, default=180)
    parser.add_argument('--source', choices=('authoring', 'validation', 'production'), default='authoring')
    parser.add_argument('--read-only', action='store_true', help='Inspeção, sem mutação de geometria/fonte')
    parser.add_argument('--source-operation', action='store_true', help='Somente abertura registrada ou cópia de recuperação')
    parser.add_argument('--adopt-session', action='store_true', help='Adotar a porta indicada, somente com inspect_authoring_session.py --read-only')
    parser.add_argument('--reopen', action='store_true', help='Reabrir o ponteiro para conferir persistência, somente no opener registrado')
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[2]
    script = (root / args.script).resolve()
    script.relative_to(root / 'automation' / 'blender')
    if args.source_operation and script.name not in {'preserve_authoring_session.py','open_registered_source.py'}:
        parser.error('--source-operation é restrito à abertura registrada/recuperação')
    if args.adopt_session and (not args.read_only or script.name!='inspect_authoring_session.py'):
        parser.error('--adopt-session exige inspect_authoring_session.py --read-only')
    if args.reopen and (not args.source_operation or script.name!='open_registered_source.py'):
        parser.error('--reopen exige open_registered_source.py --source-operation')
    values={'BOAS_SOURCE_MODE':args.source,'BOAS_MCP_PORT':args.port,'BOAS_SOURCE_OPERATION':args.source_operation or args.read_only,'BOAS_FORCE_REOPEN':args.reopen}
    code = 'import runpy; '
    if not args.adopt_session:
        guard=root/'automation/blender/require_authoring_source.py'
        code+='runpy.run_path('+repr(str(guard))+', init_globals='+repr(values)+'); '
    code+='runpy.run_path('+repr(str(script))+', run_name="__main__", init_globals='+repr(values)+')'
    result = request('127.0.0.1', args.port, {'type':'execute_code','params':{'code':code}}, args.timeout)
    if script.name=='inspect_authoring_session.py' and result.get('status')=='success':
        adotar_sessao(result, root, args.port)
    print(json.dumps(result, ensure_ascii=False, allow_nan=False))
    if result.get('status') != 'success':
        raise SystemExit(1)
