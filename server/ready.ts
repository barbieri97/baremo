/** Os pedidos esperam o banco ficar pronto. Falha na subida derruba o processo. */

let pending: Promise<void> = Promise.reject(new Error('O servidor ainda não iniciou.'))
pending.catch(() => undefined)

export const ready = {
  start(boot: () => Promise<void>): void {
    pending = boot()
    pending.catch((error: unknown) => {
      console.error('[inicio] o servidor não pôde subir:', error)
      process.exit(1)
    })
  },
  wait: (): Promise<void> => pending
}
