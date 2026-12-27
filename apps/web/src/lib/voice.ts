export type VoiceRecognitionLang = 'en-IN' | 'hi-IN';
export type VoiceLanguageMode = 'en' | 'hi' | 'hinglish';

export const DEFAULT_VOICE_RECOGNITION_LANG: VoiceRecognitionLang = 'en-IN';
export const DEFAULT_VOICE_LANGUAGE_MODE: VoiceLanguageMode = 'en';
export const DEFAULT_AUTO_SPEAK = false;

export interface VoiceLanguageOption {
  readonly mode: VoiceLanguageMode;
  readonly label: string;
  readonly fullName: string;
  readonly recognitionLang: VoiceRecognitionLang;
  readonly responseStyle: string;
  readonly title: string;
}

/**
 * Three supported voice modes:
 * - English (`en`): `en-IN` recognition, English replies.
 * - Hindi (`hi`): `hi-IN` recognition, Devanagari Hindi replies.
 * - Hinglish (`hinglish`): defaults to `en-IN` recognition (browsers do not provide a
 *   universally supported Hinglish locale; `en-IN` often produces Roman-script mixed
 *   output more reliably than `hi-IN`, though accuracy varies by browser/device),
 *   Roman-script Hinglish replies.
 */
export const VOICE_LANGUAGE_OPTIONS: readonly VoiceLanguageOption[] = [
  {
    mode: 'en',
    label: 'EN',
    fullName: 'English',
    recognitionLang: 'en-IN',
    responseStyle: 'English',
    title: 'English mode (en-IN speech recognition, English responses)',
  },
  {
    mode: 'hi',
    label: 'HI',
    fullName: 'Hindi',
    recognitionLang: 'hi-IN',
    responseStyle: 'Hindi (Devanagari)',
    title: 'Hindi mode (hi-IN speech recognition, Devanagari Hindi responses)',
  },
  {
    mode: 'hinglish',
    label: 'HINGLISH',
    fullName: 'Hinglish',
    recognitionLang: 'en-IN',
    responseStyle: 'Roman Hinglish',
    title:
      'Hinglish mode (uses en-IN best-effort recognition since no standard Hinglish locale exists; Roman-script Hinglish responses)',
  },
];

export function getVoiceModeConfig(mode: VoiceLanguageMode): VoiceLanguageOption {
  return VOICE_LANGUAGE_OPTIONS.find((opt) => opt.mode === mode) ?? VOICE_LANGUAGE_OPTIONS[0]!;
}

export function getRecognitionLangForMode(mode: VoiceLanguageMode): VoiceRecognitionLang {
  return getVoiceModeConfig(mode).recognitionLang;
}

export interface SpeechRecognitionResultLike {
  readonly isFinal: boolean;
  readonly length: number;
  [index: number]: { readonly transcript: string } | undefined;
}

export interface SpeechRecognitionEventLike {
  readonly resultIndex: number;
  readonly results: {
    readonly length: number;
    [index: number]: SpeechRecognitionResultLike | undefined;
  };
}

export interface SpeechRecognitionErrorEventLike {
  readonly error: string;
  readonly message?: string;
}

export interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

export interface SpeechSynthesisVoiceLike {
  readonly name: string;
  readonly lang: string;
  readonly default?: boolean;
}

export interface SpeechSynthesisUtteranceLike {
  text: string;
  lang: string;
  rate: number;
  pitch: number;
  voice: SpeechSynthesisVoiceLike | null;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
}

export interface SpeechSynthesisLike {
  speaking?: boolean;
  pending?: boolean;
  getVoices(): SpeechSynthesisVoiceLike[];
  speak(utterance: SpeechSynthesisUtteranceLike): void;
  cancel(): void;
}

export type SpeechSynthesisUtteranceConstructor = new (
  text: string,
) => SpeechSynthesisUtteranceLike;

export interface BrowserSpeechEnv {
  SpeechRecognition?: SpeechRecognitionConstructor;
  webkitSpeechRecognition?: SpeechRecognitionConstructor;
  speechSynthesis?: SpeechSynthesisLike;
  SpeechSynthesisUtterance?: SpeechSynthesisUtteranceConstructor;
}

function getDefaultWindow(): BrowserSpeechEnv | undefined {
  if (typeof window === 'undefined') return undefined;
  return window as unknown as BrowserSpeechEnv;
}

