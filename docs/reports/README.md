# Relatórios por sistema (índice)

> **Estado (17/12/2026):** evidência gerada por sistema, não fonte de estado.
> Estado vivo em [`../PROJECT_STATUS.md`](../PROJECT_STATUS.md). Pasta nova sem
> linha aqui faz `python3 tools/docs/check_docs.py` falhar.

| Pasta | Sistema / evidência | Doc do sistema |
|---|---|---|
| [`aleph/`](aleph/) | captura Aleph da área MVP | [`../../world/areas/mvp-centro-lacerda/README.md`](../../world/areas/mvp-centro-lacerda/README.md) |
| [`blender/`](blender/) | revisões Blender (B23–B56, auditorias e relatórios de cena) | [`../BLENDER_REVISION_POLICY.md`](../BLENDER_REVISION_POLICY.md) |
| [`calcada/`](calcada/) | rede de calçadas e auditoria de suporte pedonal | [`../NPCS_PEDESTRES.md`](../NPCS_PEDESTRES.md) |
| [`camera/`](camera/) | modos de câmera (teste real) | [`../CAMERA_MODES.md`](../CAMERA_MODES.md) |
| [`canonical/`](canonical/) | build canônico v0 (registro legível por máquina) | [`../BUILD_CANONICO.md`](../BUILD_CANONICO.md) |
| [`coast/`](coast/) | costa autoral candidata | [`../COSTA_AUTORAL.md`](../COSTA_AUTORAL.md) |
| [`human-gate/`](human-gate/) | gate humano das candidatas | [`../PROJECT_STATUS.md`](../PROJECT_STATUS.md) |
| [`perf/`](perf/) | performance (relatório candidato, `approved: false`) | [`../PROJECT_STATUS.md`](../PROJECT_STATUS.md) |
| [`runtime/`](runtime/) | pacote de runtime | [`../RUNTIME_PACKAGE.md`](../RUNTIME_PACKAGE.md) |
| [`seguranca/`](seguranca/) | varredura de segredos (gitleaks histórico pendente de CI) | [`../PROJECT_STATUS.md`](../PROJECT_STATUS.md) |
| [`streets/`](streets/) | ruas autorais candidatas | [`../AUTHORED_STREETS.md`](../AUTHORED_STREETS.md) |
| [`terrain/`](terrain/) | terreno/DEM | [`../DEM_BLENDER_VERTICAL_FIT.md`](../DEM_BLENDER_VERTICAL_FIT.md) |

## Relatórios do Blender (fluxo histórico preservado)

Esta pasta também recebe relatórios exportados das cenas reais do Blender depois que uma revisão é aplicada e validada, para o estado técnico da cena voltar ao Git em formato legível, sem versionar obrigatoriamente o `.blend` binário.

```bash
blender cena_r29.blend --background \
  --python tools/blender/export_revision_reports.py \
  -- --output-dir docs/reports/blender/r29
```

O exportador gera `scene_summary.json` e arquivos `.txt` para datablocks internos de auditoria, relatório e README das revisões. Depois de aplicar uma revisão: reabrir o `.blend`, validar visualmente, executar o exportador, revisar os gerados, salvar/commitá-los aqui e atualizar o documento da revisão com as métricas reais.

Não colocar aqui: caches grandes; renders temporários em massa; `.blend` completos sem decisão explícita de versionamento; arquivos com caminhos locais sensíveis sem necessidade.
