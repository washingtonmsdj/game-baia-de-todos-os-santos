# scripts/ do lab Three.js

Catalogo gerado no pente fino r10 (2026-12-15): **122 scripts .mjs**
(80 testes, 18 smokes, 7 provas, 17 outros). Teste/smoke/prova
sao entrypoints manuais: nao ter referencia fora daqui nao e ser orfao.

## Entradas do package.json

- `npm run dev` -> `vite --host 0.0.0.0`
- `npm run build` -> `vite build`
- `npm run validate` -> `node scripts/validate.mjs`
- `npm run smoke` -> `node scripts/runtime-smoke.mjs`
- `npm run check` -> `npm run validate && npm run build`
- `npm run preview` -> `vite preview --host 0.0.0.0`
- `npm run stage:bus` -> `node scripts/stage-integra-bus.mjs`
- `npm run smoke:de` -> `node scripts/runtime-smoke-gates-de.mjs`
- `npm run test:gates-de` -> `node scripts/test-gates-de.mjs`

## Como rodar

- Teste unitario: `node scripts/test-<nome>.mjs` (exit 0 = verde).
- Smoke vivo: `node scripts/smoke-<nome>.mjs` (portas proprias; ver cabecalho).
- Prova/auditoria: ver cabecalho de cada arquivo (algumas pedem argumento).
- Testes pesados de simulacao (deadlock-600s, overlap-dt-variavel,
  verde-veicular-sob-demanda, viagem-od-ia, authored-runtime-escala)
  pedem teto bem acima de 45 s sob carga das lanes; timeout de lote
  nao e vermelho de assert.
- Smokes antigos authored-network-live/authored-streets/camera-modos-live
  esperam servidor externo (BASE_URL/CDP_ENDPOINT 5173/9223 no cabecalho),
  nao sobem porta propria: nao rodar os tres em paralelo.

## Vermelho conhecido

- `test-authored-runtime-escala.mjs`: assert de tempo do recorte exato
  (37,1 s com CPU 44% em 2026-12-15 vs teto 20 s; equivalencia 99,19%
  provada na r8). Runtime usa recorte pre-baked; otimizar ou re-medir
  com PC livre e decisao da lane ruas/Claude. Assert nao afrouxado.
- Resolvido: `prova-spawns-npc-reais.mjs` verde desde a lane NPC r6
  (distancias iniciais 11/49,2/65,4/86,8 m; exit 0 conferido na r10).

## Catalogo por prefixo

### audit (1)

- `audit-slice-surfaces.mjs`

### bake (1)

- `bake-authored-glb-clip.mjs`

### capture (1)

- `capture.mjs`

### gates (2)

- `gates-coast.mjs`
- `gates-de-core.mjs`

### generate (1)

- `generate-road-network.mjs`

### gerar (1)

- `gerar-ruas-nomes.mjs`

### janela (1)

- `janela-adaptativa-core.mjs`

### live (1)

- `live-coast.mjs`

### passe (3)

- `passe-visual-agua-r7.mjs`
- `passe-visual-agua-r8.mjs`
- `passe-visual-agua.mjs`

### prova (7)

- `prova-costura-real.mjs`
- `prova-npc-grafo-real.mjs`
- `prova-orla-reflexo-r11.mjs`
- `prova-reflexo-gate-r9.mjs`
- `prova-reflexo-layers-r10.mjs`
- `prova-spawns-npc-reais.mjs`
- `prova-urban-slice-release.mjs`

### runtime (2)

- `runtime-smoke-gates-de.mjs`
- `runtime-smoke.mjs`

### shots (1)

- `shots-coast.mjs`

### smoke (18)

- `smoke-authored-network-live.mjs`
- `smoke-authored-network.mjs`
- `smoke-authored-streets.mjs`
- `smoke-boot-console.mjs`
- `smoke-camera-modos-live.mjs`
- `smoke-camera-r13.mjs`
- `smoke-canal-pier.mjs`
- `smoke-hud-rodada10.mjs`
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

### stage (1)

- `stage-integra-bus.mjs`

### test (80)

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
- `test-verde-veicular-sob-demanda.mjs`
- `test-viagem-od-ia.mjs`
- `test-vida-visual-rede.mjs`
- `test-water-polygon.mjs`
- `test-world-config.mjs`

### validate (1)

- `validate.mjs`
