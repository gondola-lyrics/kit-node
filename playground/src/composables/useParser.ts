import type { PlaygroundForm, PlaygroundResult } from '../lib/playground'
import type { MessageKey } from './useI18n'

import { EnrichedLyricStatus, encodeEnrichedLyric, validateEnrichedLyric } from '@gondola-lyrics/model'
import { nextTick, onScopeDispose, reactive, ref, shallowRef, watch } from 'vue'

import {
  deriveWordEmphasis,
  detectFormat,
  extractAgents,
  extractBackgroundLines,
  extractCredits,
  insertInstrumentalLines,
  insertSpacesInLines,
  parse,
  parseKrc,
  parseKwrc,
  parseLrc,
  parseLyricify,
  parseQrc,
  parseSpl,
  parseTtml,
  parseYrc,
  removeNonLyricLines,
  stripBackgroundBrackets,
} from '@gondola-lyrics/kit'

import { createOptions, getOptionOverrides, readOptions } from '../lib/options'
import { SOURCE_CONTENT_KEYS } from '../lib/playground'

const STORAGE_KEY = 'gondola-playground-input-v1'
const AUTO_PARSE_INTERVAL = 300

const encoder = new TextEncoder()

const readText = (saved: Record<string, unknown>, key: string): string => {
  const value = saved[key]
  return typeof value === 'string' ? value : ''
}

const readForm = (): PlaygroundForm => {
  const defaults: PlaygroundForm = {
    mode: 'auto',
    autoContent: '',
    lrcContent: '',
    splContent: '',
    lyricifyContent: '',
    qrcContent: '',
    yrcContent: '',
    krcContent: '',
    kwrcContent: '',
    ttmlContent: '',
    translations: '',
    romans: '',
    yrcTranslations: '',
    yrcRomans: '',
    options: createOptions(),
  }
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return defaults
    }
    const saved = raw as Record<string, unknown>
    const mode =
      saved.mode === 'lrc' ||
      saved.mode === 'spl' ||
      saved.mode === 'lyricify' ||
      saved.mode === 'qrc' ||
      saved.mode === 'yrc' ||
      saved.mode === 'krc' ||
      saved.mode === 'kwrc' ||
      saved.mode === 'ttml'
        ? saved.mode
        : 'auto'
    // An older entry stored one `content` field; it belongs to whichever mode was selected then.
    const legacy = readText(saved, 'content')
    return {
      mode,
      autoContent: readText(saved, 'autoContent') || (mode === 'auto' ? legacy : ''),
      lrcContent: readText(saved, 'lrcContent') || (mode === 'lrc' ? legacy : ''),
      splContent: readText(saved, 'splContent') || (mode === 'spl' ? legacy : ''),
      lyricifyContent: readText(saved, 'lyricifyContent') || (mode === 'lyricify' ? legacy : ''),
      qrcContent: readText(saved, 'qrcContent') || (mode === 'qrc' ? legacy : ''),
      yrcContent: readText(saved, 'yrcContent') || (mode === 'yrc' ? legacy : ''),
      krcContent: readText(saved, 'krcContent') || (mode === 'krc' ? legacy : ''),
      kwrcContent: readText(saved, 'kwrcContent') || (mode === 'kwrc' ? legacy : ''),
      ttmlContent: readText(saved, 'ttmlContent') || (mode === 'ttml' ? legacy : ''),
      translations: readText(saved, 'translations'),
      romans: readText(saved, 'romans'),
      yrcTranslations: readText(saved, 'yrcTranslations'),
      yrcRomans: readText(saved, 'yrcRomans'),
      options: readOptions(saved.options),
    }
  } catch {
    return defaults
  }
}

// Naming the detected format is the only way an explicit mode can explain an empty result.
const FORMAT_HINT: Record<NonNullable<ReturnType<typeof detectFormat>>, MessageKey> = {
  lrc: 'error.looksLikeLrc',
  spl: 'error.looksLikeSpl',
  lyricify: 'error.looksLikeLyricify',
  qrc: 'error.looksLikeQrc',
  yrc: 'error.looksLikeYrc',
  krc: 'error.looksLikeKrc',
  kwrc: 'error.looksLikeKwrc',
  ttml: 'error.looksLikeTtml',
}

/**
 * Coalesce source and option edits into one trailing update without postponing continuous input.
 * Generated views use the same snapshot so they cannot bypass the shared throttle.
 */