export function getSpeechRecognitionConstructor(
  win: BrowserSpeechEnv | undefined = getDefaultWindow(),
): SpeechRecognitionConstructor | null {
  if (!win) return null;
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

export function isSpeechRecognitionSupported(
  win: BrowserSpeechEnv | undefined = getDefaultWindow(),
): boolean {
  return getSpeechRecognitionConstructor(win) !== null;
}

export function isSpeechSynthesisSupported(
  win: BrowserSpeechEnv | undefined = getDefaultWindow(),
): boolean {
  if (!win) return false;
  return Boolean(win.speechSynthesis && win.SpeechSynthesisUtterance);
}

export function formatSpeechErrorMessage(errorCode: string): string {
  switch (errorCode) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone permission was denied. Allow microphone access in your browser settings, or continue typing.';
    case 'audio-capture':
      return 'No microphone was found. Check your audio input device, or continue typing.';
    case 'no-speech':
      return 'No speech was detected. Please try speaking again or type your message.';
    case 'network':
      return 'Speech recognition had a network error. Please try again or type your message.';
    case 'aborted':
      return '';
    default:
      return 'Voice input could not complete. Please try again or type your message.';
  }
}

/**
 * Combines existing chat input with recognized speech without dropping or translating words.
 */
export function appendTranscriptToInput(existingInput: string, transcript: string): string {
  const cleanTranscript = transcript.trim();
  if (!cleanTranscript) return existingInput;
  const trimmedExisting = existingInput.trimEnd();
  if (!trimmedExisting) return cleanTranscript;
  return `${trimmedExisting} ${cleanTranscript}`;
}

const DEVANAGARI_SCRIPT_PATTERN = /[\u0900-\u097F]/;

const HINGLISH_SPEECH_PATTERN =
  /\b(mujhe|mera|meri|mere|aap|aapka|aapke|aapki|koi|kuch|kya|chahiye|dikhao|dikha|batao|bata|btao|haan|haanji|nahi|nahin|nhi|mat|kar\s+do|kar\s+diya|kar\s+doon|kardo|krdo|karna|hai|hain|raha|rahi|theek|achha|accha|acha|badhiya|wala|wali|wale|mein|isme|usme|lekin|aur|rupaye|moongfali|pyaaz|lehsun|teekha|andar|bina|zaroor|bilkul|dekhte|dekho|sochne|sahi|pakka|chalo|sirf|bas|phir|fir|abhi|pehle|ruko|kitna|kitne|sasta|mehnga|zyada|jyada|thoda|thodi|hatao|hata|badlo|badal|jodo|jod|ho\s+gaya|mil\s+raha|khula|khule|band|yaar|bhai|samajh|shukriya|dhanyawad|namaste)\b/i;

export function detectSpeechLanguage(text: string): VoiceRecognitionLang {
  if (DEVANAGARI_SCRIPT_PATTERN.test(text) || HINGLISH_SPEECH_PATTERN.test(text)) {
    return 'hi-IN';
  }
  return 'en-IN';
}

export function selectPreferredVoice(
  voices: readonly SpeechSynthesisVoiceLike[],
  preferredLang: VoiceRecognitionLang,
): SpeechSynthesisVoiceLike | null {
  if (voices.length === 0) return null;

  const lower = (lang: string) => lang.toLowerCase();
  const candidates =
    preferredLang === 'hi-IN'
      ? [
          (v: SpeechSynthesisVoiceLike) => lower(v.lang) === 'hi-in',
          (v: SpeechSynthesisVoiceLike) => lower(v.lang).startsWith('hi'),
          (v: SpeechSynthesisVoiceLike) => lower(v.lang) === 'en-in',
          (v: SpeechSynthesisVoiceLike) => lower(v.lang).startsWith('en'),
        ]
      : [
          (v: SpeechSynthesisVoiceLike) => lower(v.lang) === 'en-in',
          (v: SpeechSynthesisVoiceLike) => lower(v.lang).startsWith('en'),
          (v: SpeechSynthesisVoiceLike) => lower(v.lang).startsWith('hi'),
        ];

  for (const matcher of candidates) {
    const found = voices.find(matcher);
    if (found) return found;
  }

  return voices.find((v) => v.default) ?? voices[0] ?? null;
}

/**
 * Cleans assistant Markdown for natural Text-to-Speech playback:
 * - Removes Markdown syntax (`**`, `*`, `` ` ``, bullets, headers) and emojis.
 * - Strips catalog/order IDs (`R009`, `D0218`, long CUIDs) so they aren't spelled awkwardly.
 * - Converts `₹439` to `439 rupees` while preserving restaurant/dish names, prices, and statuses.
 */
