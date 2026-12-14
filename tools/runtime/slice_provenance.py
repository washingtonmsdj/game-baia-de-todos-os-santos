"""Proveniência da urban slice: carimbo na geração, validação fail-closed.

Regra: `source{file,revision,sha256}` só é gravado pelo exportador que
gerou as superfícies a partir daquela fonte, no momento da geração.
Nunca carimbar uma slice existente com a fonte de produção atual só
para fechar o gate: a slice vigente nasceu da cadeia R30C (partição/
perfil), enquanto a produção declarada é R30B.30. Carimbo falso
promoveria terreno rejeitado em silêncio.

Uso (conferência, sem editar nada):
    python tools/runtime/slice_provenance.py
Sai 0 só se world+public tiverem source idêntica à de production.json;
sai 1 listando cada divergência. Somente stdlib; não executa Blender.
"""
import hashlib
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CONTRACT = ROOT / 'world/areas/mvp-centro-lacerda/production.json'
SLICES = (
    ROOT / 'world/areas/mvp-centro-lacerda/urban_slice.json',
    ROOT / 'prototypes/threejs-water-lab/public/data/urban_slice.json',
)
SHA256_RE = re.compile(r'^[0-9a-f]{64}$')
SOURCE_FIELDS = ('file', 'revision', 'sha256')


def stamp_slice(config, source, exporter):
    """Carimba a slice recém-gerada com a fonte que a gerou.

    `source` é o dict da fonte real (ex.: contract['world_source'] da
    revisão aberta no Blender, ou a revisão filha recém-salva, com o
    sha256 calculado do arquivo salvo). Recusa carimbo incompleto:
    proveniência parcial é o mesmo que nenhuma.
    """
    missing = [f for f in SOURCE_FIELDS if not source.get(f)]
    if missing:
        raise ValueError(f'fonte sem {missing}: não carimbar proveniência parcial')
    if not SHA256_RE.match(str(source['sha256'])):
        raise ValueError('source.sha256 não é um sha256 hexadecimal de 64 chars')
    if not exporter:
        raise ValueError('exporter obrigatório: quem gerou faz parte da proveniência')
    config['source'] = {
        'file': source['file'],
        'revision': source['revision'],
        'sha256': source['sha256'],
        'exporter': exporter,
    }
    if source.get('scene'):
        config['source']['scene'] = source['scene']
    return config


def provenance_errors(config, contract):
    """Divergências entre a slice e a fonte de produção declarada."""
    errors = []
    if config.get('schema') != 'boas/urban-slice-v1':
        errors.append(f"schema inesperado: {config.get('schema')!r}")
    source = config.get('source')
    if not isinstance(source, dict):
        return errors + ['source ausente: slice sem proveniência carimbada']
    expected = contract.get('world_source') or {}
    for field in SOURCE_FIELDS:
        if not source.get(field):
            errors.append(f'source.{field} ausente')
        elif source[field] != expected.get(field):
            errors.append(
                f'source.{field}={source[field]!r} != produção {expected.get(field)!r}')
    if source.get('sha256') and not SHA256_RE.match(str(source['sha256'])):
        errors.append('source.sha256 malformado')
    if not source.get('exporter'):
        errors.append('source.exporter ausente: não se sabe quem gerou a slice')
    return errors


def file_sha256(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def check(root=ROOT):
    contract = json.loads((root / CONTRACT.relative_to(ROOT)).read_text(encoding='utf-8'))
    report = {}
    for path in SLICES:
        full = root / path.relative_to(ROOT)
        if not full.exists():
            report[str(path.relative_to(ROOT))] = ['arquivo ausente']
            continue
        config = json.loads(full.read_text(encoding='utf-8'))
        errors = provenance_errors(config, contract)
        # O sha carimbado tem de ser o do .blend em disco, não só o do contrato.
        source_file = (config.get('source') or {}).get('file')
        if source_file and (root / source_file).exists():
            if file_sha256(root / source_file) != config['source']['sha256']:
                errors.append(f'sha256 carimbado != sha256 de {source_file} em disco')
        elif source_file:
            errors.append(f'fonte carimbada não existe em disco: {source_file}')
        report[str(path.relative_to(ROOT))] = errors
    return report


def main():
    report = check()
    failed = False
    for path, errors in report.items():
        if errors:
            failed = True
            print(f'{path}: PROVENIÊNCIA NÃO FECHA')
            for error in errors:
                print(f'  - {error}')
        else:
            print(f'{path}: proveniência fecha com production.json')
    if failed:
        print('Gate continua fechado: regenerar a slice da fonte de produção '
              'com o exportador carimbando source, sem editar o JSON na mão.')
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())
