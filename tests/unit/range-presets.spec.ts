import { describe, expect, it } from 'vitest'
import { buildPreset, presetsFor } from '@shared/domain/range-presets'
import { validateRangeSet } from '@shared/domain/ranges'
import { SCORE_TYPES } from '@shared/domain/score-types'
import { placeAmongSiblings } from '@shared/domain/tree'

describe('conjuntos prontos de faixas', () => {
  for (const scoreType of SCORE_TYPES) {
    for (const preset of presetsFor(scoreType)) {
      it(`${scoreType}: "${preset.label}" cobre o domínio sem lacunas`, () => {
        const ranges = buildPreset(preset, scoreType, false)
        const issues = validateRangeSet(
          ranges.map((range, index) => ({
            ...range,
            id: String(index),
            classificationName: range.classificationName || `Faixa ${index + 1}`,
            colorHex: '#000000',
            version: 1,
            inverted: false
          })),
          scoreType
        )
        expect(issues).toEqual([])
      })
    }
  }

  it('escore bruto não tem conjunto pronto', () => {
    expect(presetsFor('raw')).toEqual([])
  })

  it('escala invertida põe o pior nível nos valores altos', () => {
    const preset = presetsFor('tScore')[0]!
    expect(buildPreset(preset, 'tScore', true).map((range) => range.level)).toEqual([5, 4, 3, 2, 1])
  })
})

describe('mover um item entre irmãos', () => {
  const nodes = ['a', 'b', 'c'].map((id, order) => ({ id, parentId: null, order }))

  it('renumera só quem mudou de lugar', () => {
    expect(placeAmongSiblings(nodes, 'c', null, 0)).toEqual([
      { id: 'c', order: 0 },
      { id: 'a', order: 1 },
      { id: 'b', order: 2 }
    ])
  })

  it('posição além do fim vai para o último lugar', () => {
    expect(placeAmongSiblings(nodes, 'a', null, 99)).toEqual([
      { id: 'b', order: 0 },
      { id: 'c', order: 1 },
      { id: 'a', order: 2 }
    ])
  })
})
