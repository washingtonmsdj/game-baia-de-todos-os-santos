# scripts/ do lab Three.js

Catálogo regenerado em 17/12/2026 (onda 5, reposição; anterior: onda 4) a partir dos arquivos reais da pasta: **201 scripts `.mjs`** além deste README e de `manifesto-smokes.json` (131 testes unitários JS; 28 smokes vivos; 11 provas/auditorias; 3 passes visuais vivos; 2 smokes de runtime nomeados; 7 gates/núcleos puros; 19 outros). O catálogo anterior já estava atrasado
pelos scripts das ondas 4–5 (testes novos sem registro); este substitui a lista, preservando as
ressalvas úteis dele. Regenerar o catálogo antes de usar a lista para
apagar, mover ou declarar órfão qualquer script. Teste/smoke/prova são
entrypoints manuais: não ter referência fora daqui não é ser órfão.

## Entradas do package.json

- `npm run dev` → `vite --host 0.0.0.0`
- `npm run build` → `vite build`
- `npm run validate` → `node scripts/validate.mjs`
- `npm run smoke` → `node scripts/runtime-smoke.mjs` (gates A–C, via CDP)
- `npm run check` → `npm run validate && npm run build`
- `npm run preview` → `vite preview --host 0.0.0.0`
- `npm run stage:bus` → `node scripts/stage-integra-bus.mjs`
- `npm run smoke:de` → `node scripts/runtime-smoke-gates-de.mjs` (gates D–E)
- `npm run smoke:canonico` → `node scripts/smoke-canonico.mjs` (build canônico v0 fail-closed: perfil limpo pré e pós-boot (autostart somente-leitura; chave criada pelo boot reprova em `perfilLimpo.posBoot.*`), `configEfetiva`, gates A–C/E + D registro, JSON arquivável; `--negativo=sem-traffic|sem-ruas|extra|fallback-npc`, `--attach --exigir-gate-d` no PC focado; exit 2 sem pacote de runtime)
- `npm run bench:canonico` → `node scripts/bench-canonico.mjs` (bench do canônico v0 contra o orçamento de runtime v1, `docs/PERFORMANCE_BUDGET.md`: boot com bytes por tipo, cenas spawn-dia/waterfront/spawn-chuva/overview-topdown, veredito fail-closed, JSON `boas/perf-bench-v1`; `--registro` VM, `--aceite --attach` PC focado, `--variantes`, `--negativo=sem-ruas`; exit 2 sem pacote de runtime)
- `npm run check:chunk` → `node scripts/check-chunk-budget.mjs` (gzip do grafo inicial/Rapier de `dist/` × orçamento v1; aviso até calibrar, `--exigir` reprova)
- `npm run test` → `node scripts/run-tests.mjs` (agregador dos `test-*.mjs`)
- `npm run test:rapidos` / `npm run test:pesados` → agregador sem os pesados nomeados / só os pesados (15, em `run-tests-core.mjs`); `--shard=i/n` particiona, `--json=<arquivo>` grava relatório de tempos `boas/run-tests-v1`
- `npm run test:manifesto` → `node scripts/validar-manifesto.mjs` (manifesto de smokes × pasta)
- `npm run test:gates-de` → `node scripts/test-gates-de.mjs`
- `npm run check:all` → `node scripts/run-tests.mjs --check-all`: sinal
  barato primeiro — `npm run check` (validate + build), testes JS rápidos,
  testes JS pesados e testes Python da raiz
  (`python3`/`python -P -m unittest discover -s tests -p "test_*.py"`).
  Sem `--fail-fast` roda todas as etapas e o sumário é fiel; com
  `--fail-fast` para na primeira reprovação nomeando as não rodadas.
  **Não cobre** smoke vivo/canônico nem smokes/provas vivos (Vite +
  Chrome + pacote de runtime): o sumário declara isso e aponta
  `npm run smoke:canonico` — verde aqui não é canônico provado.

## Como rodar

- Suíte JS inteira: `npm run test`. O agregador descobre os `test-*.mjs`,
  roda cada um como processo filho com cwd na raiz do lab (igual à execução
  manual `node scripts/test-<nome>.mjs`, exit 0 = verde), sequencial por
  padrão, e termina com sumário fiel: verdes, falhas, timeouts, erros de
  execução, vermelhos conhecidos declarados, tempo total e os mais lentos.