export const useParser = () => {
  const form = reactive(readForm())
  const result = shallowRef<PlaygroundResult | null>(null)
  const parsing = ref(false)
  const error = ref<MessageKey | ''>('')
  const errorDetail = ref('')
  const storageAvailable = ref(true)
  let lastInput = ''
  let timer: ReturnType<typeof setTimeout> | undefined
  let queued = false
  let disposed = false

  const cancelScheduledParse = () => {
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
    queued = false
  }

  const resetResult = () => {
    result.value = null
    error.value = ''
    errorDetail.value = ''
  }

  const scheduleParse = (): void => {
    if (disposed) {
      return
    }
    if (JSON.stringify(form) === lastInput) {
      cancelScheduledParse()
      return
    }
    queued = true
    if (timer !== undefined || parsing.value) {
      return
    }
    // Keep the first deadline; resetting it on each edit would debounce instead of throttle.
    timer = setTimeout(() => {
      timer = undefined
      void runParse()
    }, AUTO_PARSE_INTERVAL)
  }

  const runParse = async (): Promise<void> => {
    if (disposed || parsing.value) {
      return
    }
    cancelScheduledParse()
    const input = { ...form, options: readOptions(form.options) }
    lastInput = JSON.stringify(form)
    error.value = ''
    errorDetail.value = ''

    // Only the selected mode's source is parsed, and its annotation tracks travel with it.
    const content = input[SOURCE_CONTENT_KEYS[input.mode]]
    const hasAnnotationTracks = input.mode === 'lrc' || input.mode === 'qrc' || input.mode === 'yrc' || input.mode === 'lyricify'
    const translations = input.mode === 'yrc' ? input.yrcTranslations : input.translations
    const romans = input.mode === 'yrc' ? input.yrcRomans : input.romans
    if (!content.trim()) {
      resetResult()
      return
    }

    parsing.value = true
    try {
      await nextTick()
      if (disposed) {
        return
      }
      const start = performance.now()
      const automaticFormat = input.mode === 'auto' ? detectFormat(content) : undefined
      const lyricifyOptions = {
        ...input.options.parse.lyricify,
        profile: input.options.parse.lyricify.profile === 'auto' ? undefined : input.options.parse.lyricify.profile,
      }
      const automaticOptions =
        automaticFormat === 'lyricify'
          ? lyricifyOptions
          : automaticFormat === 'qrc' || automaticFormat === 'yrc'
            ? input.options.parse[automaticFormat]
            : input.options.parse.lrc
      const parsed =
        input.mode === 'lrc'
          ? parseLrc(
              {
                original: input.lrcContent,
                translations: translations.trim() ? translations : undefined,
                romans: romans.trim() ? romans : undefined,
              },
              input.options.parse.lrc,
            )
          : input.mode === 'qrc'
            ? parseQrc(
                {
                  original: input.qrcContent,
                  translations: translations.trim() ? translations : undefined,
                  romans: romans.trim() ? romans : undefined,
                },
                input.options.parse.qrc,
              )
            : input.mode === 'yrc'
              ? parseYrc(
                  {
                    original: input.yrcContent,
                    translations: translations.trim() ? translations : undefined,
                    romans: romans.trim() ? romans : undefined,
                  },
                  input.options.parse.yrc,
                )
              : input.mode === 'krc'
                ? parseKrc(input.krcContent)
                : input.mode === 'kwrc'
                  ? parseKwrc(input.kwrcContent)
                  : input.mode === 'ttml'
                    ? parseTtml(input.ttmlContent, { language: input.options.parse.ttml.language.trim() || undefined })
                    : input.mode === 'spl'
                      ? parseSpl(input.splContent)
                      : input.mode === 'lyricify'
                        ? parseLyricify(
                            {
                              original: input.lyricifyContent,
                              translations: translations.trim() ? translations : undefined,
                              romans: romans.trim() ? romans : undefined,
                            },
                            lyricifyOptions,
                          )
                        : parse(input.autoContent, { ...automaticOptions, language: input.options.parse.ttml.language.trim() || undefined })
      if (!parsed) {
        result.value = null
        error.value = 'error.unrecognized'
        return
      }
      // An explicit mode must name the format when the source itself belongs to another one.
      if (input.mode !== 'auto' && parsed.lyric.status !== EnrichedLyricStatus.VALID) {
        const detected = detectFormat(content)
        if (detected && detected !== input.mode) {
          resetResult()
          error.value = FORMAT_HINT[detected]
          return
        }
      }
      // Restart from the parsed model so disabling a transform also removes its derived changes.
      let lyric = parsed.lyric
      const { credits, filters, agents, instrumental, emphasis, extract, brackets, spaces } = input.options.transforms
      // Fix the music-information candidate before credit removal can expose another first line.
      if (filters.enabled && filters.musicInfo) {
        lyric = removeNonLyricLines(lyric, { ...filters, categories: [] })
      }
      if (credits.enabled) {
        lyric = extractCredits(lyric, credits)
      }
      if (filters.enabled) {
        lyric = removeNonLyricLines(lyric, { ...filters, musicInfo: undefined })
      }
      if (agents.enabled) {
        lyric = extractAgents(lyric, agents)
      }
      if (extract.enabled) {
        lyric = extractBackgroundLines(lyric, extract)
      }
      if (brackets.enabled) {
        lyric = stripBackgroundBrackets(lyric)
      }
      if (spaces.enabled) {
        lyric = insertSpacesInLines(lyric, spaces)
      }
      if (instrumental.enabled) {
        lyric = insertInstrumentalLines(lyric, instrumental)
      }
      if (emphasis.enabled) {
        lyric = deriveWordEmphasis(lyric, emphasis)
      }
      const diagnostics = lyric === parsed.lyric ? parsed.diagnostics : validateEnrichedLyric(lyric)
      let encodedBytes: number | null = null
      let encodingError = ''
      try {
        encodedBytes = encodeEnrichedLyric(lyric).byteLength
      } catch (cause) {
        // Encoding failure must not hide the invalid model that the user is inspecting.
        encodingError = cause instanceof Error ? cause.message : String(cause)
      }
      result.value = {
        lyric,
        diagnostics,
        elapsed: performance.now() - start,
        inputBytes: encoder.encode(content + (hasAnnotationTracks ? translations + romans : '')).byteLength,
        encodedBytes,
        encodingError,
        options: input.options,
      }
    } catch (cause) {
      result.value = null
      error.value = 'error.unexpected'
      errorDetail.value = cause instanceof Error ? cause.message : String(cause)
    } finally {
      parsing.value = false
      if (queued) {
        scheduleParse()
      }
    }
  }

  watch(
    form,
    () => {
      try {
        const { options, ...input } = form
        const overrides = getOptionOverrides(options)
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...input, ...(overrides ? { options: overrides } : {}) }))
        storageAvailable.value = true
      } catch {
        storageAvailable.value = false
      }
      scheduleParse()
    },
    { deep: true, immediate: true },
  )

  onScopeDispose(() => {
    disposed = true
    cancelScheduledParse()
  })

  return { form, result, parsing, error, errorDetail, storageAvailable }
}
