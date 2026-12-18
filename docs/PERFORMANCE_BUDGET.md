# Orçamento de runtime — v1 (candidato)

**Estado: candidato, `approved=false`.** Régua formal de performance do
build canônico v0 ([`BUILD_CANONICO.md`](BUILD_CANONICO.md)), criada na
onda 5 (tarefa nº 15, Fases A+B) a partir da frente 10. Registrá-la não
aprova o build v0, ruas rev. 10, costa nem o relatório de performance de
16/12 — promoção é gate humano (D6). Espelho legível por máquina:
[`reports/perf/orcamento-runtime-v1.json`](reports/perf/orcamento-runtime-v1.json)
(schema `boas/perf-budget-v1`), idêntico à constante de
`prototypes/threejs-water-lab/scripts/orcamento-runtime-core.mjs`
(guarda SSOT em `test-orcamento-runtime.mjs`).

**Regra-mãe: remedida antes de otimizar.** Número sem URL, configuração,
hardware, foco de janela e cache declarados não entra no orçamento.
Trocar teto = nova versão (v2) com justificativa aqui — nunca editar
teto para uma medição passar.

## Escalabilidade e tiers (decisão de Ordax, 18/12/2026)

O jogo é **para todos os jogadores**, não só para o PC de Ordax: ele é
escalável, com controle de qualidade por tiers adaptativos (e escolha
manual), e a **GTX 750 é o piso de referência, não o teto**. A régua de
tiers no código é `TIERS_CEU`/`NIVEIS_QUALIDADE` em
`prototypes/threejs-water-lab/src/qualidadeAdaptativa.js`
(`alta`/`media-alta`/`media`); este documento não duplica essa tabela.

Consequências para ler o resto deste orçamento:

- As condições e tetos v1 abaixo (GTX 750, 1920×1080, pixelRatio
  ≤ 1,25, sombras desligadas, alvo D5 de 30 FPS) valem para a
  **medição no piso**. Não são limite universal de qualidade: em
  hardware mais forte, os tiers altos devem entregar o máximo do
  motor (água/céu/reflexo/sombras, pixelRatio e FPS acima dos do
  piso), e em hardware fraco a qualidade reduz de forma automática
  ou manual — sem que a redução do piso vire o padrão de todos.
- Efeito rejeitado **no piso** por custo (ex.: FFT, refração planar e
  clipmap na água, registrados em `PROJECT_STATUS.md`) está rejeitado
  naquele tier, não no jogo inteiro: pode voltar como candidato de
  tier alto, com medição própria declarada, sem promover nenhuma
  candidata (`approved=false` continua valendo).
- Tier ou limiar novo só entra com medição declarada (hardware, URL,
  configuração, foco e cache, pela regra-mãe); número de tier alto
  sem medição é pendência, não teto nem promessa.

## Condições de medição (fazem parte do teto)

- Hardware-alvo (piso, D5 pendente): **GTX 750, 1920×1080, pixelRatio
  ≤ 1,25, janela focada, sombras desligadas** — única máquina com
  medição (16/12). Aceite de FPS/frame **só no PC focado**; na VM
  (headless) o bench roda em modo `--registro` e reprova só o
  determinístico (draw calls, triângulos, bytes, fallback, configuração).
- URL canônica v0 exata + `autostart=1`, perfil limpo, cache frio/quente
  declarado, `configEfetiva.buildCanonico='v0'`, zero fallback,
  `contextLost=false`. Perda de foco em aceite = execução inválida,
  não "FPS baixo".
- Sem gaming: escala final da qualidade adaptativa abaixo do piso,
  fallback de dado ou janela sem foco reprovam mesmo com FPS bonito.
- Orçamento **por setor** da cidade continua o de
  `tools/runtime/core_nodes.py` (`--strict-budget`); este documento é o
  agregado em runtime (por vista, boot, chunk), sem duplicar aquele.

## Tetos v1 por cena nomeada

Cenas do bench: `spawn-dia` (canônico puro), `waterfront` (Praça
Cairu/Mercado Modelo olhando a água, reflexo ativo), `spawn-chuva`
(variante de estresse declarada, `clima=chuva`, `buildCanonico=null`
por desenho), `overview-topdown` (passe de reflexo entra na conta).
Vista nova = linha nova na tabela e no JSON.

| Dimensão | Teto v1 | Origem | Calibrado |
|---|---|---|---|
| FPS mediano sustentado | ≥ 30 | proposto (perfil declara `max_fps=30`; 60 inviável com ≥2 substeps — teto medido ~53) | não |
| Frame p95 | ≤ 40 ms | proposto | não |
| CPU p95 (update+render) | ≤ 26 ms | derivado (33,3 ms − margem) | não |
| Draw calls/vista | ≤ 600; `spawn-dia` ≤ 500 | gate D atual + comentário 599/600 na chuva; spawn-dia 408 pré-canônico | 600 sim; 500 não |
| Triângulos/vista | ≤ 2,5 M (meta ≤ 1,5 M pós-remedida) | gate D atual | sim |
| Long frames (>50 ms) | ≤ 1% da janela, fora warmup | proposto | não |
| Escala qualidade adaptativa final | ≥ 0,75 | proposto (piso do código hoje: 0,7) | não |
| Boot até jogável | p95 ≤ 45 s (p50 alvo 20 s) | proposto (episódio de 89 s vira regressão) | não |
| Bytes de boot até jogável | sem teto v1 — só registro | pendente pós-streaming (baseline pré ≈ 45 MB ruas+costa) | não |
| JS inicial gzip (sem Rapier) | ≤ 600 KB | proposto (dist VM 17/12: index gzip 1.264.503 B, soma assets gzip 1.308.836 B) | não |
| Chunk Rapier gzip | ≤ 900 KB | proposto (chunk próprio é Fase C) | não |
| Memória residente | só registro v1 (geometries/textures/programs, setores, heap JS) | sem teto honesto antes de medir | não |

