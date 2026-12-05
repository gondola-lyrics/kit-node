import { test } from 'node:test'
import {
  EnrichedLyricStatus,
  getEnrichedLineAnnotationRomanText,
  getEnrichedLineContentText,
  getEnrichedWordAnnotationItemText,
  makeEnrichedLineAnnotation,
  makeEnrichedLineAnnotationRoman,
  makeEnrichedLineAnnotationRomanContentText,
  makeEnrichedLineAnnotationRomanContentTokens,
  makeEnrichedLineBackground,
  makeEnrichedLineContentText,
  makeEnrichedLineContentWords,
  makeEnrichedLineNormal,
  makeEnrichedLyric,
  makeEnrichedWordAnnotation,
  makeEnrichedWordAnnotationRoman,
  makeEnrichedWordNormal,
  makeTextToken,
} from '@gondola-lyrics/model'

import { stripBackgroundBrackets } from '@root/parser'
import { stripBackgroundRomanBrackets } from '@root/transforms/background/brackets'

import assert from 'node:assert/strict'

test('background bracket stripping preserves line roman tokens and removes one outer layer from each variant', () => {
  const tokens = [
    makeTextToken({ text: '(', time: { start: 1000, end: 1100 } }),
    makeTextToken({ text: 'b', time: { start: 1100, end: 1300 }, extra: { source: 'retained' } }),
    makeTextToken({ text: '(ee)', time: { start: 1300, end: 1500 } }),
    makeTextToken({ text: ')', time: { start: 1500, end: 1600 } }),
  ]
  const timed = makeEnrichedLineAnnotationRoman({
    language: 'JA',
    scheme: 'HePbUrN',
    time: { start: 1000, end: 1600 },
    content: makeEnrichedLineAnnotationRomanContentTokens(tokens),
  })
  const background = makeEnrichedLineBackground({
    time: { start: 1000, end: 2000 },
    content: makeEnrichedLineContentText('(B)'),
    annotation: makeEnrichedLineAnnotation({
      romans: [timed, makeEnrichedLineAnnotationRoman({ scheme: 'plain', content: makeEnrichedLineAnnotationRomanContentText('（(bee)）') })],
    }),
  })
  const untouched = makeEnrichedLineBackground({ content: makeEnrichedLineContentText('C') })
  const lyric = makeEnrichedLyric({
    status: EnrichedLyricStatus.VALID,
    lines: [makeEnrichedLineNormal({ content: makeEnrichedLineContentText('Lead'), backgrounds: [background, untouched] })],
  })
  const original = structuredClone(lyric)
  const result = stripBackgroundBrackets(lyric)
  const stripped = result.lines[0]?.backgrounds[0]
  const roman = stripped?.annotation?.romans[0]
  assert.ok(stripped && roman)
  assert.equal(getEnrichedLineContentText(stripped.content), 'B')
  assert.equal(getEnrichedLineAnnotationRomanText(roman), 'b(ee)')
  assert.equal(getEnrichedLineAnnotationRomanText(stripped.annotation!.romans[1]!), '(bee)')
  assert.deepEqual(roman.content?.tokens, tokens.slice(1, 3))
  assert.equal(roman.content?.tokens[0], tokens[1])
  assert.equal(roman.content?.tokens[1], tokens[2])
  assert.equal(roman.time, timed.time)
  assert.equal(roman.language, timed.language)
  assert.equal(roman.scheme, timed.scheme)
  assert.equal(result.lines[0]?.backgrounds[1], untouched)
  assert.equal(result.lines[0]?.content, lyric.lines[0]?.content)
  assert.deepEqual(lyric, original)
})