export function formatAssistantTextForSpeech(rawMarkdown: string): string {
  let text = rawMarkdown.replace(/\r\n?/g, '\n');

  // Remove Markdown formatting tokens first so ID patterns match consistently.
  text = text
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/(^|\s)_([^_\n]+)_(\s|$)/g, '$1$2$3')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*[-*]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '');
  // Remove parenthetical ID hints like "(ID: R009)", "(R009)", "(D0218)"
  text = text.replace(/\(\s*(?:id\s*:\s*)?(?:R\d{3}|D\d{4})\s*\)/gi, '');
  // Remove Order ID lines/values (e.g. "Order ID: cmy5sslrp0007utyojr1gxraq")
  text = text.replace(/\border\s+id\s*:\s*[a-z0-9_-]+\b/gi, '');
  // Remove standalone restaurant/dish IDs and long CUIDs
  text = text.replace(/\b(?:R\d{3}|D\d{4})\b/g, '');
  text = text.replace(/\bc[a-z0-9]{18,}\b/gi, '');
  // Pronounce INR currency symbol naturally
  text = text.replace(/₹\s*(\d[\d,]*(?:\.\d+)?)/g, '$1 rupees');
  // Clean up leftover empty punctuation and extra whitespace
  text = text
    .replace(/\(\s*\)/g, '')
    .replace(/\s*[-—–|]\s*\n/g, '. ')
    .replace(/\n+/g, '. ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/\.{2,}/g, '.')
    .replace(/\s{2,}/g, ' ')
    .trim();

  return text;
}

export interface VoiceInputSession {
  stop: () => void;
  abort: () => void;
}

export interface StartVoiceInputOptions {
  lang: VoiceRecognitionLang;
  onInterim?: (transcript: string) => void;
  onFinal: (transcript: string) => void;
  onError: (message: string, rawCode: string) => void;
  onStateChange: (listening: boolean) => void;
  win?: BrowserSpeechEnv;
}

/**
 * Starts a single browser SpeechRecognition session.
 * Never submits messages or triggers order actions — callers insert transcripts into the editable input.
 */
export function startVoiceInputSession(options: StartVoiceInputOptions): VoiceInputSession | null {
  const Ctor = getSpeechRecognitionConstructor(options.win);
  if (!Ctor) {
    options.onError(
      'Voice input is not supported in this browser. Try Chrome or Edge, or continue typing.',
      'unsupported',
    );
    options.onStateChange(false);
    return null;
  }

  let recognition: SpeechRecognitionLike;
  try {
    recognition = new Ctor();
  } catch {
    options.onError('Could not initialize microphone input. Please continue typing.', 'init-error');
    options.onStateChange(false);
    return null;
  }

  recognition.lang = options.lang;
  recognition.continuous = false;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;

  let active = true;
  const finish = () => {
    if (!active) return;
    active = false;
    options.onStateChange(false);
  };

  recognition.onstart = () => {
    options.onStateChange(true);
  };

  recognition.onresult = (event) => {
    let interim = '';
    let finalText = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const result = event.results[i];
      const transcript = result?.[0]?.transcript ?? '';
      if (!transcript) continue;
      if (result?.isFinal) {
        finalText = appendTranscriptToInput(finalText, transcript);
      } else {
        interim = appendTranscriptToInput(interim, transcript);
      }
    }
    if (interim && options.onInterim) {
      options.onInterim(interim);
    }
    if (finalText) {
      options.onFinal(finalText);
    }
  };

  recognition.onerror = (event) => {
    const friendly = formatSpeechErrorMessage(event.error);
    if (friendly) {
      options.onError(friendly, event.error);
    }
    finish();
  };

  recognition.onend = () => {
    finish();
  };

  try {
    recognition.start();
  } catch {
    options.onError(
      'Microphone could not start. Check permissions or continue typing.',
      'start-error',
    );
    finish();
    return null;
  }

  return {
    stop: () => {
      try {
        recognition.stop();
      } catch {
        // Ignore already-stopped recognition errors.
      }
      finish();
    },
    abort: () => {
      try {
        recognition.abort();
      } catch {
        // Ignore already-aborted recognition errors.
      }
      finish();
    },
  };
}

export interface SpeakTextOptions {
  text: string;
  onStart?: () => void;
  onEnd?: () => void;
  onError?: (message: string) => void;
  win?: BrowserSpeechEnv;
}

export interface SpeechPlaybackController {
  speak(options: {
    messageId: string;
    text: string;
    preferredLang?: VoiceRecognitionLang;
    startTimeoutMs?: number;
    onStart?: () => void;
    onEnd?: () => void;
    onError?: (message: string) => void;
  }): boolean;
  stop(): void;
  getActiveMessageId(): string | null;
}

export const DEFAULT_SPEECH_START_TIMEOUT_MS = 2500;

