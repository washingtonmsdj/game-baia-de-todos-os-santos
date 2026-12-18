# Pacote de runtime reproduzível — o que falta, receita e opções (decisão D1 pendente)

Documento da onda 1, tarefa nº 2, escrito em 17/12/2026 a partir do clone da
VM (commit `50eb540`, branch `vm/onda-1`). Ele **não escolhe** a estratégia de
distribuição: a decisão D1 (infraestrutura de dados/LFS) é do Ordax. O que ele
faz é fechar o diagnóstico, deixar a receita completa e comparar as opções com
os volumes que o próprio repositório declara, para a decisão ser tomada com
números. Nenhuma candidata é promovida aqui: ruas rev. 10, costa e performance
seguem `approved=false`, e o build canônico v0 segue candidato declarado.

## 1. O que falta num clone limpo (estado medido na VM em 17/12/2026)

`npm run check` verde não prova que o jogo abre: o runtime consome
`/world/runtime.json` + a release apontada, e nenhum dos dois vem do clone.
São três naturezas diferentes de ausência, e confundi-las é o que torna o
blocker difícil:

| Arquivo | Estado no clone da VM | Origem | Hash/bytes esperados |
| --- | --- | --- | --- |
| `prototypes/threejs-water-lab/public/world/runtime.json` | **ausente** (gitignored) | gerado por `tools/runtime/package_world.py`, publicado por último após o validador aprovar | sem hash versionado; é o manifesto da release (schema `boas/runtime-world-v1`) |
| `prototypes/threejs-water-lab/public/world/releases/<release>/` | **ausente** (gitignored) | idem: setores GLB + assets JSON + `manifest.json` gêmeo | cada asset/setor tem `sha256`+`bytes` no manifesto; o id da release deriva de contrato+entradas+empacotador |
| `prototypes/threejs-water-lab/public/data/official_surfaces.json` | **ausente** (gitignored) | exportação Blender `automation/blender/export_runtime_surfaces.py`, via wrapper `export_active_world.py` na janela única | **sem hash esperado versionado** (pendência, ver §4); dentro do arquivo, `source_sha256` deve ser o da fonte B30 abaixo e `coordinates` é o formato legado `x=Blender.X,y=Blender.Z,z=Blender.Y; meters` |
| `prototypes/threejs-water-lab/public/assets/city/salvador_lacerda_mvp_r30a11_full.json` | **ausente** (gitignored) | proveniência do staging da cidade, escrita pela mesma exportação Blender | contém `source_file`, `source_sha256` (B30), `export_sha256` e inventário de objetos; o empacotador recusa staging sem ele |
| `blender/salvador_lacerda_r30b30_conexao_real_recorte.blend` (fonte B30) | ponteiro LFS (~133 bytes) | Git LFS | sha256 `28c608846d8da3a7e918b7e3f8744b1c456d89176849f81406a0ddce71ad0132`, 43.411.334 bytes (oid do ponteiro confere com `production.json`) |
| `prototypes/threejs-water-lab/public/assets/city/salvador_lacerda_mvp_r30a11_full.glb` | ponteiro LFS | Git LFS (staging historicamente versionado) | oid `cdc76d660a960783a02d140aa05daf9adf6868d446f7ad9d1c9cbeea82644bec`, 36.920.676 bytes |
| `prototypes/threejs-water-lab/public/data/authored-streets/network/sector_*.bin` (25) + `glb-clip.bin` | ponteiros LFS | Git LFS | 34.904.004 bytes somados nos 25 setores (manifest da rede) + 4.949.796 do `glb-clip.bin`; sha de cada setor no `manifest.json` da rede |
| staging do ônibus (`onibus_torino_31065_v03.glb` + fonte `.blend`) | ponteiros LFS | Git LFS | GLB oid `c516df69…`, 4.662.956 bytes; fonte sha256 `494c6e85…` em `production.json`, 642.172 bytes. Hoje o pacote roda `--sem-onibus` declarado |

O que **já vem do clone** e foi conferido na VM (sha256 medidos em 17/12/2026):