test('background word roman stripping shares variant edges across words while retaining interior parentheses and token metadata', () => {
  const words = ['(A', 'B', 'C)'].map((text, index) => {
    const time = { start: 1000 + index * 500, end: 1500 + index * 500 }
    return makeEnrichedWordNormal({
      text,
      time,
      annotation: makeEnrichedWordAnnotation({
        romans: [
          makeEnrichedWordAnnotationRoman({
            language: index === 0 ? 'JA' : 'ja',
            scheme: index === 0 ? 'HePbUrN' : 'hepburn',
            time,
            tokens:
              index === 0
                ? [makeTextToken({ text: '(', time }), makeTextToken({ text: '(a', time, extra: { source: 'first' } })]
                : [makeTextToken({ text: ['((a', '(bee)', 'c))'][index]!, time, extra: { source: String(index) } })],
          }),
          makeEnrichedWordAnnotationRoman({
            language: 'ja',
            scheme: 'other',
            tokens: [makeTextToken({ text: ['x', '(y)', 'z'][index]! })],
          }),
        ],
      }),
    })
  })
  const background = makeEnrichedLineBackground({ content: makeEnrichedLineContentWords(words) })
  const lyric = makeEnrichedLyric({
    status: EnrichedLyricStatus.VALID,
    lines: [makeEnrichedLineNormal({ content: makeEnrichedLineContentText('Lead'), backgrounds: [background] })],
  })
  const original = structuredClone(lyric)
  const romanOnly = stripBackgroundRomanBrackets(background)
  assert.equal(getEnrichedLineContentText(romanOnly.content), '(ABC)')
  const result = stripBackgroundBrackets(lyric)
  const content = result.lines[0]?.backgrounds[0]?.content
  assert.ok(content)
  assert.equal(getEnrichedLineContentText(content), 'ABC')
  assert.deepEqual(
    content.words.map((word) => getEnrichedWordAnnotationItemText(word.annotation!.romans[0]!)),
    ['(a', '(bee)', 'c)'],
  )
  assert.equal(content.words[0]?.annotation?.romans[0]?.tokens[0]?.text, '')
  assert.equal(content.words[1], words[1])
  for (const [index, word] of content.words.entries()) {
    const source = words[index]!.annotation!.romans[0]!
    const roman = word.annotation!.romans[0]!
    assert.equal(roman.time, source.time)
    assert.equal(roman.language, source.language)
    assert.equal(roman.scheme, source.scheme)
    for (const [tokenIndex, token] of roman.tokens.entries()) {
      assert.equal(token.time, source.tokens[tokenIndex]?.time)
      assert.equal(token.extra, source.tokens[tokenIndex]?.extra)
    }
    assert.equal(word.annotation!.romans[1], words[index]!.annotation!.romans[1])
  }
  assert.deepEqual(lyric, original)
})

test('background bracket stripping retains delimiter tokens with unknown attributes and their source words', () => {
  const tokens = [
    makeTextToken({ text: '(', time: { start: 1000, end: 1100 }, extra: { source: 'delimiter' } }),
    makeTextToken({ text: 'bee', time: { start: 1100, end: 1500 } }),
    makeTextToken({ text: ')', time: { start: 1500, end: 1600 } }),
  ]
  const background = makeEnrichedLineBackground({
    time: { start: 1000, end: 1600 },
    content: makeEnrichedLineContentWords(
      ['(', 'B', ')'].map((text, index) => {
        return makeEnrichedWordNormal({
          text,
          time: tokens[index]!.time,
          annotation: makeEnrichedWordAnnotation({
            romans: [makeEnrichedWordAnnotationRoman({ language: 'ja', scheme: 'hepburn', tokens: [tokens[index]!] })],
          }),
        })
      }),
    ),
    annotation: makeEnrichedLineAnnotation({
      romans: [makeEnrichedLineAnnotationRoman({ content: makeEnrichedLineAnnotationRomanContentTokens(tokens) })],
    }),
  })
  const lyric = makeEnrichedLyric({
    status: EnrichedLyricStatus.VALID,
    lines: [makeEnrichedLineNormal({ content: makeEnrichedLineContentText('Lead'), backgrounds: [background] })],
  })
  const original = structuredClone(lyric)
  assert.equal(stripBackgroundBrackets(lyric), lyric)
  assert.deepEqual(lyric, original)
})
