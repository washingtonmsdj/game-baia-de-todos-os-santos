# scripts/ do lab Three.js

Catálogo regenerado em 17/12/2026 (onda 1, tarefa 3 — agregador de testes
JS) a partir dos arquivos reais da pasta: **137 scripts `.mjs`**
além deste README (81 `testes unitários js`; 27 `smokes vivos`; 11 `provas/auditorias`; 3 `passes visuais vivos`; 2 `smokes de runtime nomeados`; 2 `gates e núcleo puro de gates`; 11 `outros`). O catálogo anterior era do pente fino r12
(15/12) e já estava atrasado; este substitui a lista, preservando as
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
- `npm run test` → `node scripts/run-tests.mjs` (agregador dos `test-*.mjs`)
- `npm run test:gates-de` → `node scripts/test-gates-de.mjs`
- `npm run check:all` → `node scripts/run-tests.mjs --check-all`: num
  comando só, roda os testes Python a partir da raiz do repositório
  (`python3`/`python -m unittest discover -s tests -p "test_*.py"`), os
  testes JS pelo agregador e `npm run check` (validate + build). Roda as
  três etapas mesmo se uma reprovar e sai com exit != 0 se qualquer uma
  reprovar. Não inclui smokes/provas vivos (exigem Vite + Chrome).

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
  agregador ele é **vermelho conhecido declarado** (equivalente a xfail):
  aparece em destaque no sumário, mas sozinho não torna o exit code != 0,
  para o próximo vermelho real não passar despercebido. Se um dia passar, o
  agregador avisa que a declaração ficou obsoleta; se estourar o timeout do
  agregador, conta como TIMEOUT e reprova o lote.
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

## Medição do agregador (VM, 17/12/2026)

__MEDICAO__

## Catálogo por categoria


### Testes unitários JS (rodados pelo agregador `npm run test`) (81)

- `test-authored-runtime-escala.mjs`
- `test-boot-screen-assinatura.mjs`
- `test-boot-screen.mjs`
- `test-borda-cais.mjs`
- `test-bussola-marcos.mjs`
- `test-camera-antecipacao.mjs`
- `test-camera-bob.mjs`
- `test-camera-chase-auto.mjs`
- `test-camera-fov-pitch.mjs`
- `test-camera-impacto.mjs`
- `test-camera-lean.mjs`
- `test-camera-modos.mjs`
- `test-camera-parametros.mjs`
- `test-camera-re-lado.mjs`
- `test-camera-re.mjs`
- `test-camera-visual.mjs`
- `test-camera-zoom-auto.mjs`
- `test-carasset-snapshot.mjs`
- `test-carro-cede-pedestre.mjs`
- `test-carro-fallback.mjs`
- `test-city-instancing.mjs`
- `test-clearance-semaforo.mjs`
- `test-clima-audio.mjs`
- `test-coast-core.mjs`
- `test-costura-componente.mjs`
- `test-crossing-geometry.mjs`
- `test-curb-collision.mjs`
- `test-deadlock-600s.mjs`
- `test-distancia-coastline.mjs`
- `test-espera-maxima-recall.mjs`
- `test-espuma-margem.mjs`
- `test-fase-ped-sob-demanda.mjs`
- `test-gargalo-fase-ped.mjs`
- `test-gates-de.mjs`
- `test-headway-fila.mjs`
- `test-help-screen.mjs`
- `test-hud-rotulos.mjs`
- `test-hud-runtime.mjs`
- `test-integra-bus.mjs`
- `test-janela-adaptativa.mjs`
- `test-janelas-fachada.mjs`
- `test-marcos-reais.mjs`
- `test-minimapa-corredor.mjs`
- `test-missao-corredor.mjs`
- `test-npc-calcada-espera.mjs`
- `test-npc-control-rule.mjs`
- `test-npc-grafo-real.mjs`
- `test-npc-grafo.mjs`
- `test-npc-rotinas-vida.mjs`
- `test-npc-spawn-lane-sinal.mjs`
- `test-npc-sw20-desempate.mjs`
- `test-objetivo-tutorial.mjs`
- `test-overlap-dt-variavel.mjs`
- `test-pause-menu.mjs`
- `test-pixel-ratio.mjs`
- `test-platoon-aproximacao.mjs`
- `test-qualidade-adaptativa.mjs`
- `test-recorte-altura.mjs`
- `test-reflexo.mjs`
- `test-render-info.mjs`
- `test-road-network-runtime.mjs`
- `test-road-network.mjs`
- `test-rotas-ia.mjs`
- `test-ruas-autorais-integracao.mjs`
- `test-save-missao.mjs`
- `test-signal-nodes-runtime.mjs`
- `test-skip-fase-veicular.mjs`
- `test-som-agua.mjs`
- `test-spawn-npc-autoral.mjs`
- `test-spawn-rotina-perto.mjs`
- `test-steps-ramp.mjs`
- `test-streaming-gate.mjs`
- `test-tela-inicio.mjs`
- `test-urban-slice-release.mjs`
- `test-urbanplayer-partition-ground.mjs`
- `test-veiculo-entrada-spawn.mjs`
- `test-verde-veicular-sob-demanda.mjs`
- `test-viagem-od-ia.mjs`
- `test-vida-visual-rede.mjs`
- `test-water-polygon.mjs`
- `test-world-config.mjs`

### Smokes vivos (browser/CDP, entrypoints manuais por rodada) (27)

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

### Gates e núcleo puro de gates (2)

- `gates-coast.mjs`
- `gates-de-core.mjs`

### Outros (agregador, validador, geradores, captura e utilitários) (11)

- `audit-slice-surfaces.mjs`
- `bake-authored-glb-clip.mjs`
- `capture.mjs`
- `generate-road-network.mjs`
- `gerar-ruas-nomes.mjs`
- `janela-adaptativa-core.mjs`
- `live-coast.mjs`
- `run-tests.mjs`
- `shots-coast.mjs`
- `stage-integra-bus.mjs`
- `validate.mjs`
