// Tokens opacos (refresh y recuperación): en la base se guarda el hash.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

export function tokenAlAzar(): string {
  return randomBytes(32).toString('base64url')
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export function mismoHash(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}
