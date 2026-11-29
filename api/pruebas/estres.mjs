// Prueba de estrés sin instalar nada: lanza muchas peticiones al mismo tiempo
// y mide cuánto tarda la API y qué códigos responde.
//
// Uso:  node pruebas/estres.mjs URL [peticiones] [simultaneas] [ruta]
//   node pruebas/estres.mjs https://tu-app.up.railway.app 2000 50
//   node pruebas/estres.mjs http://localhost:3000 500 100 /api/docentes/1/horario
//
// Qué esperar: la API NO se cae. Si se pasa del límite por IP responde 429
// (frenada a propósito) y si la base está saturada responde 503 rápido.
const BASE = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '');
const TOTAL = Number(process.argv[3] || 1000);
const SIMULTANEAS = Number(process.argv[4] || 50);
const RUTAS = process.argv[5]
  ? [process.argv[5]]
  : ['/api/docentes', '/api/docentes/1/horario', '/api/resumen', '/api/salud',
    `/api/docentes/2/agenda?fecha=${new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10)}`];

const tiempos = [];
const codigos = {};
let enviadas = 0;

async function trabajador() {
  while (enviadas < TOTAL) {
    const ruta = RUTAS[enviadas % RUTAS.length];
    enviadas += 1;
    const inicio = performance.now();
    let codigo;
    try {
      const res = await fetch(BASE + ruta);
      await res.arrayBuffer();
      codigo = res.status;
    } catch {
      codigo = 'sin respuesta';
    }
    tiempos.push(performance.now() - inicio);
    codigos[codigo] = (codigos[codigo] || 0) + 1;
  }
}

console.log(`Enviando ${TOTAL} peticiones a ${BASE}, ${SIMULTANEAS} al mismo tiempo...`);
const inicio = performance.now();
await Promise.all(Array.from({ length: SIMULTANEAS }, trabajador));
const segundos = (performance.now() - inicio) / 1000;

tiempos.sort((a, b) => a - b);
const p = (q) => tiempos[Math.min(tiempos.length - 1, Math.floor(q * tiempos.length))].toFixed(1);

console.log(`\nTerminó en ${segundos.toFixed(2)} s  (${(TOTAL / segundos).toFixed(0)} peticiones por segundo)`);
console.log(`Tiempo de respuesta: mediana ${p(0.5)} ms, 95 % debajo de ${p(0.95)} ms, la más lenta ${p(1)} ms`);
console.log('Códigos HTTP:');
for (const [c, n] of Object.entries(codigos)) {
  const significado = { 200: 'bien', 429: 'frenada por el límite de peticiones', 503: 'servidor ocupado, rechazo controlado' }[c] || '';
  console.log(`  ${c}: ${n} ${significado}`);
}
