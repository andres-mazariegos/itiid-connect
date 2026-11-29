// Caché en memoria para datos que casi no cambian (lista de docentes y
// sus horarios). Bajo estrés, 1000 peticiones al horario se vuelven
// 1 consulta a la base por minuto en lugar de 1000.
const datos = new Map();
const MAX_ENTRADAS = 500;

export async function conCache(clave, segundos, obtener) {
  const ahora = Date.now();
  const guardado = datos.get(clave);
  if (guardado && guardado.vence > ahora) return guardado.valor;

  // Si llegan muchas peticiones iguales al mismo tiempo, comparten la misma consulta
  if (guardado && guardado.pendiente) return guardado.pendiente;

  const pendiente = obtener();
  datos.set(clave, { ...guardado, pendiente });
  try {
    const valor = await pendiente;
    if (datos.size >= MAX_ENTRADAS) datos.delete(datos.keys().next().value);
    datos.set(clave, { valor, vence: ahora + segundos * 1000 });
    return valor;
  } catch (err) {
    datos.delete(clave);
    throw err;
  }
}

export function olvidar(prefijo) {
  for (const k of datos.keys()) if (k.startsWith(prefijo)) datos.delete(k);
}