- `public/data/foundation_runtime.json` — 296.272 bytes, `f7a5222c…`
- `public/data/road_graph.json` — 511.942 bytes, `d767208c…`
- `public/data/urban_slice.json` — 522.092 bytes, `2024ef78…`
- malha autoral do corredor `world/areas/mvp-centro-lacerda/authored-streets/chile-ajuda-vassouras.json` — 1.372.215 bytes, `69a05455…`
- `public/data/authored-streets/network/global.json` — 5.194.149 bytes, `fc9c9676…` (confere com o manifest da rede)
- contrato `world/areas/mvp-centro-lacerda/production.json` — sha256 `c86b7c07…` (o manifesto da release carrega esse valor em `production_sha256`)

Três consequências diretas desse inventário:

1. **`git lfs pull` sozinho não fecha o pacote.** Ele materializa fonte B30 e
   GLB da cidade, mas `official_surfaces.json` e o JSON de proveniência do
   staging são gitignored e só nascem da exportação Blender. É também por isso
   que o job `.github/workflows/package-validation.yml`, do jeito que está
   desenhado (checkout + LFS seletivo de 2 arquivos + `package_world.py
   --sem-onibus --strict-budget`), **não tem como passar a partir de um
   checkout limpo**: faltam os dois arquivos gitignored. Não rodei a CI nesta
   tarefa; a conclusão é do desenho + do pré-voo abaixo, que reproduz a mesma
   ausência localmente.
2. ~~**Mesmo com todas as entradas, o empacotamento reprova hoje** por
   proveniência defasada da malha autoral do corredor~~ — **resolvido**:
   a malha do corredor foi regenerada na onda 2 (proveniência verdadeira,
   hashes de entrada conferindo em 17/12/2026) e o `--check` do corredor
   entrou na CI na onda 3 (nº 13), junto de `slice_provenance.py`
   LFS-aware e `package_authored_network.py --verify-manifest`. O
   empacotador não está mais bloqueado por proveniência; o que falta
   para pacote novo fora do PC é só a decisão D1 (itens 1 e 3 acima e
   §4). Ver §6.
3. **A última release registrada** em `docs/reports/runtime/package_world.json`
   é `063bfaa468cfd0c8039b` (50 setores, 30.816.308 bytes de setores,
   validação estrita ok, sem ônibus). Ela **não é meta de reprodução byte a
   byte**: o id da release amarra contrato, hashes das entradas e o próprio
   empacotador, e entradas/empacotador já mudaram desde então (inclusive o
   pré-voo desta tarefa). Release nova com id novo é o comportamento correto.

### Diagnóstico fail-closed (entregue nesta tarefa)

Antes, clone sem pacote falhava de forma enganosa: `package_world.py` dizia
"Fonte alterada sem promoção no contrato" (era só o ponteiro LFS) e o
validador dizia "manifesto ilegível: ENOENT". Agora:

- `tools/runtime/package_world.py` roda um pré-voo (`preflight_inputs`) antes
  de qualquer gravação e lista cada entrada ausente ou em ponteiro LFS, com
  oid/bytes declarados, se o oid confere com o contrato, a origem dos
  arquivos gitignored e o comando de `git lfs pull --include=…` somente com
  o necessário. Nada é gravado quando reprova.
- `tools/runtime/validate_release_assets.py` distingue "pacote de runtime
  ausente neste clone" (estado esperado de clone limpo) de manifesto
  corrompido, e aponta para este documento; arquivo ausente/ponteiro LFS
  dentro de uma release também ganharam a dica de recuperação.

## 2. Receita completa: gerar `runtime.json` + release + `official_surfaces.json`

Pré-requisitos: fonte B30 materializada (LFS seletivo ou cópia do PC),
Blender na **janela única visível** (regra do `AGENTS.md`; headless fica para
validação read-only/CI) e Python 3 só com stdlib para o empacotador. Na VM
hoje não há `git-lfs` nem Blender instalados (conferido em 17/12/2026), então
os passos 1–2 são do PC ou dependem da decisão D1.

1. **Materializar só o necessário** (se a opção for LFS seletivo):
   ```bash
   git lfs pull --include="blender/salvador_lacerda_r30b30_conexao_real_recorte.blend,prototypes/threejs-water-lab/public/assets/city/salvador_lacerda_mvp_r30a11_full.glb"
   ```
   Conferir: sha256 do `.blend` = `28c60884…` (acima). Para rodar as ruas da
   rede autoral, somar `prototypes/threejs-water-lab/public/data/authored-streets/network/*.bin`
   (+34,9 MB de setores; o `glb-clip.bin` só se o recorte for usado).
