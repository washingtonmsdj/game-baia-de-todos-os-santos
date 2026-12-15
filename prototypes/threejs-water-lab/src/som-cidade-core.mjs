// Som ambiente da cidade — núcleo engine-neutro, candidato approved:false.
// Sem asset: o mix é calculado aqui e sintetizado no WebAudio.
export const SOM_CIDADE_SCHEMA='boas/city-ambient-audio-v1';
const clamp=(v,a=0,b=1)=>Math.max(a,Math.min(b,Number.isFinite(v)?v:a));
export function zonaCidade(y){ if(!Number.isFinite(y)) return 'desconhecida'; if(y>=45) return 'cidade-alta'; if(y>=18) return 'encosta'; return 'cidade-baixa'; }
export function mixSomCidade(input={}){
 const y=input.y, zona=zonaCidade(y);
 const trafego=input.trafficEnabled?1:0.45; // rua viva mesmo sem simulação, declarado
 const multidaoBase=zona==='cidade-alta'?0.75:zona==='cidade-baixa'?0.65:0.35;
 const vento=clamp(0.25+Math.max(0,(y??0)-10)/120);
 const sino=zona==='cidade-alta'?0.5:0.22;
 return {schema:SOM_CIDADE_SCHEMA,approved:false,zona,
  gains:{trafego:+(0.16*trafego).toFixed(4),multidao:+(0.11*multidaoBase).toFixed(4),vento:+(0.07*vento).toFixed(4),passaros:+(zona==='encosta'?0.05:0.03).toFixed(4),sino:+ (0.04*sino).toFixed(4)},
  master:0.5,fonte:'procedural-candidato',trafficDeclarado:!input.trafficEnabled};
}
