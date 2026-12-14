# Bay of All Saints · Three.js urban slice

Protótipo jogável atual: **teste urbano da Rua Chile** (`urban-slice-v1`), com cidade oficial em streaming, jogador a pé com física/cápsula, 8 carros, 6 pedestres, sinais/travessia, overview e diagnóstico. É a prova de runtime em Three.js antes de uma eventual troca de engine; simulação e contratos devem permanecer independentes do renderizador.

## Rodar

Pré-requisito: pacote de runtime gerado (`/world/runtime.json` + release), produzido pelo pipeline a partir da fonte ativa declarada em `world/areas/mvp-centro-lacerda/production.json`. Sem ele, a tela mostra o erro de pacote ausente.

```bash
npm install
npm run dev
```

Controles: WASD caminhar · mouse/setas olhar · Shift correr · Espaço pular · R reiniciar · H ajuda · botão “Ver circuito” alterna overview.

## Água experimental

A malha/shader de água e a query CPU de altura voltaram a ser ligáveis, mas **opt-in** para não duplicar a superfície oficial nem pesar o slice urbano antes da validação visual no waterfront:

```text
http://127.0.0.1:5173/?water=1
```

Isso prova render + `sampleWaterHeight`. **Não** significa nado, mergulho, barco ou empuxo ligados: o jogador urbano continua limitado às superfícies autorais do slice. O contrato em `public/data/water_runtime_contract.json` segue como requisito futuro.

## Validação

```bash
npm run validate   # estrutural (grafo, fundação, contrato de água, ônibus)
npm run build
npm run check      # validate + build
```

Smoke vivo, com Chrome em CDP e Vite ativo:

```bash
TARGET_URL=http://127.0.0.1:5173/ npm run smoke
TARGET_URL='http://127.0.0.1:5173/?water=1' npm run smoke
```

O smoke valida os **gates A–C** do jogável: A abre/assenta no chão sem cair e reset volta ao spawn (<1 cm); B anda com W por 2 s simulados (>0,5 m, sem cair); C circulação por 10 s determinísticos com 8 carros/6 pedestres, zero overlap/violação de vermelho. Também confere versão, posições finitas, streaming/fonte, draw calls, zero erro de console e estado da água conforme a URL. Se `urban_slice.json` estiver em `terrain_review`, o relatório expõe `terrainReview:true` — a simulação é provada direto, mas a view/tráfego ao vivo seguem pausados até sair desse estado.

## Fora deste slice

Ônibus Torino/Integra, barco, nado/mergulho e tráfego em rede ampla existem como staging/módulos históricos, mas **não estão ligados** ao `src/main.js` atual. Não tratar README/smoke antigos como prova desses sistemas.

Gates D-E (performance/streaming + agua), com Vite/CDP e `?water=1`:

```powershell
$env:TARGET_URL='http://127.0.0.1:5173/?water=1'; npm run smoke:de
npm run test:gates-de   # nucleo puro, sem browser
```

D exige FPS mediano >=24, draw calls <=600, triangulos <=2,5M, frameMsP95 <=50ms quando exposto, streaming presente e zero erro de setor/contexto. E exige agua ligada, nivel 0,35m, `heightAtPlayer` e grade de `sampleWaterHeight` dentro da faixa da onda (+/-0,815m) e `uTime` avancando. Tetos D calibraveis por `GATE_D_MIN_FPS/GATE_D_MAX_CALLS/GATE_D_MAX_TRIANGLES`; espera por `SMOKE_READY_TIMEOUT_MS`.
