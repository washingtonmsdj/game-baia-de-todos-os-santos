"""Contrato de produção compartilhado pelos exportadores; sem dependência de engine."""
import hashlib
import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from tools.runtime.json_estrito import carregar_json_estrito

ROOT = Path(__file__).resolve().parents[2]
CONTRACT = ROOT / 'world/areas/mvp-centro-lacerda/production.json'
# Mesmo teto de sanidade de coordenada dos demais gates (50 km): célula
# ou raio acima disso não é streaming, é dado absurdo que colapsa a
# setorização (divisão por célula infinita põe a cidade numa célula só).
DISTANCIA_MAX_M = 50000.0
MAX_FPS_MAX = 1000.0
# Mesmo teto de sanidade do runtime (TETO_PIXEL_RATIO_MAX em
# pixelRatioAtual.js): acima de 4 não é DPR real, é teto anulado.
MAX_PIXEL_RATIO_MAX = 4.0
# Raiz servida pelo Vite do protótipo: é onde package_world grava a
# release e o world/runtime.json que o boot lê. Outro caminho dentro do
# repo (``.``, ``docs``) passava no resolve() e o empacotador gravava e
# validava a release fora da pasta servida — pacote novo invisível para
# o jogo, com o gate final verde contra a pasta errada (sonda 18/12).
PUBLIC_ROOT = 'prototypes/threejs-water-lab/public'


def sha256(path):
    digest = hashlib.sha256()
    with Path(path).open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()


def resolve(relative):
    if not isinstance(relative, str) or not relative:
        raise ValueError(f'Caminho fora do repositório: {relative!r}')
    path = (ROOT / relative).resolve()
    if not path.is_relative_to(ROOT) or Path(relative).is_absolute():
        raise ValueError(f'Caminho fora do repositório: {relative}')
    return path


def _objeto(valor, nome):
    if not isinstance(valor, dict):
        raise ValueError(f'Contrato de produção: {nome} deve ser objeto')
    return valor


def _numero(valor, nome, maximo):
    # Bool não é número, texto não coage e NaN/Infinity não atravessam
    # comparação: ``max_fps: NaN`` passava no antigo ``<= 0`` e ia parar
    # no pacote de runtime como JSON que o JSON.parse rejeita; idem
    # ``cell_m: Infinity``/``concurrency: 2.5``/``True`` (sonda 17/12).
    # O schema não valida o interior de streaming/render: este é o gate.
    if isinstance(valor, bool) or not isinstance(valor, (int, float)):
        raise ValueError(f'Contrato de produção: {nome} não-numérico: {valor!r}')
    if not math.isfinite(valor) or not 0 < valor <= maximo:
        raise ValueError(
            f'Contrato de produção: {nome} fora do domínio (0, {maximo}]: {valor!r}')
    return valor


def load_contract():
    # Parser estrito SSOT: NaN/Infinity e chave duplicada (última vencia
    # em silêncio) reprovam nomeados, como nos demais gates de dados.
    data = _objeto(
        carregar_json_estrito(CONTRACT.read_text(encoding='utf-8')), 'raiz')
    if data.get('schema') != 'boas/production-v1':
        raise ValueError('Contrato de produção incompatível')
    coordinates = _objeto(data.get('coordinates'), 'coordinates')
    meters = coordinates.get('meters_per_unit')
    if (coordinates.get('runtime') != 'X,Z,-Y'
            or isinstance(meters, bool)
            or not isinstance(meters, (int, float)) or meters != 1):
        raise ValueError('Conversão de coordenadas não suportada; exige migração explícita')
    vehicle = _objeto(data.get('vehicle'), 'vehicle')
    for source in (_objeto(data.get('world_source'), 'world_source'),
                   _objeto(vehicle.get('source'), 'vehicle.source')):
        resolve(source.get('file'))
        digest = source.get('sha256')
        if (not isinstance(digest, str) or len(digest) != 64
                or any(c not in '0123456789abcdef' for c in digest)):
            raise ValueError('Hash de fonte inválido')
        if not isinstance(source.get('scene'), str) or not source['scene']:
            raise ValueError('Cena-fonte não declarada')
    for path in _objeto(data.get('staging'), 'staging').values():
        resolve(path)
    runtime = _objeto(data.get('runtime'), 'runtime')
    public_root = runtime.get('public_root')
    try:
        public_resolvido = resolve(public_root)
    except ValueError:
        public_resolvido = None
    if public_resolvido != resolve(PUBLIC_ROOT):
        raise ValueError(
            f'Contrato de produção: runtime.public_root deve ser '
            f'{PUBLIC_ROOT}: {public_root!r}')
    streaming = _objeto(runtime.get('streaming'), 'runtime.streaming')
    _numero(streaming.get('cell_m'), 'streaming.cell_m', DISTANCIA_MAX_M)
    load_radius = _numero(
        streaming.get('load_radius_m'), 'streaming.load_radius_m', DISTANCIA_MAX_M)
    unload_radius = _numero(
        streaming.get('unload_radius_m'), 'streaming.unload_radius_m', DISTANCIA_MAX_M)
    if not load_radius < unload_radius:
        raise ValueError('Raio/histerese de streaming inválidos')
    concurrency = streaming.get('concurrency')
    if (isinstance(concurrency, bool) or not isinstance(concurrency, int)
            or not 1 <= concurrency <= 8):
        raise ValueError('Concorrência inválida')
    render = _objeto(runtime.get('render'), 'runtime.render')
    _numero(render.get('max_fps'), 'render.max_fps', MAX_FPS_MAX)
    # max_pixel_ratio vai direto ao setPixelRatio do main: texto/ausente
    # vira NaN e absurdo anula o teto declarado do manifesto.
    _numero(render.get('max_pixel_ratio'), 'render.max_pixel_ratio',
            MAX_PIXEL_RATIO_MAX)
    return data


def require_source(entry, actual_path=None):
    path = resolve(entry['file'])
    if actual_path and Path(actual_path).resolve() != path:
        raise ValueError(f'Abra a fonte registrada: {entry["file"]}')
    if sha256(path) != entry['sha256']:
        raise ValueError(f'Fonte alterada sem promoção no contrato: {entry["file"]}')
    return path