2. **Exportar o staging no Blender** (janela única, fonte B30 aberta e salva,
   cena `SALVADOR | ESBOCO OFICIAL`): executar pelo MCP
   `automation/blender/export_active_world.py`. Ele roda, nesta ordem,
   `export_official_r30a11_full.py` (GLB da cidade + JSON de proveniência do
   staging) e `export_runtime_surfaces.py` (`official_surfaces.json`). Não
   escolher `.blend` por sufixo/mtime: quem decide é `production.json`.
3. **Regenerar a malha autoral do corredor** se a proveniência estiver
   defasada (hoje está, ver §1.2) — tarefa própria, com `--check` do gerador;
   sem isso o passo 4 reprova, corretamente.
4. **Empacotar fora do Blender**:
   ```bash
   python tools/runtime/package_world.py --sem-onibus --strict-budget
   ```
   (`--sem-onibus` enquanto o manifesto canônico do Torino não existir; a
   omissão vai declarada no manifesto.) O empacotador valida a release no
   disco antes de publicar `runtime.json`; reprovou, o pacote anterior segue
   valendo e nada aponta para a release quebrada.
5. **Conferir de forma independente**:
   ```bash
   python tools/runtime/validate_release_assets.py
   cd prototypes/threejs-water-lab && node scripts/gates-coast.mjs public
   ```
   O segundo é o gate da costa que hoje morre com ENOENT de
   `official_surfaces.json` (evidência em §5); com o staging gerado ele tem
   como rodar. FPS/aceite visual continuam sendo do PC, em janela focada.

Hashes esperados ao fim da receita: fonte B30 e GLB da cidade como na tabela
do §1; `production_sha256` do manifesto igual ao sha do contrato vigente;
cada asset/setor da release com sha conferido pelo validador. **Não existe
hash esperado versionado para `official_surfaces.json` nem para o JSON de
proveniência do staging** — na primeira geração conferida, registrar
sha256+bytes dos dois (neste documento ou no registro do build canônico v0)
para a receita virar conferível, e não só executável.

## 3. Comparativo das opções

Volumes declarados pelo repositório (soma dos `size` dos ponteiros LFS,
medida na VM): **132 objetos LFS, 3.151.866.149 bytes (~3,15 GB)** — 101
`.blend` somando ~3,07 GB, 5 `.glb` (~46,5 MB) e 26 `.bin` (~39,9 MB). O
seletivo do pacote (B30 + GLB da cidade) é **80.332.010 bytes (~80 MB)**; com
os setores da rede autoral, ~115 MB. A release gerada tem 30,8 MB de setores
+ 0,64 MB de setores autorais + assets JSON (superfícies ~14,95 MB segundo a
consolidação de 17/12 — registrado, não medido na VM; foundation/roads/
urban_slice/malha autoral somam ~2,7 MB medidos), ou seja, **ordem de ~48 MB
sem ônibus, antes de qualquer compressão** (estimativa declarada, não
medição). Custo monetário de quota/banda do GitHub **não foi verificado nesta
tarefa** (sem acesso fora do workspace): 3,15 GB já passa do que planos
gratuitos costumam incluir (frente 13), então ou já há pacote pago, ou o
próximo push/clone grande bate no teto — verificar o plano da conta é parte
da D1.

### Opção A — Git LFS seletivo (instalar `git-lfs` na VM/CI, baixar só o necessário)

- **Resolve:** fonte B30, GLB da cidade, setores `.bin` da rede, veículo —
  tudo que já é LFS, com o padrão que a CI já usa (`lfs: false` + pull
  `--include`). Banda por clone/CI sem cache: ~80 MB (pacote) a ~115 MB
  (pacote + rede), não 3,15 GB.
- **Não resolve sozinha:** `official_surfaces.json`, JSON de proveniência do
  staging, `runtime.json` e releases — são gitignored. Para a opção A fechar
  sozinha, seria preciso mudar a política (versionar superfícies+proveniência
  em Git/LFS, ~15 MB de JSON) **ou** gerar o staging onde houver Blender.
  Mudar `.gitignore` é decisão da D1, não desta tarefa.
