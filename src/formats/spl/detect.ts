import { isTime } from '@root/utils'

import { parseWordTime } from '../lrc'
import { readLrcContent } from '../lrc/common'
import { WORD_TAG_PATTERN, isSplCompatibilityField, readSplPieces, readSplRow, readSplTime } from './common'

/**
 * Selects SPL when timed lyrics are followed by an adjacent untimed translation in the original track.
 *
 * Compatibility fields preserve adjacency, while blank rows, metadata and standalone end markers interrupt it.
 * LRC-specific time tags retain their existing parser so their timing survives automatic selection.
 */
export const detectSpl = (input: unknown): boolean => {
  const source = readLrcContent(input)
  if (!source || /^\s*</.test(source.original)) {
    return false
  }

  let adjacent = false
  let translated = false
  for (const raw of source.original.replace(/^\uFEFF/, '').split(/\r\n?|\n/)) {
    const row = raw.trim()
    if (isSplCompatibilityField(row)) {
      continue
    }
    if (!row) {
      adjacent = false
      continue
    }

    const { body, starts, metaTags } = readSplRow(row)
    if (metaTags.length) {
      adjacent = false
    }

    // LRC also reads timestamps after metadata prefixes that SPL keeps as literal text.
    for (const match of row.matchAll(WORD_TAG_PATTERN)) {
      const tag = match[1] ?? match[2]!
      const lrcTime = match[1] !== undefined ? isTime(tag) : starts.length > 0 && parseWordTime(tag, starts[0]!) !== undefined
      if (lrcTime && (!starts.length || readSplTime(tag) === undefined)) {
        return false
      }
    }

    if (starts.length) {
      adjacent = readSplPieces(body).some((piece) => piece.text.trim().length > 0)
    } else if (adjacent && body.trim()) {
      translated = true
    }
  }

  return translated
}
