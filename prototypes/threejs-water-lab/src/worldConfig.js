// Configuracao do mundo (settings do runtime.json), inicializada pelo main
// logo apos a etapa 'manifest' do boot. Sem top-level await/fetch aqui:
// se o manifesto falhar, o grafo de imports ja avaliou e a tela de erro do
// bootScreen aparece, em vez de pagina muda. Consumidores (player, traffic,
// roadGraph, terrain) so leem WORLD/ROAD_WIDTHS depois da inicializacao;
// leitura antes disso falha com erro nomeado via exigirWorldConfig().
export let WORLD=null;
export let ROAD_WIDTHS=null;
export function exigirWorldConfig() {
  if (!WORLD) throw new Error('worldConfig nao inicializado: inicializarWorldConfig(manifest.settings) precisa rodar apos a etapa manifest do boot');
  return WORLD;
}
export function inicializarWorldConfig(settings) {
  if (WORLD) return WORLD;
  if (!settings?.world || !settings?.road_widths_gameplay_m) {
    throw new Error('worldConfig: settings do manifesto sem world/road_widths_gameplay_m');
  }
  WORLD=Object.freeze(settings.world);
  ROAD_WIDTHS=Object.freeze(settings.road_widths_gameplay_m);
  return WORLD;
}