**Teto não calibrado gera aviso, não falha**, até a primeira medição de
aceite no PC calibrar (aí nasce a v2 ou o teto vira `calibrado=true`
com a medição citada). O gate D do smoke lê os tetos daqui
(`gateD` no JSON): piso de gate 24 FPS / frame p95 50 ms ≠ alvo de
aceite 30 FPS / 40 ms enquanto o alvo não calibra — um teto só, uma
fonte só, divergência declarada.

## Como medir

```bash
cd prototypes/threejs-water-lab
npm run build            # chunk medido a partir de dist/
npm run bench:canonico -- --registro            # VM/headless
npm run bench:canonico -- --registro --boot-n 3 --variantes
npm run bench:canonico -- --aceite --attach     # PC focado (CDP_ENDPOINT/TARGET_URL)
npm run bench:canonico -- --negativo=sem-ruas   # sucesso = reprovar nomeando buildCanonico
npm run check:chunk                             # gate de tamanho (aviso até calibrar)
node scripts/test-orcamento-runtime.mjs         # núcleo puro, sem navegador
```

O bench emite JSON `boas/perf-bench-v1` (commit, URL, ambiente/GPU,
cache, boot por etapa com bytes por tipo, cenas com agregados +
amostras brutas, veredito do núcleo, `approved=false`). Exit 0 dentro
do orçamento, 1 fora/pré-condição violada, 2 infraestrutura (ex.:
pacote de runtime ausente no clone — fail-closed nomeado). Arquivar
execução de aceite em `docs/reports/perf/bench-canonico-<data>-<maquina>.json`
via `--saida`.

Remedidas da primeira execução completa (fecham as dúvidas da frente
10): cidade pós-instancing (`--variantes`: `instancing=0` × canônico —
266 malhas × ~670 calls), chuva confirmando/derrubando 599/600, boot
N=3 com etapas/bytes, custo do reflexo (`water=0` × canônico) e
substeps × CPU (este último só registro: substeps não são expostos no
snapshot hoje).

## Estado da entrega (17/12/2026, onda 5)

- Fase A entregue: este documento + JSON v1 + núcleo avaliador puro +
  teste + gate D lendo da régua.
- Fase B entregue como instrumento: `bench-canonico.mjs` +
  `check-chunk-budget.mjs`. **Primeira execução completa pendente**:
  na VM falta o pacote de runtime (`public/world/runtime.json`
  ausente), então o bench prova o fail-closed (exit 2 nomeado) e o
  chunk atual é medido de `dist/`; aceite e remedidas dependem do PC
  (GTX 750 focada) ou da infra de dados (D1).
- Fase C (dieta do chunk: `vite.config.js`/`manualChunks` + `import()`
  dos opt-in em `main.js`) **não executada**: pelo portão da prep, só
  depois de A+B com números congelados, e `main.js` é do integrador.
  O medidor (`check:chunk`) já existe para o antes/depois.
- Limitações declaradas: frame p50/p99 por frame e substeps observados
  exigem hook no jogo (`?bench=1` em `main.js`, integrador); hoje o
  bench agrega o p95 de janela do `perfSnapshot` (240 frames) e
  amostras de `snapshot()` a ~10 Hz, sem inventar o resto.
  Posicionamento waterfront usa marco real + teleporte do corpo Rapier
  e afirma a posição final; sem marco/teleporte, a cena reprova
  nomeada em vez de medir a vista errada.
- Revisão da entrega (mesma onda): foco/`contextLost`/`pixelRatio`
  são avaliados durante as cenas (não só no boot), o teto de boot
  compara o p95 das repetições, tempo de boot em `--registro` é só
  registro (bytes/chunk reprovam nos dois modos) e, no `--aceite
  --attach` sem reload/navegação própria, boot e `spawn-chuva` são
  declarados não medidos — aceite incompleto reprova nomeado, sem
  número falso (`--boot-n>=2` mede boot quente via reload).

## Decisões pendentes (⭐ recomendada)

- **D5 — alvo do piso:** ⭐ 30 FPS sustentados na GTX 750, 1080p,
  pixelRatio ≤ 1,25, chuva e reflexo ligados, sombras desligadas;
  60 FPS só aspiracional **no piso** — tiers altos miram acima disso
  conforme o hardware (seção de escalabilidade acima), sem número
  fechado até medição declarada.
- **D2 — v0:** ⭐ aprovar como candidata oficial de medição (não promove
  ruas/costa/performance).
- **D1/D8 — pacote de runtime e rev. 8–10:** ⭐ materializar/sincronizar
  antes do aceite, para medir o dado que o gate humano vai julgar.
- **D3 — papel do Three.js:** ⭐ se engine do MVP web, executar a Fase C
  inteira; se laboratório, parar em A+B.
- **D6 — gate humano:** ⭐ depois da primeira execução de aceite, com o
  JSON arquivado como evidência.