- Subconjunto: `node scripts/run-tests.mjs <trecho>` (casa por substring no
  nome); `--list` lista os testes descobertos sem rodar.
- Timeout por teste: 120 s por padrão e 600 s nos pesados de simulação
  nomeados (`test-deadlock-600s`, `test-overlap-dt-variavel`,
  `test-verde-veicular-sob-demanda`, `test-viagem-od-ia` e
  `test-authored-runtime-escala`), que pedem teto bem acima de 45 s sob
  carga. Ajustável com `--timeout=<s>` / `--timeout-pesado=<s>` (ou
  `BOAS_TEST_TIMEOUT_S` / `BOAS_TEST_TIMEOUT_PESADO_S`). Estourar o teto do
  agregador é **TIMEOUT**, categoria separada de falha de assert — timeout
  de lote não é vermelho de assert —, mas é reportado e reprova o lote
  (exit 1), nunca é escondido.
- `--paralelo=<n>` existe, mas paralelizar distorce testes com teto de
  tempo (como o vermelho conhecido abaixo); o padrão sequencial é o fiel.
- Smoke vivo: `node scripts/smoke-<nome>.mjs` (portas próprias; ver
  cabeçalho). Prova/auditoria: ver cabeçalho de cada arquivo (algumas pedem
  argumento). Smokes/provas/passes vivos dependem de Vite + Chrome de pé e
  de parâmetros de URL opt-in; não fazem parte de `npm run test` nem de
  `check:all`.

## Vermelho conhecido

- `test-authored-runtime-escala.mjs`: checks 1–4 verdes, mas o tempo do
  recorte estoura o teto interno de 20 s (33,6 s sob CPU 100% na r11, antes
  do patch clip/SAT da r12; assert não afrouxado de propósito). Runtime usa
  recorte pré-baked; lane ruas/Claude decide a alavanca seguinte. No
  agregador ele é **vermelho conhecido declarado** (equivalente a xfail)
  **só com a assinatura da falha esperada**: marcador
  `BOAS-VERMELHO-CONHECIDO: recorte-escala ms=<n> teto-ms=20000` (emitido
  pelo teste só ao estourar o teto, `n >= 20000` conferido) + a mensagem
  do assert. Com a assinatura: destaque no sumário, exit 0 sozinho.
  Qualquer outra falha do mesmo arquivo (SyntaxError, import, outro
  assert) é **falha normal** e reprova o lote, com ATENÇÃO nomeando a
  divergência — declaração por nome sozinho mascarava regressão (C1).
  Sem `mvp-network.json`, o skip da rede inteira é categoria
  **pulado-dado** (exit 0, destaque; não é verde provado nem aposenta a
  declaração). Skip declarado em qualquer teste usa o marcador único
  `BOAS-PULADO: <motivo>` (ex.: integração de câmera sem `three`) e cai
  na mesma categoria — skip sem marcador é verde disfarçado e não deve
  existir. Exit 0 **sem saída nenhuma** é categoria **vazio** e reprova:
  arquivo vazio/truncado ou saída precoce antes dos asserts não prova
  nada (todo teste real imprime o sumário). Dado **versionado** não tem
  guarda de existência nos testes: ausência reprova (fail-closed).
  Declaração de pesado/vermelho/
  bloqueado nomeando arquivo inexistente é órfã e reprova o agregador
  e o validador do manifesto. Contrato coberto por
  `test-run-tests.mjs`; declarações e `revisar_em` vivem em
  `run-tests-core.mjs` (fonte única).
- `test-coast-core.mjs`: **bloqueado-dado declarado** — lê
  `public/data/official_surfaces.json` (gerado, gitignored, ausente em
  clone limpo/CI) e reprova por ENOENT, não por assert. Só esse ENOENT
  nomeado vira bloqueado-dado (destaque, exit 0 sozinho); qualquer outra
  falha reprova. Remover a declaração quando o dado for gerável em clone
  limpo (D1).
- `prova-spawns-npc-reais.mjs` resolvido na lane 4 r6 (spawn perto);
  conferido exit 0 na r10.

## Validação do grafo legado (`validate.mjs`)