- **Custo/risco:** quota de armazenamento continua sendo os 3,15 GB já
  declarados (101 revisões `.blend` retidas para sempre, sem regra de
  arquivamento frio); cada clone que ligar LFS por padrão baixa gigabytes.
  Esforço de implantação baixo (instalar `git-lfs`, documentar o pull).

### Opção B — Artefato publicado com hash (release pronta para baixar e conferir)

- **Resolve:** exatamente o que falta no clone, incluindo os gitignored:
  publica-se um arquivo (ex.: `.tar.zst`/`.zip` com `world/runtime.json` +
  `world/releases/<id>/` e, se os gates precisarem, `official_surfaces.json`)
  junto de um registro versionado com commit de origem, id da release,
  sha256+bytes do artefato e comando de conferência
  (`validate_release_assets.py` após extrair). VM e CI consomem **o mesmo
  pacote byte a byte**, sem Blender e sem baixar `.blend`.
- **Não resolve:** regenerar pacote novo continua exigindo a receita do §2 no
  PC (ou CI com staging); artefato velho sem registro de origem vira caixa
  preta — por isso o hash + commit + id são parte do formato, não enfeite.
- **Custo/risco:** ~48 MB por artefato (estimativa acima) de armazenamento/
  banda por download, muito abaixo dos 80–115 MB do LFS seletivo e sem tocar
  na quota dos 3,15 GB de fontes. Exige disciplina de publicação a cada
  pacote novo e decidir onde mora (GitHub Release, storage próprio) e por
  quanto tempo reter. A CI já sobe manifesto+relatório como artifact, mas
  isso é evidência de job, não distribuição do pacote.

### Opção C — Gerar na VM (Blender + fontes na VM, receita do §2 rodando aqui)

- **Resolve:** autonomia total de regeneração onde o trabalho pesado roda,
  inclusive `official_surfaces.json`, sem publicar artefato.
- **Não resolve / exige:** instalar Blender na VM e materializar as fontes
  (volta para a opção A nos ~80 MB), além de uma decisão explícita sobre
  exportação headless: hoje o contrato manda exportar pela janela única via
  MCP e restringe headless a validação read-only/CI. Exportar é leitura da
  cena, mas transformar isso em rotina headless na VM é mudança de processo
  que precisa ser aprovada e provada (mesmo inventário de objetos, mesmos
  hashes de saída), não presumida. CPU da VM também vira custo recorrente a
  cada regeneração.
- **Custo/risco:** maior esforço inicial e maior superfície de divergência
  (versão do Blender/exportador mudando saída sem ninguém notar, se o hash
  esperado das superfícies não for registrado antes).

### Recomendação (marcada, decisão continua do Ordax)

**Recomendada: B como caminho principal de consumo + A seletivo só para
regenerar/auditar fonte; C fica como processo de geração no PC por enquanto.**
Motivo: é a única combinação que fecha o clone limpo sem mudar política de
`.gitignore` nem processo do Blender — o artefato carrega justamente os
arquivos gitignored que o LFS não entrega, com hash conferível, banda menor
que baixar fontes, e a VM/CI passam a testar o mesmo pacote que o PC gerou.
A opção A continua necessária como infraestrutura (fontes versionadas,
auditoria, regeneração), mas como complemento, não como entrega do pacote.
Se o Ordax preferir A pura, o preço é versionar superfícies+proveniência
(~15 MB) e aceitar regenerar a release em cada clone/CI; se preferir C, o
preço é aprovar e provar exportação headless na VM antes de confiar nela.

## 4. Decisões pendentes do Ordax (D1 e dependências)

1. **D1 — estratégia**: A, B, C ou a combinação recomendada; onde o artefato
   mora e retenção, se B; instalar `git-lfs` na VM, se A/C.
2. **Quota/plano LFS da conta** para os 3,15 GB já declarados e regra de
   retenção/arquivamento das 101 revisões `.blend`.
3. **Política dos gitignored de staging**: manter gerados (exige B ou C) ou
   versionar `official_surfaces.json` + proveniência (habilita A pura).
