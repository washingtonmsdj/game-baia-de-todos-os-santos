# Marcas, brasões e obras modelados — inventário (nº 16)

Inventário auditável para a decisão D4 do Ordax (prep-16 §3.5/§8). **Nenhum
asset foi fictionalizado, renomeado ou removido por esta tarefa** — ação é
proposta, destino é decisão. O gate
`prototypes/threejs-water-lab/scripts/validar-licencas-build.mjs` lê esta
tabela: item com ação fictionalizar/remover e estado pendente é aviso em
build público e **reprovação com `--comercial`**. Não é parecer jurídico.

| Item | Onde aparece | Direito de terceiro envolvido | Risco | Ação proposta | Estado |
|---|---|---|---|---|---|
| Viatura Rondesp sobre Hilux | `automation/blender/assemble_rondesp_v21.py`, `align_hilux_*.py` e derivados; texturas de brasão nos `.blend` | Marca Toyota (Hilux) + identidade institucional policial (Rondesp/PM-BA) | alto | fictionalizar | pendente (D4) |
| Ônibus Torino 31065 com identidade Integra | `public/assets/vehicles/torino-31065/` (módulo `integraBus.js` removido nas ondas; o GLB distribuído continua) | Marca/modelo Marcopolo Torino + identidade visual Integra (consórcio) | alto | fictionalizar | pendente (D4) |
| Monumento de Mario Cravo | `blender/assets/monumento_mario_cravo/monumento_mario_cravo_v01.blend` | Direito autoral do escultor sobre obra em espaço público | médio | fictionalizar ou licenciar | pendente (D4) |
| Publicidade na traseira do ônibus | `automation/blender/add_rear_ad_v06.py`, PNGs `torino_v06_rear_ad*.png` | Marca/obra do anunciante reproduzida | médio | remover | pendente (D4) |
| Nomes reais de lugares (Mercado Modelo, Elevador Lacerda etc.) | cidade/marcos no runtime e nos dados | Uso nominativo/descritivo de topônimo e marco público | baixo | manter | pendente (revisão jurídica confirma) |
| Mídia de referência restrita/desconhecida dos manifests | manifests de referência (área e veículos) | Licença restrita/desconhecida de foto/referência | alto se virar textura em `public/` | remover do build se houver derivado | pendente (auditoria) |

Pendências declaradas deste inventário:

- Auditoria de texturas embutidas nos `.blend` (brasões, anúncio) depende
  de LFS/Blender (PC ou headless read-only) — não declarar completude sem
  isso.
- Confirmar que nenhuma mídia restrita/desconhecida virou textura/asset em
  `public/`; o que tiver virado entra na tabela como item alto.
- Opções D4c (prep-16 §8): ⭐ inventariar agora e fictionalizar só na reta
  de um release comercial, item a item com revisão jurídica ·
  fictionalizar já · manter tudo assumindo o risco por escrito.
