import type { Diagnostic, EnrichedLyric } from '@gondola-lyrics/model'
import type { GenerateFormat, LyricFormat } from '@gondola-lyrics/kit'
import type { PlaygroundOptions } from './options'

export type SourceMode = 'auto' | LyricFormat
export type ResultView = 'preview' | 'json' | GenerateFormat

export const SOURCE_CONTENT_KEYS: Record<
  SourceMode,
  'autoContent' | 'lrcContent' | 'splContent' | 'lyricifyContent' | 'qrcContent' | 'yrcContent' | 'krcContent' | 'kwrcContent' | 'ttmlContent'
> = {
  auto: 'autoContent',
  lrc: 'lrcContent',
  spl: 'splContent',
  lyricify: 'lyricifyContent',
  qrc: 'qrcContent',
  yrc: 'yrcContent',
  krc: 'krcContent',
  kwrc: 'kwrcContent',
  ttml: 'ttmlContent',
}

export interface PlaygroundForm {
  mode: SourceMode
  autoContent: string
  lrcContent: string
  splContent: string
  lyricifyContent: string
  qrcContent: string
  yrcContent: string
  krcContent: string
  kwrcContent: string
  ttmlContent: string
  translations: string
  romans: string
  yrcTranslations: string
  yrcRomans: string
  options: PlaygroundOptions
}

export interface PlaygroundResult {
  lyric: EnrichedLyric
  diagnostics: Diagnostic[]
  elapsed: number
  inputBytes: number
  encodedBytes: number | null
  encodingError: string
  options: PlaygroundOptions
}
