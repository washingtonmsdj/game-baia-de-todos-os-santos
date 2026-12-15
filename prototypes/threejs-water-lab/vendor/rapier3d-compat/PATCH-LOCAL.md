# Patch local no vendor Rapier

`rapier.es.js` (@dimforge/rapier3d-compat 0.17.3) chamava o init do wasm na forma
depreciada `mA(bytes)`, gerando no console:
"using deprecated parameters for the initialization function; pass a single object instead".

Patch de 2026-12-15 (agente runtime/boot): a unica ocorrencia de
`yield mA(pg.toByteArray("...").buffer)` virou
`yield mA({module_or_path:pg.toByteArray("...").buffer})` (+17 bytes).
Provado em Node: init sem aviso, World/step funcionando.
Se o vendor for atualizado/reinstalado, reaplicar ou conferir se a versao nova ja corrigiu.
