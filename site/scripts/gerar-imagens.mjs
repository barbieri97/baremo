/** Deriva das capturas as imagens usadas no site (WebP). `npm run imagens`. */
import sharp from 'sharp'

const origem = 'capturas/desktop'
const destino = 'public/telas'
// Recortes em pixels da captura (escala 2), para telas estreitas.
const recortes = {
  '01-pacientes': [0, 1550, 520, 240],
  '03-panorama': [504, 552, 912, 570],
  '04-comparacao': [522, 50, 1360, 800],
  '05-faixas': [1490, 840, 790, 510],
  '06-documento': [1514, 770, 820, 560]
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
await sharp(`${origem}/03-panorama.png`).extract({ left: 504, top: 552, width: 912, height: 570 })
  .webp({ quality: 88 }).toFile(`${destino}/03-panorama-tela.webp`)
await sharp('../build/icon.png').resize(192).png({ palette: true }).toFile('public/icone.png')
