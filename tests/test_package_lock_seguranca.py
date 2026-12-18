"""Contrato de segurança do package-lock do lab (varredura CI).

O `npm ci` da CI de JS instala exatamente o que o lockfile manda,
com install scripts (esbuild/fsevents). Nenhum contrato conferia o
arquivo: trocar o `resolved` de um pacote para um tarball de fora
e apagar/encurtar o `integrity` passava verde nas duas CIs (a de
Python dispara pela mudança no lock, mas nenhum teste lia o
conteúdo; a de JS instalava o stub e o gate respondia por ele).
Pin de action por SHA sem pin de dependência é metade do contrato.

O que se afirma, fail-closed e sem rede:

- lockfile v3, nome/versão e dependências da raiz idênticos aos do
  package.json (divergência = lock velho ou editado à mão);
- todo pacote fora da raiz mora em node_modules/, tem versão
  semver, `resolved` exatamente no registry oficial
  (https://registry.npmjs.org/<nome>/-/<base>-<versão>.tgz) e
  `integrity` sha512 canônico de 64 bytes — sem integridade o npm
  não tem o que conferir contra o tarball baixado;
- nenhuma especificação de dependência por URL/file:/link:/git
  (origem fora do registry entra por decisão declarada, não por
  edição silenciosa do lock/package);
- install script só nos declarados (esbuild, fsevents): pacote
  novo executando código na instalação reprova até ser declarado.
"""

import base64
import copy
import re
import sys
import unittest
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[1]
LAB = RAIZ / "prototypes" / "threejs-water-lab"
sys.path.insert(0, str(RAIZ / "tools" / "runtime"))
from json_estrito import carregar_json_estrito  # noqa: E402

REGISTRY = "https://registry.npmjs.org"
INSTALL_SCRIPTS_DECLARADOS = {"esbuild", "fsevents"}
RE_VERSAO = re.compile(
    r"^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$"
)
# Especificação de dependência só faixa semver do registry: URL,
# caminho local, link e git trazem código de fora do lock conferido.
RE_SPEC_FORA = re.compile(
    r"(?i)(://|^file:|^link:|^git\+|^github:|^npm:|\.tgz$)"
)


def _nome_do_caminho(caminho: str) -> str | None:
    """Nome do pacote pelo caminho node_modules (aninhado incluso)."""
    partes = caminho.split("/")
    if len(partes) < 2 or partes[0] != "node_modules" or ".." in partes:
        return None
    resto = partes[1:]
    # Consome pares node_modules/<nome> até o último pacote.
    nome = None
    i = 0
    while i < len(resto):
        if resto[i].startswith("@"):
            if i + 1 >= len(resto):
                return None
            nome = f"{resto[i]}/{resto[i + 1]}"
            i += 2
        else:
            nome = resto[i]
            i += 1
        if i < len(resto):
            if resto[i] != "node_modules":
                return None
            i += 1
    return nome


def _integrity_ok(valor) -> bool:
    if not isinstance(valor, str) or not valor.startswith("sha512-"):
        return False
    bruto = valor[len("sha512-"):]
    try:
        decodificado = base64.b64decode(bruto, validate=True)
    except (ValueError, TypeError):
        return False
    return len(decodificado) == 64 and base64.b64encode(
        decodificado).decode("ascii") == bruto


