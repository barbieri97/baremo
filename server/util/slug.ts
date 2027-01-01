/**
 * Nome de arquivo seguro a partir de texto livre.
 *
 * Nome de paciente e título de instrumento entram em nomes de arquivo sugeridos
 * no download. Barra, dois pontos ou acento quebram o nome em algum sistema, então
 * o texto é reduzido a ASCII, hifens e dígitos.
 */
export function slug(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, 60)
}
