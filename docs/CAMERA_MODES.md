# Modos de câmera

> **Estado (17/12/2026):** três modos ligados no runtime (`src/main.js` importa `criarCameraModos`); abertura top-down, terceira pessoa é o modo final decidido.
> **Fonte viva:** este documento + `PROJECT_STATUS.md` (consolidação). **Este documento:** referência do sistema.

Decisão de produto: o jogo final é em **terceira pessoa estilo GTA**. Por ora o
padrão ao abrir continua **top-down**; a terceira e a primeira pessoa já existem e
se alternam com a tecla **C**. Mundo aberto, Salvador como protagonista (ver
`PROJECT_VISION.md`): a câmera serve à leitura da cidade vertical, não o contrário.

## Modos

| Modo | Estado | O que faz |
|---|---|---|
| `top-down` | padrão ao abrir | câmera elevada que segue o jogador/veículo; roda do mouse = zoom, arrastar ou Q/E = girar (`cameraTopDown.js`, do Muse, sem alteração) |
| `terceira-pessoa` | modo final | câmera over-the-shoulder atrás do jogador; o mouse gira o rumo; W anda para onde a câmera olha; roda do mouse = zoom (1,8 a 7,5 m) |
| `primeira-pessoa` | disponível | câmera na altura da cabeça, como antes |

`C` percorre top-down → terceira → primeira → top-down. Em veículo a câmera de
perseguição (`cameraChase`) continua a mesma nos modos a pé.

Parâmetro de URL: `?camera=td|tp|fp` escolhe o modo inicial (`?camera=fp` e
`?topdown=0` continuam valendo como antes).

## Como a terceira pessoa funciona

- **Sem `lookAt`.** A orientação vem do `PointerLockControls` (mouse) e das setas do
  `UrbanPlayer`; o módulo só posiciona a câmera atrás do jogador. Assim o "para
  frente" do `UrbanPlayer` (direção da câmera projetada no plano) continua certo e o
  `UrbanPlayer` não foi alterado (limite de queda intocado).
- **Colisão da câmera com a cidade.** Raios do Rapier (`criarRaycastRapier`) a partir
  da cabeça: primeiro o ombro (encolhe se houver parede ao lado), depois o recuo
  (encurta até a primeira parede, prédio ou chão) e, por fim, uma checagem do
  segmento cabeça → câmera. Encostado de costas, a câmera colapsa na cabeça e o avatar
  some (abaixo de 0,9 m), como nos jogos do gênero.
- **Aproxima na hora, afasta devagar** (nunca atravessa; volta em ~0,5 s).
- **XZ cola no jogador; só o Y é suavizado**, para o autostep de 0,24 m e as escadas
  não sacudirem a imagem.
- **Entrada na terceira pessoa** mantém o rumo que o jogador via no top-down. Se há um
  prédio colado atrás (o spawn tem), escolhe o rumo livre mais próximo (±90°, passo
  15°); o ajuste vai em `snapshot().yawAjustadoGraus`.
- Pitch limitado a [-63°, +23°]; transição de 0,45 s entre modos.

## Arquivos

- `prototypes/threejs-water-lab/src/cameraModos.js` — módulo (isolado; compõe o `cameraTopDown.js`).
- `prototypes/threejs-water-lab/scripts/test-camera-modos.mjs` — teste unitário (30 verificações, `node`, sem navegador).
- `prototypes/threejs-water-lab/camera-modos-lab.html` + `src/cameraModosLab.js` + `scripts/smoke-camera-modos-live.mjs` — teste real (cidade GLB, Rapier, `UrbanPlayer` real).
- `docs/patches/aplicados/camera-modos-main.patch` — registro histórico da ligação no `main.js`, **já aplicada** (ver `src/main.js`, import de `criarCameraModos`); não reaplicar.

## Ligação no `main.js` (histórico — já aplicada)

A ligação descrita abaixo já está no `src/main.js` (import de `criarCameraModos`
e instanciação dos modos); o patch foi arquivado em `docs/patches/aplicados/`
como evidência e **não deve ser reaplicado**. O patch original: importa o módulo e o RAPIER do
vendor (a mesma instância do `urbanWorld.js`), cria `cameraModos`, troca `toggleCamera`
pelo ciclo de três modos, faz "Jogar" e "Visão geral" saírem do top-down para o último modo
a pé e substitui o ramo de câmera do laço de render por `cameraModos.update(...)`.
O modo inicial é aplicado **depois** de `let overview`, porque `aplicarModoCamera` escreve nele.

## Resultado medido (rev. 1)

Teste unitário: 30/30. Teste real (Chrome/SwiftShader + Rapier + `UrbanPlayer`):

- padrão ao abrir = top-down: True; ciclo terceira-pessoa → primeira-pessoa → top-down;
- terceira pessoa andando: 30.33 m, 0 quedas, 0/480 quadros com câmera bloqueada; girando o rumo: 22.77 m, 0 quedas, 0 bloqueios;
- câmera dentro de geometria na terceira pessoa: nenhum quadro (varredura de 24 rumos em 4 pontos: spawn, cruzamento e as duas pontas da faixa);
- onde há prédio colado, a câmera encurtou: spawn 10/24 rumos, faixa A 12/24, faixa B 12/24, cruzamento 0/24 (distância mínima até a cabeça 0.05 m no spawn);
- erros de console: 0.

Capturas em `docs/reports/camera/`.

## O que ainda falta

- **Medir em GPU real** (o teste roda em CPU).
- **Mouse e pointer lock** só foram exercitados por rotação direta da câmera, não por um mouse real.
- **Veículo na terceira pessoa** reaproveita o `cameraChase` (8,5 m atrás, sem colisão da câmera); falta dar a ele o mesmo tratamento de colisão e de suavização.
- **Carros de tráfego** entram nos raios do Rapier e podem encurtar a câmera por um instante.
- **Avatar** é articulado procedural (primitivas + `avatarAnimCore`, prep-19B); modelo/animação definitivos seguem aposta futura (D3).
- **Tela de ajuda** menciona terceira pessoa, V (ombro) e botão direito (mira).
- **Troca de ombro (V) e mira (segurar botão direito)** existem na terceira pessoa
  (`cameraMiraCore` + entrada no `cameraModos`, toggles nas opções/pausa).
  O elemento do retículo tem dono único no `main.js` (gateia menu/pausa/
  overview e lê `cameraModos.reticuloVisivel`); `ladoOmbro` persiste em
  `bay-camera-v1`, a sensibilidade aplica `fatorSensibilidadeMira` sem deriva
  e o update recebe `pausado`/`avatarOpcoes`. V/roda não atuam pausado.
  Aceite visual e pointer lock real seguem para o PC.