As checagens de integridade do `road_graph.json` legado continuam, mas a
exigência antiga de população (`traffic.vehicles >= 12`, do contrato em
`production.json`) foi aposentada em 17/12/2026: a simulação viva
(`UrbanSimulation`) roda com 8 carros e não consome o grafo legado
(`traffic.js`/`roadGraph.js`). A divergência 12 × 8 é registrada no campo
`legado` da saída do `validate.mjs`, não escondida. Os demais contratos
(água, foundation e ônibus Torino candidato, `runtime_ready=false`)
seguem assertivos — promover candidata sem atualizar o validador reprova,
que é o comportamento desejado. Nenhuma candidata foi promovida por esta
tarefa: ruas rev. 10, costa e performance seguem `approved=false`.

## CI de JS e manifesto de smokes (onda 3, nº 17)

- Workflow `.github/workflows/validate-runtime.yml`: push/PR tocando
  `prototypes/threejs-water-lab/**` (ou o próprio workflow) + noturno +
  manual. Job `rapido` (timeout 15 min, meta ≤ 10): Node 22 LTS, `npm ci`,
  `npm run check`, testes rápidos com `--json`, validador do manifesto.
  Job `pesados` (timeout 30 min/shard, meta ≤ 20): só os 15 pesados em 3
  shards paralelos entre runners (`fail-fast: false`); `--paralelo` no
  mesmo runner e retry automático são proibidos no caminho oficial
  (distorcem teto de tempo / escondem vermelho). Sem LFS. Artefato JSON
  de tempos nos dois jobs; resumo no `$GITHUB_STEP_SUMMARY` e `::warning`
  para vermelho conhecido/bloqueado-dado/pulado-dado (ler o warning como
  fato declarado com dono e `revisar_em`, não como ruído). Smoke vivo não
  roda na CI: maioria só acha Chrome no Windows + pacote de runtime
  ausente em clone limpo (D1); cada vigente registra `ci: false` + motivo.
  Prova viva da CI exige push — fora das ondas (zero escrita externa);
  entra na janela de sincronização.
- **Orçamento de tempo**: metas acima por job. Regra de ação: shard
  estourou a meta em 3 runs seguidos → +1 shard ou otimizar o teste
  nomeado; nunca subir timeout em silêncio.
- `manifesto-smokes.json` (`boas/manifesto-smokes-v1`) é a fonte única dos
  estados dos 46 scripts vivos em 17/12/2026 (21 vigentes, 23 históricos,
  1 substituído, 1 bloqueado-dado): vigente exige comando/URL/portas/
  plataforma/`ultima_execucao` (desconhecida declarada, nunca inventada);
  histórico é evidência de rodada (não apagar/rodar/consertar);
  substituído nomeia sucessor vigente; bloqueado-dado nomeia motivo/dono.
  **Smoke/prova/passe/bench novo exige entrada no manifesto** —
  `validar-manifesto.mjs` + `test-manifesto-smokes.mjs` (no agregador)
  reprovam divergência manifesto × pasta, porta de vigente colidindo e
  declaração com `revisar_em` vencido. Este README cita o manifesto; não
  duplica a tabela de estados.

## Medição do agregador (VM, 17/12/2026)

Tempo total da suíte completa **não medido nesta tarefa**: o regime da
onda 3 proíbe suíte inteira/check:all por agente (provas pesadas
serializadas, lote provado congelado), e o placeholder anterior não era
medição. O que está medido e registrado: 15 pesados nomeados em
`run-tests-core.mjs` (todos > 20 s na medição da onda 1;
`test-skip-fase-veicular` estourou 120 s, `test-espera-maxima-recall`
chegou a 117,6 s) e os tempos por teste que a CI passa a arquivar como
artefato JSON a cada run — é dessa série, não de chute, que o orçamento
acima se ajusta. Medir a suíte completa uma vez na janela serializada e
registrar aqui data/máquina/total continua pendente declarado.

## Catálogo por categoria

