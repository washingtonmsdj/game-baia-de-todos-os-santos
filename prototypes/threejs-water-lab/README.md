# Bay of All Saints · Three.js urban slice

Protótipo jogável atual do **Bay of All Saints**: vertical slice urbano em Three.js, Rapier e Vite, concentrado no corredor Cidade Alta / Elevador Lacerda / Praça Cairu / Mercado Modelo / Cidade Baixa / waterfront, com teste urbano da Rua Chile (`urban-slice-v1`), cidade oficial em setores, jogador a pé com física/cápsula, carros, pedestres, sinais/travessia, overview e diagnóstico.

**Estado em 17/12/2026 (consolidado até 16/12):** ruas autorais rev. 10, costa autoral e relatório de performance continuam candidatos, com `approved=false`. Vários sistemas já estão ligados ao `src/main.js`, mas parte deles só entra por parâmetro opt-in de URL. A configuração única de avaliação é o **build canônico v0**, registrado como **candidato declarado, pendente de aprovação formal** em [`../../docs/BUILD_CANONICO.md`](../../docs/BUILD_CANONICO.md); ele não promove nenhuma candidata. O estado completo está na primeira seção de [`../../docs/PROJECT_STATUS.md`](../../docs/PROJECT_STATUS.md).

É a prova de runtime em Three.js antes de uma decisão formal de engine. Simulação e contratos devem permanecer o mais independentes possível do renderizador.

## Rodar

Pré-requisito: pacote de runtime gerado (`/world/runtime.json` + release), produzido pelo pipeline a partir da fonte ativa declarada em `world/areas/mvp-centro-lacerda/production.json`. Sem ele, a tela mostra o erro de pacote ausente.

```bash
npm install
npm run dev
```

Depois abra a URL que o Vite imprimir, normalmente `http://127.0.0.1:5173/`.

Se você alterou arquivos por uma ponte externa e o Vite continuar servindo uma versão antiga de `main.js`, reinicie o servidor antes de concluir que uma flag nova não funciona. Esse caso foi registrado para `?costa=1` em `docs/COSTA_AUTORAL.md` e no relatório de performance de 16/12.

## Controles

A fonte viva dos controles é a tela de ajuda do jogo (`H`), espelhada em `src/helpScreen.js`.

- **A pé:** `W A S D` mover · mouse ou setas olhar · `Shift` esquerdo correr · `Espaço` pular · `R` voltar ao início · `H` ajuda · `Esc` ou `P` pausa e configurações.
- **Câmera:** `C` alterna top-down (padrão ao abrir) → terceira pessoa → primeira pessoa. Roda do mouse ajusta zoom/altura/distância. Arrastar ou `Q`/`E` gira a vista no top-down (`E` só fora do carro).
- **Carro experimental (`?vehicle=1`):** `E` entrar/sair parado · `W`/`↑` acelerar · `S`/`↓` frear/ré · `A`/`D` ou `←`/`→` virar · `Espaço` freio de mão · `R` voltar ao spawn do carro.
- **Água, nado e barco (`?water=1`):** `W A S D` + mouse nadar · `Q` mergulhar/descer · `E` ou `Espaço` subir · `F` embarcar/desembarcar perto do barco · no barco, `W`/`S` aceleram e dão ré e `A`/`D` comandam o leme.

A decisão de produto registrada é que o jogo final seja em terceira pessoa estilo GTA, embora a abertura continue top-down. Ver [`../../docs/CAMERA_MODES.md`](../../docs/CAMERA_MODES.md).

## Sistemas ligados e parâmetros opt-in

O `src/main.js` atual já importa e compõe, entre outros: cidade oficial, ruas autorais, recorte de prédios, costa, simulação urbana, física Rapier, jogador, água/nado/barco, veículo dirigível, rede viária, sinais, HUD, minimapa, bússola de marcos, objetivo/tutorial, marcos reais, rede de calçada, travessias, meio-fio, tela inicial, save de missão, ajuda, pausa/configurações, qualidade adaptativa, modos de câmera, detector de batida em pedestre, vida visual e clima/áudio.

Nem tudo liga por padrão. Parâmetros relevantes:

| Parâmetro | Efeito | Estado |
|---|---|---|
| `?ruas=1` | ruas autorais da rede do MVP, com recorte de prédios (sem parâmetro para desligar o recorte) | rev. 10 candidata, `approved=false` |
| `?costa=1` | costa autoral: cais, fundo, píeres, passarela e saídas da água | candidata, `approved: false` |
| `?water=1` | água, nado, mergulho e barco | ligado ao runtime; usar com `?costa=1` para a costa candidata completa |
| `?audio=1` | som ambiente/clima; com água, `?water=1&audio=1` | opt-in |
| `?vehicle=1` | carro dirigível experimental | opt-in |
| `?traffic=1` | força tráfego experimental quando o slice está em `terrain_review` | gate de validação |
| `?viagem=1` | carros da IA em viagens origem→destino pelo grafo viário | opt-in |
| `?npc=real` | NPCs no grafo pedonal real drapeado | opt-in |
| `?npc=calcada` | NPCs na rede de calçada, com travessias | opt-in |
| `?curbs=1` | colisão de meio-fio autoral quando não há ruas autorais carregadas | opt-in |
| `?camera=td\|tp\|fp` | modo inicial de câmera: top-down, terceira ou primeira pessoa | padrão ao abrir: top-down |
| `?vida=0` | desliga a vida visual | ligada por padrão |
| `?clima=dia\|crepusculo\|nevoa\|chuva` | clima da vida visual | opcional |

Exemplo de sessão com as candidatas principais de mundo e água:

```text
http://127.0.0.1:5173/?ruas=1&costa=1&water=1
```

Essa foi a URL do relatório de performance de 16/12; ela não é a configuração de avaliação atual. Para avaliar o vertical slice, use a URL do **build canônico v0 candidato** (aprovação formal pendente; limitações, estado de navegador e registro em [`../../docs/BUILD_CANONICO.md`](../../docs/BUILD_CANONICO.md)):

```text
http://127.0.0.1:5173/?ruas=1&costa=1&water=1&traffic=1&vehicle=1&npc=calcada&audio=1&camera=tp&clima=dia&vida=1&instancing=1
```

## Ruas autorais

Com `?ruas=1`, o runtime carrega a rede autoral do MVP e o recorte preparado de prédios, com fallback declarado quando o pacote não é válido. A rev. 10, de 16/12, registrou caminhadas 16/16 (17.850 m, 0 quedas, 0 presos) e carros 16/16 (8.035 m), com 36 marcos ainda avançando sobre o espaço da rua e 62 arestas de navegação bloqueadas.

Detalhes, gates, custos de jogabilidade e pendências: [`../../docs/AUTHORED_STREETS.md`](../../docs/AUTHORED_STREETS.md).

## Costa, água, nado e barco

A água não é mais apenas uma malha experimental desligada do jogador. Com `?water=1`, o runtime de água é criado no `main.js` e expõe nado, mergulho, barco, altura da água no jogador, cáusticas, espuma, reflexo e áudio conforme os módulos ligados.

Com `?costa=1&water=1`, a costa candidata fornece cais, fundo, píeres B56, passarela do Cairu e saídas da água. Os testes reais registrados foram 4/4 voltas nadando para a terra, passarela terra ↔ píer sem queda, mergulho e emersão sem queda e barco do Cairu ao mar aberto e de volta sem colisão ou encalhe.

Limites honestos: a batimetria é candidata e não medida; não há praia gerada no MVP porque o dado indica cais; os píeres lineares continuam só como referência; e a costa continua `approved: false`. Detalhes: [`../../docs/COSTA_AUTORAL.md`](../../docs/COSTA_AUTORAL.md).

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

O smoke valida os **gates A–C** do jogável: A abre/assenta no chão sem cair e reset volta ao spawn (<1 cm); B anda com W por 2 s simulados (>0,5 m, sem cair); C circulação por 10 s determinísticos com 8 carros/6 pedestres, zero overlap/violação de vermelho. Também confere versão, posições finitas, streaming/fonte, draw calls, zero erro de console e estado da água conforme a URL. Se `urban_slice.json` estiver em `terrain_review`, o relatório expõe `terrainReview:true` — a simulação é provada direto, mas a view/tráfego ao vivo seguem pausados até sair desse estado, salvo opt-in explícito.

Gates D–E (performance/streaming + água), com Vite/CDP e `?water=1`:

```powershell
$env:TARGET_URL='http://127.0.0.1:5173/?water=1'; npm run smoke:de
npm run test:gates-de   # núcleo puro, sem navegador
```

D exige FPS mediano >=24, draw calls <=600, triângulos <=2,5M, frameMsP95 <=50ms quando exposto, streaming presente e zero erro de setor/contexto. E exige água ligada, nível 0,35m, `heightAtPlayer` e grade de `sampleWaterHeight` dentro da faixa da onda (+/-0,815m) e `uTime` avançando. Tetos D calibráveis por `GATE_D_MIN_FPS/GATE_D_MAX_CALLS/GATE_D_MAX_TRIANGLES`; espera por `SMOKE_READY_TIMEOUT_MS`.

Além dos comandos do `package.json`, há muitos testes, smokes e provas manuais em `scripts/`. O catálogo e as ressalvas ficam em [`scripts/README.md`](scripts/README.md). Ainda falta um comando único que represente todos os gates do build canônico.

## Performance e peso de dados

O relatório [`../../docs/reports/perf/perf_gtx750.json`](../../docs/reports/perf/perf_gtx750.json), de 16/12, mediu `?ruas=1&costa=1&water=1` em uma GeForce GTX 750. A leitura principal foi limite de CPU por draw call, não de pixel. As mudanças registradas reduziram 62 draw calls na vista de benchmark e limitaram o reflexo planar a uma vez por frame exibido.

Pendências registradas: validar após reiniciar o Vite, medir FPS com a janela em foco, reduzir as 266 malhas/158 materiais da cidade oficial, decidir o reflexo planar no top-down e investigar o boot que abortou por prazo após 89 s antes de um segundo boot bem-sucedido.

O peso de dados também é um blocker de distribuição: o `mvp-network.json` de 16/12 tem 73.159.912 bytes e aparece duplicado em `artifacts/` e em `public/world/releases/authored-streets/`; há GLBs grandes e releases repetidas em `public/`. Setores de ruas e costa ainda são carregados no boot, segundo as fontes; o streaming real por distância continua pendente.

## Fora do padrão ou ainda não provado

- Ônibus Torino/Integra existe como staging/módulo e ativo, mas não deve ser tratado como sistema de tráfego ligado ao slice padrão sem evidência no build canônico.
- Avatar ainda é o boneco-cápsula de teste; personagem definitivo e animação vêm depois.
- Troca de ombro e câmera de mira ainda não existem.
- A câmera do veículo ainda não tem o mesmo tratamento de colisão e suavização da câmera a pé.
- Loop de missão completo, economia, combate e progressão ainda não estão provados como produto; objetivo/tutorial e save de missão são a base atual.
- Ruas rev. 10, costa e performance continuam candidatas. Gate automático verde não é aprovação humana.
