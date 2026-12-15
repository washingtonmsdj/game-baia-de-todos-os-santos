# scripts/ do lab Three.js

Catalogo gerado no pente fino r7 (2026-12-15): **95 scripts .mjs**,
sintaxe conferida 92/92 na auditoria (antes do smoke-lab-guard). Teste/smoke/prova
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

## Vermelho conhecido

- `prova-spawns-npc-reais.mjs`: assert de distancia inicial do NPC falha
  (distancias 270,9/205,9/160,5/205,9/11/49,2 m em 2026-12-15); lane NPC decide.

## Catalogo por prefixo

### audit (1)

- `audit-slice-surfaces.mjs`

### bake (1)

- `bake-authored-glb-clip.mjs`

### capture (1)

- `capture.mjs`

### gates (1)

- `gates-de-core.mjs`

### generate (1)

- `generate-road-network.mjs`

### janela (1)

- `janela-adaptativa-core.mjs`

### passe (2)

- `passe-visual-agua-r7.mjs`
- `passe-visual-agua.mjs`

### prova (4)

- `prova-costura-real.mjs`
- `prova-npc-grafo-real.mjs`
- `prova-spawns-npc-reais.mjs`
- `prova-urban-slice-release.mjs`

### runtime (2)

- `runtime-smoke-gates-de.mjs`
- `runtime-smoke.mjs`

### smoke (11)

- `smoke-authored-network-live.mjs`
- `smoke-authored-network.mjs`
- `smoke-authored-streets.mjs`
- `smoke-boot-console.mjs`
- `smoke-camera-modos-live.mjs`
- `smoke-canal-pier.mjs`
- `smoke-hud-rodada3.mjs`
- `smoke-hud-rodada4.mjs`
- `smoke-hud-vida-visual.mjs`
- `smoke-lab-guard.mjs`
- `smoke-tela-inicio.mjs`

### stage (1)

- `stage-integra-bus.mjs`

### test (68)

- `test-authored-runtime-escala.mjs`
- `test-boot-screen-assinatura.mjs`
- `test-boot-screen.mjs`
- `test-borda-cais.mjs`
- `test-bussola-marcos.mjs`
- `test-camera-antecipacao.mjs`
- `test-camera-chase-auto.mjs`
- `test-camera-modos.mjs`
- `test-camera-re-lado.mjs`
- `test-camera-re.mjs`
- `test-camera-visual.mjs`
- `test-camera-zoom-auto.mjs`
- `test-carasset-snapshot.mjs`
- `test-carro-cede-pedestre.mjs`
- `test-carro-fallback.mjs`
- `test-city-instancing.mjs`
- `test-clearance-semaforo.mjs`
- `test-costura-componente.mjs`
- `test-crossing-geometry.mjs`
- `test-curb-collision.mjs`
- `test-deadlock-600s.mjs`
- `test-distancia-coastline.mjs`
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
- `test-signal-nodes-runtime.mjs`
- `test-som-agua.mjs`
- `test-spawn-npc-autoral.mjs`
- `test-steps-ramp.mjs`
- `test-streaming-gate.mjs`
- `test-tela-inicio.mjs`
- `test-urban-slice-release.mjs`
- `test-urbanplayer-partition-ground.mjs`
- `test-viagem-od-ia.mjs`
- `test-vida-visual-rede.mjs`
- `test-water-polygon.mjs`
- `test-world-config.mjs`

### validate (1)

- `validate.mjs`
