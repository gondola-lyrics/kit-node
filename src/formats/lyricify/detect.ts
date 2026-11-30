import { SYLLABLE_PATTERN, WORD_PATTERN, readLyricifyContent, readLyricifyRow } from './common'

/**
 * Requires a Lines type declaration because its numeric header also occurs in QRC.
 * Syllable combines a defined property value with a timed text fragment.
 */
export const detectLyricify = (input: unknown): boolean => {
  const source = readLyricifyContent(input)
  if (!source) {
    return false
  }

  let header = true
  for (const raw of source.original.replace(/^\uFEFF/, '').split(/\r\n?|\n/)) {
    const { body, metaTags } = readLyricifyRow(raw)
    if (
      header &&
      metaTags.some((tag) => {
        return tag.key === 'type' && tag.value.toLowerCase() === 'lyricifylines'
      })
    ) {
      return true
    }
    if (!body.trim()) {
      continue
    }
    header = false
    const match = SYLLABLE_PATTERN.exec(body)
    if (!match) {
      continue
    }
    const content = body.slice(match[0].length)
    let cursor = 0
    for (const word of content.matchAll(WORD_PATTERN)) {
      if (content.slice(cursor, word.index).trim()) {
        return true
      }
      cursor = word.index + word[0].length
    }
  }

  return false
}