### Testes unitários JS (rodados pelo agregador `npm run test`) (131)
- `test-acessibilidade-i18n.mjs` — foco de diálogo modal (pausa/ajuda), live region do diagnóstico, decimal pt-BR, `lang` dos labs
- `test-agua-c4-c5.mjs` — fetch da água declarado (signal/timeout) + guarda/dispose das teclas (C4/C5 criticos-onda6)
- `test-agua-nado-barco-core.mjs`
- `test-assets-release.mjs`
- `test-authored-runtime-escala.mjs`
- `test-avatar-anim.mjs`
- `test-boot-screen-assinatura.mjs`
- `test-boot-screen.mjs`
- `test-borda-cais.mjs`
- `test-bussola-marcos.mjs`
- `test-camera-antecipacao.mjs`
- `test-camera-bob.mjs`
- `test-camera-chase-auto.mjs`
- `test-camera-chase-colisao.mjs`
- `test-camera-fov-pitch.mjs`
- `test-camera-impacto.mjs`
- `test-camera-lean.mjs`
- `test-camera-modos.mjs`
- `test-camera-ombro-mira.mjs`
- `test-camera-parametros.mjs`
- `test-camera-re-lado.mjs`
- `test-camera-re.mjs`
- `test-camera-visual.mjs`
- `test-camera-zoom-auto.mjs`
- `test-campo-costa.mjs`
- `test-carasset-snapshot.mjs`
- `test-carro-cede-pedestre.mjs`
- `test-carro-fallback.mjs`
- `test-causticas-molhado.mjs`
- `test-ceu-core.mjs`
- `test-ceu-spike.mjs`
- `test-ceu-three.mjs`
- `test-ceu-tier.mjs`
- `test-city-instancing.mjs`
- `test-clearance-semaforo.mjs`
- `test-clima-audio.mjs`
- `test-coast-core.mjs`
- `test-correntes-visuais.mjs`
- `test-costura-componente.mjs`
- `test-creditos.mjs`
- `test-criticos-onda6-c7c8c11c12.mjs`
- `test-crossing-geometry.mjs`
- `test-curb-collision.mjs`
- `test-deadlock-600s.mjs`
- `test-dimensoes-carro-ssot.mjs` — largura do carro vem do asset (`dimensions_m`), sem hardcode na simulação (V8)
- `test-distancia-coastline.mjs`
- `test-espera-maxima-recall.mjs`
- `test-espuma-margem.mjs`
- `test-fase-ped-sob-demanda.mjs`
- `test-fiacao-rede-autoral.mjs`
- `test-fog-dono.mjs`
- `test-gargalo-fase-ped.mjs`
- `test-gates-de.mjs`
- `test-headway-fila.mjs`
- `test-help-screen.mjs`
- `test-hud-rotulos.mjs`
- `test-hud-runtime.mjs`
- `test-janela-adaptativa.mjs`
- `test-janelas-fachada.mjs`
- `test-janelas-orcamento.mjs`
- `test-janelas-setores.mjs`
- `test-jogador-despenetracao.mjs`
- `test-licencas-build.mjs`
- `test-manifesto-smokes.mjs`
- `test-marcos-reais.mjs`
- `test-minimapa-corredor.mjs`
- `test-missao-checkpoint.mjs`
- `test-missao-corredor.mjs`
- `test-missao-rota.mjs`
- `test-npc-calcada-espera.mjs`
- `test-npc-control-rule.mjs`
- `test-npc-grafo-real.mjs`
- `test-npc-grafo.mjs`
- `test-npc-rotinas-autorais.mjs`
- `test-npc-rotinas-vida.mjs`
- `test-npc-ruas-autorais.mjs`
- `test-npc-spawn-lane-sinal.mjs`
- `test-npc-sw20-desempate.mjs`
- `test-objetivo-tutorial.mjs`
- `test-ombro-mira-avatar-fiacao.mjs`
- `test-ondas-agua.mjs`
- `test-orcamento-runtime.mjs`
- `test-overlap-dt-variavel.mjs`
- `test-pause-menu.mjs`
- `test-pixel-ratio.mjs`
- `test-platoon-aproximacao.mjs`
- `test-qualidade-adaptativa.mjs`
- `test-raios-lente.mjs`
- `test-recorte-altura.mjs`
- `test-reflexo.mjs`
- `test-render-info.mjs`
- `test-restore-streaming.mjs`
- `test-road-network-runtime.mjs`
- `test-road-network.mjs`
- `test-rotas-ia.mjs`
- `test-ruas-autorais-integracao.mjs`
- `test-run-tests.mjs`
- `test-save-missao.mjs`
- `test-sector-streaming-core.mjs`
- `test-signal-nodes-runtime.mjs`
- `test-skip-fase-veicular.mjs`
- `test-slope-map.mjs`
- `test-smoke-canonico.mjs`
- `test-som-agua.mjs`
- `test-sombra-sol.mjs`
- `test-spawn-npc-autoral.mjs`
- `test-spawn-rotina-perto.mjs`
- `test-steps-ramp.mjs`
- `test-streaming-gate.mjs`
- `test-streaming-orcamento.mjs`
- `test-streaming-ruas-costa.mjs`
- `test-submerso.mjs`
- `test-tela-inicio.mjs`
- `test-tint-molhavel.mjs`
- `test-trafego-rede-autoral.mjs`
- `test-travessias-rede-autoral.mjs`
- `test-urban-slice-release.mjs`
- `test-urbanplayer-partition-ground.mjs`
- `test-validar-gate-humano.mjs`
- `test-veiculo-atropelamento.mjs`
- `test-veiculo-colisao.mjs`
- `test-veiculo-entrada-spawn.mjs`
- `test-veiculo-grounding.mjs` — grounding pitch/roll do dirigível, núcleo puro (prep-14 fatia B)
- `test-veiculo-guardas.mjs`
- `test-veiculo-overlap.mjs`
- `test-verde-veicular-sob-demanda.mjs`
- `test-viagem-od-ia.mjs`
- `test-viagem-rede-autoral.mjs`
- `test-vida-visual-rede.mjs`
- `test-wake-agua.mjs`
- `test-world-config.mjs`

