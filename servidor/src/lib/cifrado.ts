// AES-256-GCM (copia de Web-AltoqueAds, ESTANDARES.md C6). Formato: "v1:<iv>:<tag>:<datos>" en base64. La clave
// maestra vive solo en el entorno del servidor (MASTER_KEY).
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

const VERSION = 'v1'

export interface Cifrador {
  cifrar(texto: string): string
  descifrar(cifrado: string): string
}

export function crearCifrador(masterKeyBase64: string): Cifrador {
  const clave = Buffer.from(masterKeyBase64, 'base64')
  if (clave.length !== 32) throw new Error('La clave maestra tiene que tener 32 bytes')
  return {
    cifrar(texto) {
      const iv = randomBytes(12)
      const c = createCipheriv('aes-256-gcm', clave, iv)
      const datos = Buffer.concat([c.update(texto, 'utf8'), c.final()])
      return [VERSION, iv.toString('base64'), c.getAuthTag().toString('base64'), datos.toString('base64')].join(':')
    },
    descifrar(cifrado) {
      const [version, iv, tag, datos] = cifrado.split(':')
      if (version !== VERSION || !iv || !tag || datos === undefined) throw new Error('Texto cifrado inválido')
      const d = createDecipheriv('aes-256-gcm', clave, Buffer.from(iv, 'base64'))
      d.setAuthTag(Buffer.from(tag, 'base64'))
      return Buffer.concat([d.update(Buffer.from(datos, 'base64')), d.final()]).toString('utf8')
    },
  }
}
