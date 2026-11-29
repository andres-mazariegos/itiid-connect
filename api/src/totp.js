// Verificación en dos pasos (TOTP, RFC 6238): la misma que usan Google
// Authenticator, Microsoft Authenticator o Authy. Sin librerías: es un
// HMAC-SHA1 del número de periodos de 30 segundos desde 1970.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const ALFABETO = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function nuevoSecreto() {
  const bytes = randomBytes(20);
  let bits = '';
  for (const b of bytes) bits += b.toString(2).padStart(8, '0');
  let salida = '';
  for (let i = 0; i + 5 <= bits.length; i += 5) salida += ALFABETO[parseInt(bits.slice(i, i + 5), 2)];
  return salida;
}

function decodificar(secreto) {
  let bits = '';
  for (const c of secreto.replace(/=+$/, '').toUpperCase()) {
    const v = ALFABETO.indexOf(c);
    if (v < 0) throw new Error('Secreto TOTP inválido');
    bits += v.toString(2).padStart(5, '0');
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

function codigoEn(secreto, contador) {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(contador));
  const hmac = createHmac('sha1', decodificar(secreto)).update(buf).digest();
  const desfase = hmac[hmac.length - 1] & 0xf;
  const numero = (hmac.readUInt32BE(desfase) & 0x7fffffff) % 1_000_000;
  return String(numero).padStart(6, '0');
}

// Acepta el código del periodo actual y uno antes o después (relojes desfasados)
export function verificarTotp(secreto, codigo) {
  if (!/^\d{6}$/.test(String(codigo || ''))) return false;
  const ahora = Math.floor(Date.now() / 30_000);
  for (const d of [-1, 0, 1]) {
    const esperado = codigoEn(secreto, ahora + d);
    if (timingSafeEqual(Buffer.from(esperado), Buffer.from(String(codigo)))) return true;
  }
  return false;
}

export function uriTotp(secreto, cuenta) {
  const etiqueta = encodeURIComponent(`ITIID Connect:${cuenta}`);
  return `otpauth://totp/${etiqueta}?secret=${secreto}&issuer=${encodeURIComponent('ITIID Connect')}&period=30&digits=6`;
}

export { codigoEn as _codigoEn };
