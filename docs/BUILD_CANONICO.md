# Build canônico do vertical slice — v0 (candidato)

**Estado: candidato declarado, pendente de aprovação formal.** Este documento
congela a configuração única de avaliação do vertical slice (onda 1, tarefa 1,
17/12/2026), a partir da proposta da frente 02. Registrá-la **não aprova** a
v0 nem promove nenhuma candidata: ruas autorais rev. 10, costa autoral e o
relatório de performance seguem `approved=false`, e o slice segue em
`terrain_review`. A aprovação formal da v0 é decisão pendente de Ordax, após o
smoke vivo e o playtest no PC.

Registro legível por máquina deste congelamento:
[`reports/canonical/boas-slice-v0.json`](reports/canonical/boas-slice-v0.json)
(id `boas-slice-2026-12-17-v0`). Trocar qualquer parâmetro, dado ou hash gera
uma **nova versão** (v1, v2, …) com registro novo; nunca editar o JSON de um
congelamento passado.

## Estado nas ondas 2–5 (17/12/2026, patch local)

As ondas 2–5 trabalharam sobre esta v0 **sem alterar sua configuração
congelada e sem aprová-la**: o JSON acima continua `approved=false`, ruas
rev. 10, costa e performance continuam candidatas e o slice continua em
`terrain_review`. O trabalho acumulado está como patch local na branch
`vm/onda-2`, sobre o commit `9ccb01a` da onda 1, ainda sem commit nem
publicação — mais de 250 arquivos no `git status` na observação desta
edição. Publicar esse lote depende de janela combinada com Ordax (decisão
D8); até lá, reproduzir o estado fora da VM continua pendente.

O que as ondas mudaram em volta do canônico, sem mudar a URL:

- **Onda 2:** smoke canônico fail-closed (`npm run smoke:canonico`, com
  pré-voo que reprova nomeando o pacote de runtime ausente), missão
  Lacerda → Mercado, contrato de travessias da rede autoral, streaming de
  ruas e costa e colisão da câmera do veículo. `npm run check` verde ao
  fechar a onda.
- **Onda 3:** integração no `main.js` (streaming, timeout de boot,
  autostart somente-leitura), save/objetivo em fonte única, vocabulário
  único de câmera, correções de veículo e de água/barco/nado, pipeline
  reproduzível na VM, licenças/créditos com gate fail-closed, CI de JS com
  manifesto de smokes, roteiro do gate humano
  ([`GATE_HUMANO_RUAS_COSTA.md`](GATE_HUMANO_RUAS_COSTA.md)) e passe de
  documentação de segunda camada.
- **Onda 4:** fechamento da integração pendente (etapas e aborto de
  prefetch no boot, `storageDaSessao`, watchdog e estados do menu, save
  semântico), correções de jogador, dados/proveniência, áudio/vida visual,
  janelas da cidade, HUD e veículo, e núcleos de tráfego e pedestres sobre
  a rede autoral provados headless — núcleo provado não é fiação no
  canônico provada; a limitação declarada abaixo continua valendo até o
  smoke vivo afirmar a fonte de navegação.
- **Onda 5 e rodadas paralelas:** segundo integrador do `main.js` (céu,
  áudio, veículo, save), lote provado com `npm run check` verde registrado
  em 17/12 às 16:53 (build com 96 módulos), orçamento de streaming medido
  de forma declarada (montagem separada de fetch, bytes sem metadado como
  `null` nomeado, avaliação fail-closed), e a fila de água/céu em Three.js
  aplicada em núcleos puros com testes: dispersão física e slope map,
  campo de profundidade, cais molhado/caústica, reflexo planar e wake na
  água; núcleo do céu, Sky Preetham, IBL, fog direcional, nuvens, sombra
  de uma cascata desligada por padrão, ciclo do dia opt-in e tiers de
  qualidade no céu. Nada disso promove candidata; aceite visual e
  medição em GPU real continuam pendentes no PC de Ordax. **Exceção
  registrada (C10): o céu liga por padrão** (`ceu!=0`), então a URL
  canônica v0 hoje roda com Preetham+IBL+fog direcional+nuvens que não
  existiam no registro congelado — ver v0.1 candidata abaixo.

Decisão D3 parcial registrada em 17/12: o jogo é inicialmente para
Three.js, usando o máximo do motor — água e céu são pauta principal de
qualidade — com núcleos puros agnósticos de engine para não travar uma
engine futura. Isso não aprova a v0 nem muda a configuração acima.

## v0.1 candidata — céu ligado por padrão (C10, `approved=false`)

