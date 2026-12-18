"""Proveniência da urban slice: carimbo na geração, validação fail-closed.

Regra: `source{file,revision,sha256,scene}` só é gravado pelo exportador que
gerou as superfícies a partir daquela fonte, no momento da geração.
Nunca carimbar uma slice existente com a fonte de produção atual só
para fechar o gate: a slice vigente nasceu da cadeia R30C (partição/
perfil), enquanto a produção declarada é R30B.30. Carimbo falso
promoveria terreno rejeitado em silêncio.

Uso (conferência, sem editar nada):
    python tools/runtime/slice_provenance.py [--strict-materialized]
Sai 0 só se world+public tiverem source idêntica à de production.json;
sai 1 listando cada divergência. Somente stdlib; não executa Blender.

Fonte em ponteiro Git LFS não materializado: o oid do ponteiro é o
sha256 do conteúdo, então oid igual ao carimbo fecha a proveniência
(exit 0 com aviso explícito de conferência por oid, não por conteúdo);
oid diferente é divergência real (exit 1). Quem precisa dos bytes em
disco (empacotar, gerar pacote) usa --strict-materialized, que reprova
qualquer fonte ainda em ponteiro.
"""
import argparse
import hashlib
import json
import re
import sys
from pathlib import Path, PurePosixPath, PureWindowsPath

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from tools.runtime.lfs_pointer import read_lfs_pointer
from tools.runtime.json_estrito import carregar_json_estrito

ROOT = Path(__file__).resolve().parents[2]
CONTRACT = ROOT / 'world/areas/mvp-centro-lacerda/production.json'
SLICES = (
    ROOT / 'world/areas/mvp-centro-lacerda/urban_slice.json',
    ROOT / 'prototypes/threejs-water-lab/public/data/urban_slice.json',
)
SHA256_RE = re.compile(r'^[0-9a-f]{64}$')
# scene faz parte da fonte: o mesmo .blend guarda várias cenas e o
# contrato de produção declara qual vale (production.load_contract exige
# scene não-vazia). Sem ela na régua, slice gerada de outra cena do mesmo
# arquivo — ou sem cena carimbada — fechava a proveniência (sonda 18/12).
SOURCE_FIELDS = ('file', 'revision', 'sha256', 'scene')


def _texto(valor):
    return isinstance(valor, str) and bool(valor.strip())


def _arquivo_fonte_valido(valor):
    """Caminho relativo simples dentro do repositório, sem escape.

    Sem esta régua, `../segredo.blend` ou caminho absoluto fazia o gate
    ler (e fechar proveniência contra) arquivo fora do repo — sonda
    18/12: traversal e absoluto com sha conferindo retornavam sem erro.
    """
    if not _texto(valor) or '\\' in valor:
        return False
    posix = PurePosixPath(valor)
    windows = PureWindowsPath(valor)
    if posix.is_absolute() or windows.is_absolute() or windows.drive:
        return False
    return all(parte not in ('', '.', '..') for parte in posix.parts)


def stamp_slice(config, source, exporter):
    """Carimba a slice recém-gerada com a fonte que a gerou.

    `source` é o dict da fonte real (ex.: contract['world_source'] da
    revisão aberta no Blender, ou a revisão filha recém-salva, com o
    sha256 calculado do arquivo salvo). Recusa carimbo incompleto:
    proveniência parcial é o mesmo que nenhuma.
    """
    if not isinstance(config, dict) or not isinstance(source, dict):
        raise ValueError('config/source devem ser objetos: não carimbar')
    missing = [f for f in SOURCE_FIELDS if not _texto(source.get(f))]
    if missing:
        raise ValueError(f'fonte sem {missing}: não carimbar proveniência parcial')
    if not _arquivo_fonte_valido(source['file']):
        raise ValueError(
            f"source.file fora do repositório: {source['file']!r}")
    if not SHA256_RE.match(source['sha256']):
        raise ValueError('source.sha256 não é um sha256 hexadecimal de 64 chars')
    if not _texto(exporter):
        raise ValueError('exporter obrigatório: quem gerou faz parte da proveniência')
    config['source'] = {
        'file': source['file'],
        'revision': source['revision'],
        'sha256': source['sha256'],
        'scene': source['scene'],
        'exporter': exporter,
    }
    return config