### Smokes vivos (browser/CDP, entrypoints manuais por rodada) (28)
- `smoke-authored-network-live.mjs`
- `smoke-authored-network.mjs`
- `smoke-authored-streets.mjs`
- `smoke-boot-console.mjs`
- `smoke-camera-modos-live.mjs`
- `smoke-camera-r13.mjs`
- `smoke-camera-r14.mjs`
- `smoke-camera-r15.mjs`
- `smoke-camera-r16.mjs`
- `smoke-camera-r17.mjs`
- `smoke-canal-pier.mjs`
- `smoke-canonico.mjs`
- `smoke-hud-rodada10.mjs`
- `smoke-hud-rodada11.mjs`
- `smoke-hud-rodada12.mjs`
- `smoke-hud-rodada13.mjs`
- `smoke-hud-rodada14.mjs`
- `smoke-hud-rodada15.mjs`
- `smoke-hud-rodada3.mjs`
- `smoke-hud-rodada4.mjs`
- `smoke-hud-rodada5.mjs`
- `smoke-hud-rodada6.mjs`
- `smoke-hud-rodada7.mjs`
- `smoke-hud-rodada8.mjs`
- `smoke-hud-rodada9.mjs`
- `smoke-hud-vida-visual.mjs`
- `smoke-lab-guard.mjs`
- `smoke-tela-inicio.mjs`

### Provas/auditorias (algumas vivas via CDP; ver cabeçalho de cada arquivo) (11)
- `prova-barco-nado-canal-r14.mjs`
- `prova-canal-reflexo-r13.mjs`
- `prova-costura-real.mjs`
- `prova-npc-grafo-real.mjs`
- `prova-orla-reflexo-r11.mjs`
- `prova-orla-reflexo-r12.mjs`
- `prova-reflexo-gate-r9.mjs`
- `prova-reflexo-layers-r10.mjs`
- `prova-spawns-npc-reais.mjs`
- `prova-t0-livre-saturado.mjs`
- `prova-urban-slice-release.mjs`

### Passes visuais vivos (CDP) (3)
- `passe-visual-agua-r7.mjs`
- `passe-visual-agua-r8.mjs`
- `passe-visual-agua.mjs`

### Smokes de runtime nomeados (gates A–C e D–E) (2)
- `runtime-smoke-gates-de.mjs`
- `runtime-smoke.mjs`

### Gates e núcleos puros (sufixo `-core`) (7)
- `gates-coast.mjs`
- `gates-de-core.mjs`
- `janela-adaptativa-core.mjs`
- `lfs-pointer-core.mjs`
- `orcamento-runtime-core.mjs`
- `run-tests-core.mjs`
- `smoke-canonico-core.mjs`

### Outros (agregador, validadores, geradores, captura e utilitários) (19)
- `audit-slice-surfaces.mjs`
- `bake-authored-glb-clip.mjs`
- `bench-canonico.mjs`
- `capture.mjs`
- `check-chunk-budget.mjs`
- `ci-resumo.mjs`
- `generate-road-network.mjs`
- `gerar-notices.mjs`
- `gerar-rota-missao.mjs`
- `gerar-ruas-nomes.mjs`
- `live-coast.mjs`
- `run-tests.mjs`
- `shots-coast.mjs`
- `stage-integra-bus.mjs`
- `validar-gate-humano.mjs`
- `validar-licencas-build.mjs`
- `validar-manifesto.mjs`
- `validate.mjs`
- `verificar-canonico.mjs`
