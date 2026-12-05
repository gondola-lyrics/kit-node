import type {
  EnrichedLine,
  EnrichedLineBackground,
  EnrichedLineContent,
  EnrichedLyric,
  EnrichedWord,
  EnrichedWordAnnotationRoman,
} from '@gondola-lyrics/model'
import type { ContentRange } from '@root/utils'

import {
  EnrichedWordType,
  getEnrichedLineAnnotationRomanText,
  makeEnrichedLineContentText,
  makeEnrichedLineContentWords,
} from '@gondola-lyrics/model'

import { getRomanVariantKey, isNormalWord, mapShared } from '@root/utils'

import { canSliceRoman, isCloseBracket, isOpenBracket, resolveTiming, sliceRoman } from './utils'

interface WordRomanSource {
  wordIndex: number
  romanIndex: number
  roman: EnrichedWordAnnotationRoman
}

const readRomanRange = (text: string): ContentRange | null => {
  const open = isOpenBracket(text.charAt(0))
  let depth = 0
  let closed = -1
  let unmatched = -1
  for (let index = 0; index < text.length; index += 1) {
    const character = text.charAt(index)
    if (isOpenBracket(character)) {
      depth += 1
    } else if (isCloseBracket(character)) {
      if (depth === 0) {
        if (index !== text.length - 1) {
          return null
        }
        unmatched = index
      } else {
        depth -= 1
        if (depth === 0 && closed === -1) {
          closed = index
        }
      }
    }
  }
  if (open && closed === text.length - 1) {
    return { start: 1, end: text.length - 1 }
  }
  // A cross-line wrapper can leave one unmatched edge; a balanced interior pair stays literal.
  if (open && depth === 1 && closed === -1) {
    return { start: 1, end: text.length }
  }
  if (!open && depth === 0 && unmatched !== -1) {
    return { start: 0, end: unmatched }
  }
  return null
}

const stripWordRomans = (words: EnrichedWord[]): EnrichedWord[] => {
  const variants = new Map<string, WordRomanSource[]>()
  for (const [wordIndex, word] of words.entries()) {
    for (const [romanIndex, roman] of (word.annotation?.romans ?? []).entries()) {
      const key = getRomanVariantKey(roman)
      const sources = variants.get(key) ?? []
      sources.push({ wordIndex, romanIndex, roman })
      variants.set(key, sources)
    }
  }

  const updates = new Map<number, EnrichedWordAnnotationRoman[]>()
  for (const sources of variants.values()) {
    const tokens = sources.flatMap(({ roman }) => roman.tokens)
    const range = readRomanRange(tokens.map((token) => token.text).join(''))
    if (!range || !canSliceRoman({ content: { tokens } }, [[range]])) {
      continue
    }
    let offset = 0
    for (const { wordIndex, romanIndex, roman } of sources) {
      const tokens = mapShared(roman.tokens, (token) => {
        const start = offset
        offset += token.text.length
        const text = token.text.slice(Math.max(0, range.start - start), Math.max(0, Math.min(token.text.length, range.end - start)))
        // Word readings allow empty fragments, retaining a removed delimiter's original timing.
        return text === token.text ? token : { ...token, text }
      })
      if (tokens !== roman.tokens) {
        const romans = updates.get(wordIndex) ?? [...words[wordIndex]!.annotation!.romans]
        romans[romanIndex] = { ...roman, tokens }
        updates.set(wordIndex, romans)
      }
    }
  }

  if (!updates.size) {
    return words
  }
  return words.map((word, index) => {
    const romans = updates.get(index)
    return romans ? { ...word, annotation: { ...word.annotation!, romans } } : word
  })
}

/**
 * Removes one outer bracket layer from each complete romanization variant without changing the source lyrics.
 * Word variants share their edges across the whole background, so interior word parentheses remain literal.
 * Delimiter tokens with unknown attributes retain their complete variant instead of losing those attributes.
 *
 * @returns The input when unchanged, preserving source token timing and all surviving attributes.
 */
export const stripBackgroundRomanBrackets = <T extends Pick<EnrichedLineBackground, 'content' | 'annotation' | 'time'>>(line: T): T => {
  let content = line.content
  if (content) {
    const words = stripWordRomans(content.words)
    if (words !== content.words) {
      content = { ...content, words }
    }
  }
  let annotation = line.annotation
  if (annotation) {
    const romans = mapShared(annotation.romans, (roman) => {
      const range = readRomanRange(getEnrichedLineAnnotationRomanText(roman))
      if (!range || !canSliceRoman(roman, [[range]])) {
        return roman
      }
      return sliceRoman(roman, [range], line, line.time) ?? roman
    })
    if (romans !== annotation.romans) {
      annotation = { ...annotation, romans }
    }
  }
  return content === line.content && annotation === line.annotation ? line : { ...line, content, annotation }
}