Registro declarativo, **sem aprovar nada e sem editar o JSON da v0**:
desde as rodadas de água/céu, a mesma URL canônica v0 executa com o céu
novo ligado por padrão. Visual e custo diferem do congelamento v0;
qualquer medição nova do canônico vale para esta v0.1 candidata até
Ordax aprovar/rejeitar formalmente (decisão D2).

Flags do céu (tabela completa no README do protótipo):

| Flag | Padrão na URL canônica | Efeito |
|---|---|---|
| `ceu` | ligado (`ceu=0` desliga) | Sky Preetham + fog direcional; `ceu=0` volta ao gradiente legado (A/B, fora do canônico) |
| `ibl` | ligado (`ibl=0` desliga) | IBL/PMREM do domo; tier médio da qualidade adaptativa também desliga |
| `nuvens` | ligado (`nuvens=0` desliga) | nuvens fbm 2D por clima |
| `hora` | ausente (dia 16h30 jogável; menu/vitrine 17h10 dourada — decisão Ordax 2026-12-18, candidata) | hora inicial do céu/ciclo; `?hora=` explícito vence os padrões |
| `ciclo` | desligado (`ciclo=1` liga) | ciclo do dia jogável; fora do canônico até decisão de duração/início |
| `velocidade` | `1` (só com `ciclo=1`) | velocidade do ciclo |
| `tonemap` | `aces` | curva `aces`/`agx`/`neutro` (A/B) |
| `ceuSpike` | desligado | spike `csm2`/`atlas`/`hillaire`, opt-in de medição |
| `raios` | desligado (`raios=1` liga) | god rays falsos + lente molhada (candidato) |
| `sombra` | desligado (`sombra=1` liga) | sombra real do sol, 1 cascata (candidata, sem medição no PC) |
| `avatar` | `articulado` (`avatar=capsula` é A/B) | avatar procedural do jogador |
| `streaming` | ligado (`streaming=0` é carga total) | streaming por setor de ruas/costa autorais |

O smoke canônico afirma o estado efetivo em `configEfetiva.resolvido.ceu`:
`optIn` e `enabled` verdadeiros, `erro` vazio, `ibl.ativo` verdadeiro sem
`ibl.erro`, e `cicloOptIn` falso. Céu degradado para o legado ou IBL
inativo (inclusive por queda de tier) reprova nomeando o campo — medir
um céu diferente do declarado em silêncio é o defeito que o C10 fecha.
Na mesma régua, o smoke afirma os demais defaults da tabela acima
(nuvens ativas, `toneMapping=aces`, spike e sombra desligados, `raios`
desligado, streaming ligado, avatar `articulado`) e confere a URL bruta
(`urlSearch`) exata, sem parâmetro duplicado — inverter um padrão ou
duplicar parâmetro reprova nomeando o campo, não mede outro build.
Flags extras na URL (`ceu=1`, `ciclo=1`, …) continuam fora da URL
canônica: `buildCanonico` vira `null`, como qualquer parâmetro extra.

## URL canônica v0

Sessão humana:

```text
http://127.0.0.1:5173/?ruas=1&costa=1&water=1&traffic=1&vehicle=1&npc=calcada&audio=1&camera=tp&clima=dia&vida=1&instancing=1
```

Automação (smoke) — difere **só** pelo menu:

```text
http://127.0.0.1:5173/?ruas=1&costa=1&water=1&traffic=1&vehicle=1&npc=calcada&audio=1&camera=tp&clima=dia&vida=1&instancing=1&autostart=1
```

`autostart=1` existe no código clonado (`src/telaInicio.js` lê
`params.get('autostart') === '1'`): pula a tela inicial e não restaura nem
grava save de missão, sem mudar mundo, física ou sistemas. É a única diferença
permitida entre a sessão medida e a sessão humana.

Pré-requisito para abrir: o pacote de runtime gerado (`/world/runtime.json` +
release), produzido a partir da fonte ativa de
`world/areas/mvp-centro-lacerda/production.json`. Sem ele, a tela mostra o
erro de pacote ausente — ver Limitações.

## Por que cada parâmetro entra