def provenance_errors(config, contract):
    """Divergências entre a slice e a fonte de produção declarada."""
    if not isinstance(config, dict):
        return ['slice deve ser objeto: proveniência não confere']
    errors = []
    if config.get('schema') != 'boas/urban-slice-v1':
        errors.append(f"schema inesperado: {config.get('schema')!r}")
    source = config.get('source')
    if not isinstance(source, dict):
        return errors + ['source ausente: slice sem proveniência carimbada']
    expected = contract.get('world_source') if isinstance(contract, dict) else None
    if not isinstance(expected, dict):
        expected = {}
    for field in SOURCE_FIELDS:
        if not _texto(source.get(field)):
            errors.append(f'source.{field} ausente')
        elif source[field] != expected.get(field):
            errors.append(
                f'source.{field}={source[field]!r} != produção {expected.get(field)!r}')
    if _texto(source.get('file')) and not _arquivo_fonte_valido(source['file']):
        errors.append(f"source.file fora do repositório: {source['file']!r}")
    if _texto(source.get('sha256')) and not SHA256_RE.match(source['sha256']):
        errors.append('source.sha256 malformado')
    if not _texto(source.get('exporter')):
        errors.append('source.exporter ausente: não se sabe quem gerou a slice')
    return errors


def file_sha256(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def _source_disk_check(root, config, contract, strict_materialized):
    """(errors, warnings) da fonte carimbada contra o que está em disco."""
    source = config.get('source') if isinstance(config, dict) else None
    if not isinstance(source, dict):
        return [], []  # provenance_errors já nomeia o campo ausente
    source_file = source.get('file')
    stamped = source.get('sha256')
    if not _texto(source_file) or not _texto(stamped):
        return [], []  # provenance_errors já nomeia o campo ausente
    if not _arquivo_fonte_valido(source_file):
        return [f'fonte carimbada fora do repositório: {source_file!r}'], []
    root = Path(root).resolve()
    full = (root / source_file).resolve()
    if not full.is_relative_to(root):
        return [f'fonte carimbada fora do repositório: {source_file!r}'], []
    if not full.exists():
        return [f'fonte carimbada não existe em disco: {source_file}'], []
    try:
        pointer = read_lfs_pointer(full)
    except ValueError as exc:
        return [str(exc)], []
    if pointer is None:
        # O sha carimbado tem de ser o do .blend em disco, não só o do contrato.
        actual = file_sha256(full)
        if actual != stamped:
            return [f'sha256 carimbado {stamped} != sha256 de '
                    f'{source_file} em disco {actual}'], []
        return [], []
    if pointer['oid'] != stamped:
        return [f'oid do ponteiro LFS de {source_file} {pointer["oid"]} '
                f'!= sha256 carimbado {stamped}'], []
    world_source = contract.get('world_source') if isinstance(contract, dict) else None
    if not isinstance(world_source, dict):
        world_source = {}
    declared = next(
        (valor for valor in (world_source.get('bytes'),
                             world_source.get('size'),
                             source.get('bytes'), source.get('size'))
         if valor is not None), None)
    if declared is not None and (type(declared) is not int
                                  or pointer['size'] != declared):
        return [f'size do ponteiro LFS de {source_file} {pointer["size"]} '
                f'!= bytes declarados {declared}'], []
    if strict_materialized:
        return [f'fonte não materializada (ponteiro LFS): {source_file}; '
                f'materializar: git lfs pull --include="{source_file}"'], []
    return [], [f'fonte não materializada (ponteiro LFS); oid confere com '
                f'o carimbo — conferência por oid, não por conteúdo; '
                f'materializar: git lfs pull --include="{source_file}"']


def check(root=ROOT, strict_materialized=False):
    """{slice: {'errors': [...], 'warnings': [...]}}; erro reprova, aviso não."""
    root = Path(root)
    contract = carregar_json_estrito((root / CONTRACT.relative_to(ROOT)).read_text(encoding='utf-8'))
    report = {}
    for path in SLICES:
        relative = str(path.relative_to(ROOT))
        full = root / relative
        if not full.exists():
            report[relative] = {'errors': ['arquivo ausente'], 'warnings': []}
            continue
        config = carregar_json_estrito(full.read_text(encoding='utf-8'))
        errors = provenance_errors(config, contract)
        disk_errors, warnings = _source_disk_check(
            root, config, contract, strict_materialized)
        report[relative] = {'errors': errors + disk_errors,
                            'warnings': warnings}
    return report


def main(argv=None):
    parser = argparse.ArgumentParser(
        description='Confere a proveniência da urban slice (fail-closed).')
    parser.add_argument('--root', default=str(ROOT))
    parser.add_argument('--strict-materialized', action='store_true',
                        help='reprova fonte ainda em ponteiro LFS, mesmo '
                             'com oid conferindo (fluxos que precisam '
                             'dos bytes em disco)')
    args = parser.parse_args(argv)
    report = check(root=Path(args.root),
                   strict_materialized=args.strict_materialized)
    failed = False
    for path, result in report.items():
        if result['errors']:
            failed = True
            print(f'{path}: PROVENIÊNCIA NÃO FECHA')
            for error in result['errors']:
                print(f'  - {error}')
        else:
            print(f'{path}: proveniência fecha com production.json')
        for warning in result['warnings']:
            print(f'  ! {warning}')
    if failed:
        print('Gate continua fechado: regenerar a slice da fonte de produção '
              'com o exportador carimbando source, sem editar o JSON na mão.')
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())
