/** Deriva das capturas as imagens usadas no site (WebP). `npm run imagens`. */
import sharp from 'sharp'

const origem = 'capturas/desktop'
const destino = 'public/telas'
// Recortes em pixels da captura (escala 2), para telas estreitas.
const recortes = {
  '01-pacientes': [0, 1528, 480, 272],
  '03-panorama': [512, 518, 978, 578],
  '04-comparacao': [522, 50, 1360, 800],
  '05-faixas': [1354, 656, 860, 560],
  '06-documento': [1532, 866, 812, 440]
}

await Promise.all(
  Object.entries(recortes).flatMap(([nome, [left, top, width, height]]) => {
    const arquivo = `${origem}/${nome}.png`
    return [
      sharp(arquivo).resize(2400).webp({ quality: 82 }).toFile(`${destino}/${nome}.webp`),
      sharp(arquivo).resize(1440).webp({ quality: 82 }).toFile(`${destino}/${nome}-1440.webp`),
      sharp(arquivo).extract({ left, top, width, height }).webp({ quality: 88 }).toFile(`${destino}/${nome}-recorte.webp`)
    ]
  })
)
// Textura 16:10 da abertura no celular, onde a tela inteira ficaria ilegível.
await sharp(`${origem}/03-panorama.png`).extract({ left: 512, top: 518, width: 978, height: 578 })
  .extend({ top: 16, bottom: 17, background: '#f8fafc' })
  .webp({ quality: 88 }).toFile(`${destino}/03-panorama-tela.webp`)