| Parâmetro | Motivo |
|---|---|
| `ruas=1` | Rede jogável atual (rev. 10, gates do gerador verdes no manifest). Candidata declarada, `approved=false`. |
| `costa=1` + `water=1` | Waterfront completo (cais, píeres, saídas da água, nado, barco). Um sem o outro é configuração intermediária de laboratório. Costa candidata, `approved=false`. |
| `traffic=1` | Sem ele, em `terrain_review`, não há carros ao vivo. Entra como opt-in de prova; **não aprova o terreno**. |
| `vehicle=1` | Dirigir é parte do loop pretendido; fora do canônico, o veículo nunca é avaliado junto do resto. Experimental declarado. |
| `npc=calcada` | Pedestre na rede de calçada é a intenção de produto. Risco assumido nas Limitações. |
| `audio=1` | Som é parte da experiência; nasce após gesto do usuário. |
| `camera=tp` | A decisão de produto registrada é terceira pessoa estilo GTA (`docs/CAMERA_MODES.md`); fixar na URL elimina a câmera salva do navegador da equação. Se a abertura top-down deve continuar oficial nesta fase, troca-se só este token numa v1 registrada — o que não pode é ficar implícito/salvo. |
| `clima=dia` | Fixa o clima e vence as settings salvas; é o default e a condição das medições existentes. Outros climas são variantes. |
| `vida=1`, `instancing=1` | Já são o padrão (`≠0`), mas explícitos protegem o canônico de uma futura inversão de default mudar o build sem mudar a URL. |

Fora da v0, com motivo: `viagem=1` (muda o comportamento dos carros, sem
evidência de overlap/vermelho sob viagens); `npc=real` (alternativa, não
complemento); `curbs=1`/`crossings=1` (inertes com ruas autorais carregadas —
incluí-los fingiria cobertura); `rede=0`, `vida=0`, `instancing=0`,
`luzvida`, `crepusculo=1`, `topdown=0`, `bootTimeoutMs` (fallbacks, ajustes e
diagnóstico de laboratório). Ônibus Torino/Integra fica fora até haver
evidência de ligação ao slice.

## Limitações declaradas

- **Tráfego e NPC ainda fora da rede autoral no canônico.** `traffic=1`
  força tráfego sobre o slice em `terrain_review` (gate de prova, não
  aprovação do terreno) e `npc=calcada` usa a rede de calçada. As ondas 4–5
  entregaram núcleos de tráfego e pedestres sobre a rede autoral provados
  headless, mas isso não prova fiação nem fonte de navegação na sessão
  canônica; a limitação só cai com o smoke vivo afirmando a fonte.
- **Combinação não é soma das partes.** Com `ruas=1`, as meshes de crossings
  (zebra/rampas, inclusive o crossings implícito de `npc=calcada`) e a colisão
  de meio-fio autoral não entram (`main.js`: ambos exigem `!ruasDoc`).
- **Pacote de runtime ausente no clone.** Na VM, `public/world/` contém só
  `pedestrian-runtime.json` e `pedestrian-stitch-overlay.json`;
  `runtime.json`, `releases/` e `public/data/official_surfaces.json` são
  gitignored e não estão presentes, e a fonte Blender ativa (R30B.30) é um
  ponteiro Git LFS de 133 bytes, objeto não baixado. Sem o pacote, o jogo não
  abre a partir de clone limpo — e `npm run check` verde não prova que abre.
  Os campos de hash do pacote no JSON v0 estão **pendentes declarados**
  (`null` com motivo), a preencher onde o pacote existir.
- **Ruas rev. 8–10 fora do GitHub.** O estado congelado é o commit base
  `50eb540` (16/12/2026) mais edições locais de 17/12 ainda não commitadas;
  reproduzir a v0 fora desta VM/PC depende de commit/sincronização pendentes.
- **Fallback declarado não derruba o boot.** Falha de carga de ruas/costa/NPC
  cai para fallback com motivo no snapshot. Aceite da v0 é *fail-closed* sobre
  a configuração efetiva (abaixo), não sobre a URL ter aberto: qualquer
  fallback reprova.
- **Combinação nunca provada junta.** Ruas+costa+água+tráfego+veículo+NPC
  calçada+áudio não tem evidência registrada como conjunto. Smoke vivo, FPS em
  janela focada e capturas de referência estão pendentes no PC (GPU real).
- **Áudio** só nasce após gesto do usuário; smoke prova o estado declarado no
  snapshot, não audibilidade.

## Estado de navegador pinado

Mesma URL ≠ mesmo jogo sem pinar o estado persistido. O registro canônico
exige perfil limpo:

- `localStorage` sem `bay-camera-v1` (câmera salva) — `camera=tp` vence o
  salvo, mas a medição parte de perfil limpo;
- settings da pausa nos defaults (`defaultSettings`): qualidade automática,
  clima `dia`, maxFps 30 do manifesto, FOV 68, sensibilidade 1, mudo desligado,
  HUD visível; pixelRatio teto 1,25 do manifesto;