def violacoes_lock(pacote, lock) -> list[str]:
    violacoes = []
    if not isinstance(pacote, dict) or not isinstance(lock, dict):
        return ["package.json/package-lock.json não é objeto JSON"]
    if lock.get("lockfileVersion") != 3:
        violacoes.append(
            f"lockfileVersion {lock.get('lockfileVersion')!r} fora do "
            "contrato (esperado 3; formato novo exige declarar aqui)")
    for campo in ("name", "version"):
        if lock.get(campo) != pacote.get(campo):
            violacoes.append(
                f"lock {campo} {lock.get(campo)!r} diverge do "
                f"package.json {pacote.get(campo)!r}")
    pacotes = lock.get("packages")
    if not isinstance(pacotes, dict) or not pacotes:
        return violacoes + ["lock sem packages{} (npm ci sem o que conferir)"]
    raiz = pacotes.get("")
    if not isinstance(raiz, dict):
        violacoes.append("lock sem entrada raiz packages['']")
        raiz = {}
    for campo in ("name", "version", "dependencies", "devDependencies"):
        if raiz.get(campo) != pacote.get(campo):
            violacoes.append(
                f"raiz do lock diverge do package.json em {campo} "
                "(lock velho ou editado à mão; regenerar com npm install)")
    for origem, deps in (("package.json", pacote), ("lock", raiz)):
        for grupo in ("dependencies", "devDependencies",
                      "optionalDependencies", "peerDependencies"):
            mapa = deps.get(grupo)
            if mapa is None:
                continue
            if not isinstance(mapa, dict):
                violacoes.append(f"{origem}.{grupo} não é objeto")
                continue
            for nome, spec in mapa.items():
                if not isinstance(spec, str) or RE_SPEC_FORA.search(spec):
                    violacoes.append(
                        f"{origem}: dependência {nome} com especificação "
                        f"fora do registry {spec!r}")
    for caminho, entrada in pacotes.items():
        if caminho == "":
            continue
        nome = _nome_do_caminho(caminho)
        if nome is None or not isinstance(entrada, dict):
            violacoes.append(
                f"{caminho!r}: entrada fora de node_modules/ ou "
                "malformada no lock")
            continue
        if entrada.get("link") is True or entrada.get("inBundle") is True:
            violacoes.append(
                f"{caminho}: link/inBundle sem resolved/integrity "
                "conferível fora do contrato")
            continue
        versao = entrada.get("version")
        if not isinstance(versao, str) or not RE_VERSAO.match(versao):
            violacoes.append(f"{caminho}: versão inválida {versao!r}")
            continue
        base = nome.rsplit("/", 1)[-1]
        esperado = f"{REGISTRY}/{nome}/-/{base}-{versao}.tgz"
        if entrada.get("resolved") != esperado:
            violacoes.append(
                f"{caminho}: resolved {entrada.get('resolved')!r} fora "
                f"do registry oficial (esperado {esperado})")
        if not _integrity_ok(entrada.get("integrity")):
            violacoes.append(
                f"{caminho}: integrity ausente ou não é sha512 "
                "canônico de 64 bytes (npm ci sem o que conferir)")
        if entrada.get("hasInstallScript") is True \
                and nome not in INSTALL_SCRIPTS_DECLARADOS:
            violacoes.append(
                f"{caminho}: install script não declarado "
                f"(declarados: {sorted(INSTALL_SCRIPTS_DECLARADOS)})")
        for grupo in ("dependencies", "optionalDependencies",
                      "peerDependencies"):
            mapa = entrada.get(grupo)
            if mapa is None:
                continue
            if not isinstance(mapa, dict):
                violacoes.append(f"{caminho}.{grupo} não é objeto")
                continue
            for dep, spec in mapa.items():
                if not isinstance(spec, str) or RE_SPEC_FORA.search(spec):
                    violacoes.append(
                        f"{caminho}: dependência {dep} com "
                        f"especificação fora do registry {spec!r}")
    return violacoes


class TestPackageLockSeguranca(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pacote = carregar_json_estrito(
            (LAB / "package.json").read_text(encoding="utf-8"))
        cls.lock = carregar_json_estrito(
            (LAB / "package-lock.json").read_text(encoding="utf-8"))

    def test_lock_real_cumpre_contrato(self):
        self.assertEqual(violacoes_lock(self.pacote, self.lock), [])

    def test_lock_adulterado_reprova(self):
        # Regressão da sonda: cada mutação abaixo passava verde nas
        # duas CIs — o npm ci instalaria o tarball de fora (com
        # install script) e o gate responderia pelo stub.
        def mutar(fn):
            lock = copy.deepcopy(self.lock)
            fn(lock)
            return lock

        alvo = "node_modules/three"
        afrouxamentos = {
            "resolved de fora": mutar(lambda l: l["packages"][alvo].update(
                resolved="https://exemplo.invalid/three-0.180.0.tgz")),
            "resolved http": mutar(lambda l: l["packages"][alvo].update(
                resolved=l["packages"][alvo]["resolved"].replace(
                    "https://", "http://"))),
            "resolved outra versão": mutar(
                lambda l: l["packages"][alvo].update(
                    resolved=l["packages"][alvo]["resolved"].replace(
                        "-0.180.0.tgz", "-0.0.1.tgz"))),
            "sem integrity": mutar(
                lambda l: l["packages"][alvo].pop("integrity")),
            "integrity sha1": mutar(lambda l: l["packages"][alvo].update(
                integrity="sha1-AAAAAAAAAAAAAAAAAAAAAAAAAAA=")),
            "integrity curta": mutar(lambda l: l["packages"][alvo].update(
                integrity="sha512-AAAA")),
            "raiz diverge do package": mutar(
                lambda l: l["packages"][""]["dependencies"].update(
                    three="^0.0.1")),
            "install script novo": mutar(
                lambda l: l["packages"][alvo].update(hasInstallScript=True)),
            "link sem integrity": mutar(lambda l: l["packages"].update(
                {"node_modules/stub": {"link": True, "version": "1.0.0"}})),
            "pacote fora de node_modules": mutar(
                lambda l: l["packages"].update(
                    {"stub": {"version": "1.0.0"}})),
            "lockfile v2": mutar(lambda l: l.update(lockfileVersion=2)),
        }
        for nome, lock in afrouxamentos.items():
            with self.subTest(nome):
                self.assertTrue(
                    violacoes_lock(self.pacote, lock),
                    f"{nome} passou no contrato do lock",
                )
        # Dependência por URL no package.json, mesmo com a raiz do
        # lock acompanhando, é origem fora do registry.
        pacote = copy.deepcopy(self.pacote)
        pacote["dependencies"]["three"] = "https://exemplo.invalid/t.tgz"
        lock = copy.deepcopy(self.lock)
        lock["packages"][""]["dependencies"]["three"] = \
            "https://exemplo.invalid/t.tgz"
        self.assertTrue(violacoes_lock(pacote, lock))


if __name__ == "__main__":
    unittest.main()
