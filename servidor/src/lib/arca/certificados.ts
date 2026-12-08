// Copia de Ticketya (packages/arca/src/certificados.ts); solo cambia de dónde sale normalizarCuit.
// Claves y certificados. El par RSA 2048 y la solicitud (CSR) se generan en el servidor: la
// clave privada nunca sale de ahí. ARCA firma la CSR y devuelve el certificado (.crt).
import forge from 'node-forge'
import { normalizarCuit } from './cuit'

export interface ParClaveCsr { clavePrivadaPem: string; csrPem: string }

/** Par de claves RSA 2048 y CSR con el formato que pide ARCA (CN = alias, serialNumber = CUIT). */
export function generarClaveYCsr(d: { cuit: string; razonSocial: string; alias: string }): ParClaveCsr {
  const claves = forge.pki.rsa.generateKeyPair({ bits: 2048, e: 0x10001 })
  const csr = forge.pki.createCertificationRequest()
  csr.publicKey = claves.publicKey
  csr.setSubject([
    { shortName: 'C', value: 'AR' },
    { shortName: 'O', value: d.razonSocial.slice(0, 60) },
    { shortName: 'CN', value: d.alias },
    { name: 'serialNumber', value: `CUIT ${normalizarCuit(d.cuit)}` },
  ])
  csr.sign(claves.privateKey, forge.md.sha256.create())
  return { clavePrivadaPem: forge.pki.privateKeyToPem(claves.privateKey), csrPem: forge.pki.certificationRequestToPem(csr) }
}

export interface DatosCertificado { vencimiento: Date; cuit: string | null; alias: string | null }

/** Vencimiento (normalmente 2 años), CUIT y alias leídos del certificado. */
export function leerCertificado(pem: string): DatosCertificado {
  const cert = forge.pki.certificateFromPem(pem)
  const serial = cert.subject.getField({ name: 'serialNumber' })?.value as string | undefined
  return {
    vencimiento: cert.validity.notAfter,
    cuit: serial ? normalizarCuit(serial) : null,
    alias: (cert.subject.getField('CN')?.value as string | undefined) ?? null,
  }
}

/** El certificado corresponde a esta clave privada (si no, ARCA rechaza el login). */
export function certificadoCorrespondeAClave(certPem: string, clavePrivadaPem: string): boolean {
  const cert = forge.pki.certificateFromPem(certPem)
  const clave = forge.pki.privateKeyFromPem(clavePrivadaPem)
  const publica = cert.publicKey as forge.pki.rsa.PublicKey
  return publica.n.equals(clave.n) && publica.e.equals(clave.e)
}