4. **Registrar sha256+bytes esperados** de `official_surfaces.json` e do JSON
   de proveniência na primeira geração conferida (sem isso, "gerou" não é
   "gerou igual").
5. ~~**Regenerar a malha autoral do corredor**~~ — feito na onda 2 e
   guardado por `--check` na CI desde a onda 3 (§6); não é mais pendência.
6. Consertar o desenho da CI `package-validation.yml` conforme a opção
   escolhida (hoje ela não passa de checkout limpo, §1.1) — fora dos arquivos
   desta tarefa.

## 5. Verificações rodadas na VM em 17/12/2026

| Comando | Resultado |
| --- | --- |
| `python3 tools/runtime/validate_release_assets.py` (antes) | exit 1, `manifesto ilegivel: [Errno 2] … runtime.json` |
| `python3 tools/runtime/validate_release_assets.py` (depois) | exit 1, `pacote de runtime ausente neste clone: …` com receita apontada |
| `python3 tools/runtime/package_world.py --sem-onibus --strict-budget` (antes) | `ValueError: Fonte alterada sem promoção no contrato: …r30b30….blend` (enganoso: era ponteiro LFS) |
| idem (depois) | `ValueError: Pacote de runtime nao reproduzivel neste clone (fail-closed, nada foi gravado)` listando os 2 ponteiros LFS com oid/bytes, os 2 gitignored ausentes e o `git lfs pull --include=…` exato |
| `node scripts/gates-coast.mjs public` (em `prototypes/threejs-water-lab/`) | exit 1, `Error: ENOENT: no such file or directory, open 'public/data/official_surfaces.json'` (linha 8) |
| `node scripts/test-coast-core.mjs public` | exit 1, mesmo ENOENT de `public/data/official_surfaces.json` (linha 7) |
| inventário de ponteiros LFS via `git ls-files` + leitura dos ponteiros | 132 objetos, 3.151.866.149 bytes declarados (101 `.blend`, 5 `.glb`, 26 `.bin`) |
| `git lfs version` / `which blender` | git-lfs não instalado; Blender ausente na VM |

Testes Python relacionados e `git diff --stat` final: registrados no resumo
da tarefa. Nenhum arquivo fora de `docs/RUNTIME_PACKAGE.md`,
`tools/runtime/package_world.py` e `tools/runtime/validate_release_assets.py`
foi editado por esta tarefa; `.gitignore`, `production.json` e READMEs não
foram tocados.

## 6. Atualização onda 3 (nº 13, 17/12/2026): pipeline reproduzível na VM

Entregue sem decidir a D1 (que continua pendente, §4):

- `tools/requirements-pipeline.txt`: dependências geoespaciais pinadas
  (numpy, shapely, mapbox-earcut, rasterio, Pillow, scipy), instaláveis
  em um comando em venv fora do repo; núcleo do pipeline continua
  stdlib. Job `pipeline-geo` da CI instala e prova importação/CLIs no
  Python 3.11 quando arquivo geo muda.
- `tools/runtime/lfs_pointer.py`: parser único de ponteiro LFS;
  `slice_provenance.py` fecha por oid com aviso (exit 0) e reprova
  ponteiro com `--strict-materialized`; pré-voo do empacotador e
  validador de release migrados sem mudar mensagens.
- Checks na CI (`validate-python.yml`, gatilhos por entrada):
  `slice_provenance.py`, `package_authored_network.py
  --verify-manifest` (manifest/global/25 setores por oid, sem o
  documento-fonte de 65,8 MB, `approved=false` imposto) e
  `authored_streets.py --check` do corredor regenerado na onda 2.
- `build_coast.py`/`audit_terrain_coast.py`: dependência ausente avisa
  alto, declara degradação e reprova com `--strict-deps` (sem mudar
  geometria com dependências presentes; costa segue `approved=false`).

Continua esperando a D1, sem improviso: instalar `git-lfs`/baixar LFS
seletivo, obter `official_surfaces.json` + proveniência do staging fora
do PC, registrar os hashes esperados na primeira geração conferida,
gerar/conferir o primeiro pacote fora do PC, publicar artefato (opção
B) e redesenhar `package-validation.yml` conforme a opção escolhida.