/**
 * Manages browser SpeechSynthesis playback with:
 * - Immediate active state once `speak()` is accepted (doesn't rely solely on `utterance.onstart`).
 * - Monotonic generation guard so stale `onstart`/`onend`/`onerror` callbacks from an earlier
 *   utterance can never clobber a newer utterance or surface spurious errors after `cancel()`.
 * - Start watchdog timer so the UI cannot stay stuck on "Stop" if playback silently never starts.
 */
export function createSpeechPlaybackController(
  winProvider: () => BrowserSpeechEnv | undefined = getDefaultWindow,
): SpeechPlaybackController {
  let generation = 0;
  let activeMessageId: string | null = null;
  let watchdogTimer: ReturnType<typeof setTimeout> | null = null;

  const clearWatchdog = () => {
    if (watchdogTimer !== null) {
      clearTimeout(watchdogTimer);
      watchdogTimer = null;
    }
  };

  const cancelSynthesis = (win: BrowserSpeechEnv | undefined) => {
    if (!win?.speechSynthesis) return;
    try {
      win.speechSynthesis.cancel();
    } catch {
      // Ignore speechSynthesis cancel errors.
    }
  };

  const stop = () => {
    generation++;
    clearWatchdog();
    activeMessageId = null;
    cancelSynthesis(winProvider());
  };

  const speak: SpeechPlaybackController['speak'] = (options) => {
    const win = winProvider();
    if (!win?.speechSynthesis || !win.SpeechSynthesisUtterance) {
      stop();
      options.onError?.('Voice playback is not supported in this browser.');
      return false;
    }

    const cleaned = formatAssistantTextForSpeech(options.text);
    if (!cleaned) {
      stop();
      return false;
    }

    // Invalidate any previous utterance and cancel it BEFORE registering the new one.
    const token = ++generation;
    clearWatchdog();
    cancelSynthesis(win);

    const preferredLang = options.preferredLang ?? detectSpeechLanguage(cleaned);
    const utterance = new win.SpeechSynthesisUtterance(cleaned);
    utterance.lang = preferredLang;
    utterance.rate = 1;
    utterance.pitch = 1;

    try {
      const voice = selectPreferredVoice(win.speechSynthesis.getVoices(), preferredLang);
      if (voice) {
        utterance.voice = voice;
      }
    } catch {
      // Proceed with browser default voice.
    }

    let settled = false;
    const isCurrent = () => token === generation && !settled;
    const finish = () => {
      if (!isCurrent()) return;
      settled = true;
      clearWatchdog();
      activeMessageId = null;
      options.onEnd?.();
    };

    utterance.onstart = () => {
      if (!isCurrent()) return;
      // Playback genuinely began; disable watchdog so long responses are never cut off.
      clearWatchdog();
    };

    utterance.onend = () => {
      finish();
    };

    utterance.onerror = () => {
      if (!isCurrent()) return;
      options.onError?.('Could not play voice response.');
      finish();
    };

    try {
      win.speechSynthesis.speak(utterance);
      activeMessageId = options.messageId;
      options.onStart?.();

      const timeoutMs = options.startTimeoutMs ?? DEFAULT_SPEECH_START_TIMEOUT_MS;
      if (timeoutMs > 0) {
        watchdogTimer = setTimeout(() => {
          if (!isCurrent()) return;
          const synth = win.speechSynthesis;
          const isActive = Boolean(synth?.speaking || synth?.pending);
          if (!isActive) {
            options.onError?.('Voice playback could not start in this browser.');
            cancelSynthesis(win);
            finish();
          } else {
            watchdogTimer = null;
          }
        }, timeoutMs);
      }

      return true;
    } catch {
      options.onError?.('Could not play voice response.');
      settled = true;
      clearWatchdog();
      activeMessageId = null;
      options.onEnd?.();
      return false;
    }
  };

  return {
    speak,
    stop,
    getActiveMessageId: () => activeMessageId,
  };
}

export function stopSpeaking(win: BrowserSpeechEnv | undefined = getDefaultWindow()): void {
  if (!win?.speechSynthesis) return;
  try {
    win.speechSynthesis.cancel();
  } catch {
    // Ignore speechSynthesis cancel errors.
  }
}

/**
 * Convenience single-utterance wrapper around `createSpeechPlaybackController`.
 * Returns `true` if playback was initiated, `false` if unsupported or empty.
 */
export function speakAssistantText(options: SpeakTextOptions): boolean {
  const controller = createSpeechPlaybackController(() => options.win ?? getDefaultWindow());
  return controller.speak({
    messageId: 'default',
    text: options.text,
    onStart: options.onStart,
    onEnd: options.onEnd,
    onError: options.onError,
  });
}
