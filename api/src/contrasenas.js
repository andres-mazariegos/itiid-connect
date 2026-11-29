// Contraseñas: Argon2id (ganador de la Password Hashing Competition y el
// que recomienda OWASP). Política tomada de lo que vimos en Seguridad
// Informática (y de NIST SP 800-63B): larga, que no sea común y que no
// contenga tu matrícula. No obligamos a "una mayúscula y un símbolo":
// eso produce contraseñas como Hola123! que se adivinan fácil.
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { hash, verify, Algorithm } from '@node-rs/argon2';
import config from './config.js';

const OPCIONES = { algorithm: Algorithm.Argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 };

const COMUNES = new Set([
  '1234567890', '12345678910', 'qwertyuiop', 'contrasena', 'contraseña', 'password123', 'password12',
  'upchiapas1', 'upchiapas2026', 'politecnica', 'universidad', 'tuxtlagutierrez', 'chiapas123',
  'asdfghjkl1', '0987654321', 'iloveyou12', 'teamo12345', 'holamundo1', 'administrador', 'estudiante1',
  '1q2w3e4r5t', 'qwerty1234', 'abcdef1234', 'abc1234567', 'contrasena1', 'micontrasena', 'passw0rd123',
  'itiidconnect', 'mexico2026', 'chiapas2026', 'aaaaaaaaaa', '1111111111', '123456789a', 'a123456789',
]);

export function revisarContrasena(contrasena, { matricula = '', correo = '' } = {}) {
  const p = [];
  if (typeof contrasena !== 'string') return ['La contraseña es obligatoria.'];
  if (contrasena.length < 10) p.push('Usa al menos 10 caracteres (una frase corta funciona muy bien).');
  if (contrasena.length > 128) p.push('Máximo 128 caracteres.');
  const minus = contrasena.toLowerCase();
  if (COMUNES.has(minus)) p.push('Esa contraseña es de las más usadas; elige otra.');
  if (/^(.)\1+$/.test(contrasena)) p.push('No uses el mismo carácter repetido.');
  if (matricula && minus.includes(matricula)) p.push('No incluyas tu matrícula.');
  const usuario = correo.split('@')[0];
  if (usuario && usuario.length >= 4 && minus.includes(usuario.toLowerCase())) p.push('No incluyas tu correo.');
  return p;
}

export const hashContrasena = (c) => hash(c, OPCIONES);

export async function verificarContrasena(hashGuardado, c) {
  try { return await verify(hashGuardado, c); } catch { return false; }
}

// Para que "usuario no existe" tarde lo mismo que "contraseña mal" y no se
// pueda adivinar quién tiene cuenta midiendo el tiempo de respuesta.
let hashFicticio = null;
export async function verificarFicticio(c) {
  if (!hashFicticio) hashFicticio = await hash(randomBytes(16).toString('hex'), OPCIONES);
  await verificarContrasena(hashFicticio, String(c || 'x'));
  return false;
}

// Códigos de 6 dígitos: se guarda su HMAC, nunca el código
export const nuevoCodigo = () => String(randomInt(0, 1_000_000)).padStart(6, '0');
export const hmacCodigo = (correo, codigo) => createHmac('sha256', config.secretoCodigos)
  .update(`${correo}:${codigo}`).digest('hex');
export function mismoHmac(a, b) {
  const x = Buffer.from(String(a)); const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

// Tokens de sesión e invitación: 32 bytes aleatorios; en la base, su SHA-256
export const nuevoToken = () => randomBytes(32).toString('base64url');
export const sha256 = (t) => createHash('sha256').update(String(t)).digest('hex');
