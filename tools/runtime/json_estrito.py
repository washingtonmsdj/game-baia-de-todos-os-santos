"""JSON estrito para gates de dados (SSOT do parser).

O ``json.loads`` da stdlib aceita extensões que JSON de verdade (e o
``JSON.parse`` do runtime) rejeita: ``NaN``/``Infinity``/``-Infinity`` e
chave duplicada (a última vence em silêncio). Num gate de
proveniência/licença isso é fail-open: o carimbo que o validador lê
pode não ser o que o jogo lê, e número não-finito atravessa
minimum/maximum sem violar comparação nenhuma. Todo gate Python que lê
dado versionado usa este parser.
"""
import json
import math


def _sem_duplicadas(pairs):
    obj = {}
    for chave, valor in pairs:
        if chave in obj:
            raise ValueError(f'chave JSON duplicada: {chave!r}')
        obj[chave] = valor
    return obj


def _constante_invalida(nome):
    raise ValueError(f'constante JSON inválida: {nome}')


def _float_finito(texto):
    # 1e999 é JSON sintaticamente válido, mas float() transborda para
    # inf sem passar por parse_constant: número não-finito entrava no
    # gate disfarçado de literal comum (sonda 17/12).
    valor = float(texto)
    if not math.isfinite(valor):
        raise ValueError(f'número JSON não-finito (overflow): {texto}')
    return valor


def _int_finito(texto):
    # Literal inteiro gigante (10**400) não passa por parse_float: o
    # gate lia int finito arbitrário enquanto o JSON.parse do runtime
    # lê Infinity — divergência gate×jogo, e math.isfinite(int) rio
    # abaixo lança OverflowError em vez de reprovar nomeado (sonda
    # 17/12). Inteiro que não cabe em float finito não é número que o
    # runtime enxergue; reprova aqui, na fronteira única.
    valor = int(texto)
    try:
        finito = math.isfinite(valor)
    except OverflowError:
        finito = False
    if not finito:
        raise ValueError(
            f'número JSON não-finito (inteiro além de float): {texto[:32]}…')
    return valor


def carregar_json_estrito(texto):
    """json.loads rejeitando NaN/Infinity e chave duplicada.

    Aceita str ou bytes (utf-8). Levanta ValueError (JSONDecodeError é
    subclasse) com o motivo nomeado."""
    if isinstance(texto, (bytes, bytearray)):
        texto = bytes(texto).decode('utf-8')
    try:
        return json.loads(
            texto,
            object_pairs_hook=_sem_duplicadas,
            parse_constant=_constante_invalida,
            parse_float=_float_finito,
            parse_int=_int_finito,
        )
    except RecursionError:
        # Aninhamento absurdo ([[[…]]]) estoura a pilha do decoder com
        # RecursionError, que escapava dos except ValueError dos gates
        # como crash em vez de reprovação nomeada (sonda 17/12).
        raise ValueError('JSON aninhado além do limite do parser') from None