- sem save de missão restaurado (automação com `autostart=1` nasce no spawn e
  não grava save; sessão humana de avaliação começa partida nova);
- toda medição declara resolução/DPR, GPU/navegador/SO, foco de janela e a
  escala da qualidade adaptativa ao fim da janela (o snapshot já expõe).
  Medição sem janela focada não vale como aceite.

## Como conferir a configuração efetiva

`window.__ALL_SAINTS__.snapshot().configEfetiva` (bloco somente-leitura em
`prototypes/threejs-water-lab/src/main.js`) expõe:

- `buildCanonico`: `'v0'` só quando a URL bate exatamente com os parâmetros
  canônicos acima (admitindo só `autostart=1` extra, sem parâmetro
  duplicado); qualquer outro parâmetro extra, ausente, divergente ou
  duplicado resulta `null`;
- `approved: false` e os `parametros` brutos da URL;
- `resolvido`: opt-in × carregado/fallback de ruas (com `fonte`), costa,
  água, tráfego (com `terrainReview`), viagens, veículo, NPC (com
  `fontePedonal`), curbs, crossings, áudio, câmera inicial/atual, clima
  efetivo, vida visual, instancing e autostart.

O smoke canônico entregue na onda 2 (`npm run smoke:canonico`) afirma
fail-closed sobre esse bloco e os resumos existentes: ruas `loaded=true` e
`fonte='rede'`, costa `loaded=true`, água ligada, `trafficGate.enabled=true`
com `terrainReview` declarado, veículo ligado, fonte pedonal de calçada,
câmera inicial em terceira pessoa, clima `dia`, zero fallback, zero erro de
console. O pré-voo sem pacote de runtime já reprova nomeando a ausência; o
positivo vivo continua pendente do pacote e do PC.

## Hashes e proveniência

Hashes SHA-256 calculados na VM em 17/12/2026 dos arquivos presentes
(manifest de ruas, `coast.json`, `urban_slice.json`, rede de calçada, rede
viária, `production.json`, `package.json`/`package-lock.json` e `main.js` após
o bloco `configEfetiva`) estão no JSON v0, junto de commit base, branch,
estado da árvore de trabalho e versões de Node/npm/Three/Vite da VM. O hash da
fonte Blender R30B.30 é o declarado em `production.json` (objeto LFS não
baixado, não recalculado). Hashes do pacote de runtime: **pendentes
declarados** (ver Limitações).

## Verificação desta tarefa

- Grep em `prototypes/threejs-water-lab/src/`: `autostart` existe
  (`src/telaInicio.js`); `predios` não é lido como parâmetro (só
  `relatorio.predios` interno e comentários) — a flag fantasma `?predios=0`
  foi removida do README do protótipo.
- `npm run check` em `prototypes/threejs-water-lab/` (validate + vite build):
  **verde** na VM em 17/12/2026 (build concluído, 86 módulos). Isso prova
  validate+build, não que o jogo abre sem o pacote de runtime.
- Nenhum `approved` foi alterado; nenhum commit foi feito por esta tarefa.

Pendente (PC do Ordax): gerar/sincronizar o pacote de runtime e preencher seus
hashes; rodar o smoke canônico vivo fail-closed; medir FPS em janela focada;
playtest visual da combinação v0 e decisão `camera=tp` × abertura top-down;
capturas/vídeo de referência; gate humano de ruas rev. 10 e costa neste build;
aprovação formal da v0.

## Histórico de versões do canônico

| Versão | Data | Commit base | Estado | Motivo |
|---|---|---|---|---|
| v0 | 17/12/2026 | `50eb540` + edições locais de 17/12 não commitadas | candidato, aprovação formal pendente | Primeira configuração única de avaliação do vertical slice (onda 1, tarefa 1) |

## Régua de performance (nº 15)

A performance desta v0 é medida contra o orçamento de runtime v1 em [`PERFORMANCE_BUDGET.md`](PERFORMANCE_BUDGET.md) (espelho `reports/perf/orcamento-runtime-v1.json`), com `npm run bench:canonico` no lab — sem alterar a configuração congelada acima nem aprovar candidata alguma.

## Pré-condição de publicação (nº 16)

Nenhum artefato deste build pode ser declarado "build público" sem
`node prototypes/threejs-water-lab/scripts/validar-licencas-build.mjs`
verde (fail-closed; `--comercial` para release comercial). Em 17/12/2026
ele reprova: LICENSE raiz ausente (decisão D4) e citação exata da
ortoimagem nula (fonte primária pendente). Gate verde não é parecer
jurídico nem promove candidata alguma.
