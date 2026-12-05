import type {
  EnrichedLine,
  EnrichedLineAnnotationRoman,
  EnrichedLineAnnotationTranslation,
  EnrichedLyric,
  EnrichedWord,
  TextToken,
  TimeRange,
} from '@gondola-lyrics/model'
import type { ContentRange } from '@root/utils'

import {
  TimingLevel,
  hasEnrichedLineWords,
  makeEnrichedLineContentWords,
  makeEnrichedLineNormal,
  makeEnrichedWordNormal,
  makeEnrichedWordSpace,
  resolveEnrichedLineAnnotationRomanTokenTime,
} from '@gondola-lyrics/model'

import { attachAnnotations, hasVisibleText, mapShared, preserveRomanTime } from '@root/utils'

const OPEN_BRACKETS = new Set(['(', '（'])
const CLOSE_BRACKETS = new Set([')', '）'])

/**
 * Accepts either bracket spelling used by the background transforms.
 */
export const isOpenBracket = (char: string) => {
  return OPEN_BRACKETS.has(char)
}

/**
 * Accepts either closing bracket spelling without requiring a matching width.
 */
export const isCloseBracket = (char: string) => {
  return CLOSE_BRACKETS.has(char)
}

/**
 * Content carries plain text or words, never both, so exactly one of the two is read.
 */
export const readLineText = (line: EnrichedLine) => {
  return line.content?.text ?? (line.content?.words ?? []).map((word) => word.text).join('')
}

/**
 * Word timing remains present when any lead or background still contains words.
 */
export const resolveTiming = (lyric: EnrichedLyric, lines: EnrichedLine[]): EnrichedLyric['timing'] => {
  if (lyric.timing !== TimingLevel.WORD) {
    return lyric.timing
  }

  const wordLevel = lines.some((line) => {
    return hasEnrichedLineWords(line) || line.backgrounds.some(hasEnrichedLineWords)
  })
  return wordLevel ? TimingLevel.WORD : TimingLevel.LINE
}

const readRanges = (text: string, ranges: ContentRange[]): string => {
  return ranges.map((range) => text.slice(range.start, range.end)).join('')
}

/**
 * A removed delimiter may carry source attributes that have no surviving fragment to own them.
 */
export const canSliceRoman = (roman: EnrichedLineAnnotationRoman, selections: ContentRange[][]): boolean => {
  let offset = 0
  for (const token of roman.content?.tokens ?? []) {
    const start = offset
    offset += token.text.length
    if (!Object.keys(token.extra).length) {
      continue
    }
    const retained = selections.some((ranges) => {
      return ranges.some((range) => Math.max(start, range.start) < Math.min(offset, range.end))
    })
    if (!retained) {
      return false
    }
  }
  return true
}

/**
 * Keeps source token boundaries and attributes while removing only selected bracket characters.
 * Empty selections and selections requiring invented token times return null.
 */
export const sliceRoman = (
  roman: EnrichedLineAnnotationRoman,
  ranges: ContentRange[],
  source: Pick<EnrichedLine, 'time'>,
  target: TimeRange | undefined,
): EnrichedLineAnnotationRoman | null => {
  const content = roman.content
  if (!content) {
    return null
  }

  if (content.text !== undefined) {
    const text = readRanges(content.text, ranges)
    if (!hasVisibleText(text)) {
      return null
    }
    const selected = text === content.text ? roman : { ...roman, content: { ...content, text } }
    return preserveRomanTime(selected, source, target)
  }

  let offset = 0
  let tokens: TextToken[] = []
  for (const token of content.tokens) {
    const start = offset
    offset += token.text.length
    const selected = ranges.flatMap((range) => {
      const from = Math.max(start, range.start)
      const to = Math.min(offset, range.end)
      return from < to ? [{ start: from - start, end: to - start }] : []
    })
    const text = readRanges(token.text, selected)
    if (text) {
      tokens.push(text === token.text ? token : { ...token, text })
    }
  }

  if (!hasVisibleText(tokens.map((token) => token.text).join(''))) {
    return null
  }

  if (!tokens.some((token) => token.time)) {
    tokens = mapShared(tokens, (token) => {
      const time = resolveEnrichedLineAnnotationRomanTokenTime(token, roman, source)
      return time ? { ...token, time } : token
    })
    if (!tokens.some((token) => token.time)) {
      return null
    }
  }

  const unchanged = tokens.length === content.tokens.length && tokens.every((token, index) => token === content.tokens[index])
  const selected = unchanged ? roman : { ...roman, content: { ...content, tokens } }
  return preserveRomanTime(selected, source, target)
}

/**
 * Retains literal unselected translation spans and any attributes of the source entry.
 */
export const sliceTranslation = (
  translation: EnrichedLineAnnotationTranslation,
  ranges: ContentRange[],
): EnrichedLineAnnotationTranslation | null => {
  const text = readRanges(translation.text, ranges)
  return hasVisibleText(text) ? (text === translation.text ? translation : { ...translation, text }) : null
}

/**
 * Retries complete word attachment after structural delimiters have been consumed.
 * Source attributes and unresolved timing stay on the line when they cannot be transferred losslessly.
 */
export const reattachRomans = <Line extends Pick<EnrichedLine, 'content' | 'annotation' | 'time'>>(line: Line): Line => {
  if (!line.content?.words.length || !line.annotation?.romans.length) {
    return line
  }
  let content = line.content
  const romans = line.annotation.romans.filter((roman) => {
    const tokens = roman.content?.tokens ?? []
    if (
      !tokens.length ||
      tokens.some((token) => {
        const time = token.time
        return (
          !time ||
          Object.keys(token.extra).length > 0 ||
          (roman.time && (time.start < roman.time.start || (time.end ?? Infinity) > (roman.time.end ?? Infinity)))
        )
      })
    ) {
      return true
    }
    const words: EnrichedWord[] = []
    for (const token of tokens) {
      for (const text of token.text.split(/(\p{White_Space}+)/u)) {
        if (text) {
          words.push(hasVisibleText(text) ? makeEnrichedWordNormal({ text, time: token.time }) : makeEnrichedWordSpace({ text }))
        }
      }
    }
    const source = makeEnrichedLineNormal({
      time: line.time,
      content: makeEnrichedLineContentWords(words),
      languages: roman.language ? [roman.language] : [],
    })
    const target = makeEnrichedLineNormal({ time: line.time, content })
    const matched = attachAnnotations([target], { romans: [source] }, { matchByOrder: true })[0]!
    if (matched.content === content || matched.annotation?.romans.length) {
      return true
    }
    const previous = content
    content = matched.content!
    if (roman.scheme) {
      content = {
        ...content,
        words: content.words.map((word, index) => {
          if (word === previous.words[index] || !word.annotation) {
            return word
          }
          const romans = word.annotation.romans.map((item, index, items) => {
            return index === items.length - 1 ? { ...item, scheme: roman.scheme } : item
          })
          return { ...word, annotation: { ...word.annotation, romans } }
        }),
      }
    }
    return false
  })
  if (content === line.content) {
    return line
  }
  const annotation = romans.length || line.annotation.translations.length ? { ...line.annotation, romans } : undefined
  return { ...line, content, annotation }
}
