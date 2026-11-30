import type { EnrichedLineContent, EnrichedWord } from '@gondola-lyrics/model'

import { EnrichedWordType } from '@gondola-lyrics/model'

const VISIBLE_TEXT = /[^\p{White_Space}\uFEFF]/u

export interface ContentRange {
  start: number
  end: number
}

/**
 * Excludes structural separators when reading sung words.
 */
export const isNormalWord = (word: EnrichedWord) => {
  return word.type === EnrichedWordType.NORMAL
}

/**
 * Uses the same Unicode whitespace set for text and word content.
 */
export const hasVisibleText = (text: string): boolean => {
  return VISIBLE_TEXT.test(text)
}

/**
 * Keeps word metadata attached to a single surviving fragment while selecting UTF-16 source ranges.
 * A null result rejects a destructive split, and null entries mark empty destinations.
 */
export const sliceContents = (content: EnrichedLineContent, selections: ContentRange[][]): (EnrichedLineContent | null)[] | null => {
  if (content.text !== undefined) {
    return selections.map((ranges) => {
      const text = ranges.map((range) => content.text!.slice(range.start, range.end)).join('')
      return hasVisibleText(text) ? (text === content.text ? content : { ...content, text }) : null
    })
  }

  const groups: EnrichedWord[][] = selections.map(() => [])
  let offset = 0
  for (const word of content.words) {
    const start = offset
    offset += word.text.length
    let destinations = 0
    for (const [index, ranges] of selections.entries()) {
      let text = ''
      for (const range of ranges) {
        const from = Math.max(start, range.start)
        const to = Math.min(offset, range.end)
        if (from < to) {
          text += word.text.slice(from - start, to - start)
        }
      }
      if (text) {
        destinations += 1
        groups[index]!.push(text === word.text ? word : { ...word, text })
      }
    }
    if (destinations === 0 && (word.annotation || word.emphasis || word.language)) {
      return null
    }
    if (destinations > 1 && word.annotation) {
      return null
    }
  }

  return groups.map((words) => {
    const has = words.some((word) => {
      return isNormalWord(word) && hasVisibleText(word.text)
    })
    if (!has) {
      return null
    }
    const unchanged = words.length === content.words.length && words.every((word, index) => word === content.words[index])
    return unchanged ? content : { ...content, words }
  })
}