const hasRomanContent = (word: EnrichedWord): boolean => {
  return !!word.annotation?.romans.some((roman) => {
    return roman.tokens.some((token) => token.text || Object.keys(token.extra).length)
  })
}

/**
 * Removes one leading bracket from the first sung word and one trailing bracket from the last, so an inner pair stays as written.
 *
 * Space words at the same edge go with the bracket, and a word left with no text goes too, since a sung word must carry something.
 */
const stripWordEdges = (words: EnrichedWord[]): EnrichedWord[] => {
  const firstIndex = words.findIndex(isNormalWord)
  const first = words[firstIndex]
  const last = words[words.findLastIndex(isNormalWord)]
  const stripStart = first ? isOpenBracket(first.text.charAt(0)) : false
  const stripEnd = last ? isCloseBracket(last.text.charAt(last.text.length - 1)) : false
  if (!stripStart && !stripEnd) {
    return words
  }

  const result = [...words]
  if (stripStart && first) {
    const text = first.text.slice(1)
    if (text) {
      result[firstIndex] = { ...first, text }
    } else {
      if (hasRomanContent(first)) {
        return words
      }
      result.splice(firstIndex, 1)
    }
    while (result[0]?.type === EnrichedWordType.SPACE) {
      result.shift()
    }
  }

  // The end is resolved again, since stripping the start may have removed the word it referred to.
  const endIndex = result.findLastIndex(isNormalWord)
  const end = result[endIndex]
  if (stripEnd && end) {
    const text = end.text.slice(0, -1)
    if (text) {
      result[endIndex] = { ...end, text }
    } else {
      if (hasRomanContent(end)) {
        return words
      }
      result.splice(endIndex, 1)
    }
    while (result.at(-1)?.type === EnrichedWordType.SPACE) {
      result.pop()
    }
  }

  return result
}

/**
 * Plain-text padding remains literal, while word content stores whitespace as separate structural entries.
 */
const stripContentBrackets = (content: EnrichedLineContent | undefined): EnrichedLineContent | null => {
  if (!content) {
    return null
  }

  if (!content.words.length) {
    const text = content.text
    if (!text) {
      return content
    }
    const start = isOpenBracket(text.charAt(0)) ? 1 : 0
    const end = isCloseBracket(text.charAt(text.length - 1)) ? -1 : 0
    if (!start && !end) {
      return content
    }
    const stripped = text.slice(start, end === 0 ? text.length : end)
    return stripped ? makeEnrichedLineContentText(stripped) : null
  }

  const words = stripWordEdges(content.words)
  if (words === content.words) {
    return content
  }
  return words.length ? makeEnrichedLineContentWords(words) : null
}

const stripLineBackgrounds = (line: EnrichedLine): EnrichedLine => {
  if (!line.backgrounds.length) {
    return line
  }

  let changed = false
  const kept: EnrichedLineBackground[] = []
  for (const background of line.backgrounds) {
    const annotated = stripBackgroundRomanBrackets(background)
    const content = stripContentBrackets(annotated.content)
    if (annotated === background && content === (background.content ?? null)) {
      kept.push(background)
      continue
    }
    changed = true
    if (content) {
      kept.push(content === annotated.content ? annotated : { ...annotated, content })
    }
  }
  return changed ? { ...line, backgrounds: kept } : line
}

/**
 * Removes the brackets some sources wrap around background vocals.
 *
 * One layer is removed from each edge of every background line, leaving a nested pair as `(x)`.
 * Line and word romanization variants lose only their own outer layer, retaining token timing and attributes.
 * A line left with no content is dropped, since a background line must carry something.
 *
 * @returns The input when unchanged, or a new lyric sharing all unchanged nodes.
 */
export const stripBackgroundBrackets = (lyric: EnrichedLyric): EnrichedLyric => {
  const lines = mapShared(lyric.lines, stripLineBackgrounds)
  return lines === lyric.lines ? lyric : { ...lyric, lines, timing: resolveTiming(lyric, lines) }
}
