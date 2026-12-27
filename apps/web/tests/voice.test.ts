import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  appendTranscriptToInput,
  createSpeechPlaybackController,
  DEFAULT_AUTO_SPEAK,
  DEFAULT_VOICE_LANGUAGE_MODE,
  DEFAULT_VOICE_RECOGNITION_LANG,
  detectSpeechLanguage,
  formatAssistantTextForSpeech,
  formatSpeechErrorMessage,
  getRecognitionLangForMode,
  getVoiceModeConfig,
  isSpeechRecognitionSupported,
  isSpeechSynthesisSupported,
  selectPreferredVoice,
  speakAssistantText,
  startVoiceInputSession,
  stopSpeaking,
  VOICE_LANGUAGE_OPTIONS,
  type BrowserSpeechEnv,
  type SpeechRecognitionErrorEventLike,
  type SpeechRecognitionEventLike,
  type SpeechRecognitionLike,
  type SpeechSynthesisUtteranceLike,
} from '@/lib/voice';

function createMockRecognitionEnv() {
  let latestInstance: MockRecognition | null = null;

  class MockRecognition implements SpeechRecognitionLike {
    lang = '';
    continuous = false;
    interimResults = false;
    maxAlternatives = 1;
    onstart: (() => void) | null = null;
    onend: (() => void) | null = null;
    onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null = null;
    onresult: ((event: SpeechRecognitionEventLike) => void) | null = null;
    start = vi.fn(() => {
      this.onstart?.();
    });
    stop = vi.fn(() => {
      this.onend?.();
    });
    abort = vi.fn(() => {
      this.onend?.();
    });

    constructor() {
      // eslint-disable-next-line @typescript-eslint/no-this-alias
      latestInstance = this;
    }
  }

  return {
    env: { SpeechRecognition: MockRecognition } as BrowserSpeechEnv,
    getInstance: () => latestInstance,
  };
}

function createMockSynthesisEnv(
  voices = [
    { name: 'English India', lang: 'en-IN', default: true },
    { name: 'Hindi India', lang: 'hi-IN' },
  ],
  options: { autoFireOnStart?: boolean; markSpeaking?: boolean } = {},
) {
  const spoken: SpeechSynthesisUtteranceLike[] = [];
  const cancel = vi.fn(() => {
    synth.speaking = false;
    synth.pending = false;
  });

  class MockUtterance implements SpeechSynthesisUtteranceLike {
    text: string;
    lang = '';
    rate = 1;
    pitch = 1;
    voice = null;
    onstart: (() => void) | null = null;
    onend: (() => void) | null = null;
    onerror: (() => void) | null = null;

    constructor(text: string) {
      this.text = text;
    }
  }

  const synth = {
    speaking: false,
    pending: false,
    getVoices: () => voices,
    speak: vi.fn((u: SpeechSynthesisUtteranceLike) => {
      spoken.push(u);
      if (options.markSpeaking) {
        synth.speaking = true;
      }
      if (options.autoFireOnStart ?? true) {
        u.onstart?.();
      }
    }),
    cancel,
  };

  const env: BrowserSpeechEnv = {
    speechSynthesis: synth,
    SpeechSynthesisUtterance: MockUtterance,
  };

  return { env, synth, spoken, cancel };
}

describe('Voice ordering defaults & browser capability detection (mocked)', () => {
  it('keeps voice output disabled by default and defaults recognition to en-IN for English + Hinglish', () => {
    expect(DEFAULT_AUTO_SPEAK).toBe(false);
    expect(DEFAULT_VOICE_RECOGNITION_LANG).toBe('en-IN');
  });

  it('detects standard, webkit-prefixed, and unsupported browser environments', () => {
    const standard = createMockRecognitionEnv();
    expect(isSpeechRecognitionSupported(standard.env)).toBe(true);

    const webkitOnly: BrowserSpeechEnv = {
      webkitSpeechRecognition: standard.env.SpeechRecognition,
    };
    expect(isSpeechRecognitionSupported(webkitOnly)).toBe(true);

    expect(isSpeechRecognitionSupported({})).toBe(false);
    expect(isSpeechRecognitionSupported(undefined)).toBe(false);

    const synth = createMockSynthesisEnv();
    expect(isSpeechSynthesisSupported(synth.env)).toBe(true);
    expect(isSpeechSynthesisSupported({})).toBe(false);
    expect(isSpeechSynthesisSupported(undefined)).toBe(false);
  });
});

describe('Voice input lifecycle, editing, errors & safety (mocked SpeechRecognition)', () => {
  it('captures recognized English and Hinglish speech for review/editing without auto-sending', () => {
    const { env, getInstance } = createMockRecognitionEnv();
    const stateChanges: boolean[] = [];
    const interims: string[] = [];
    let draftInput = '';

    const session = startVoiceInputSession({
      lang: 'en-IN',
      win: env,
      onInterim: (t) => interims.push(t),
      onFinal: (t) => {
        draftInput = appendTranscriptToInput(draftInput, t);
      },
      onError: () => {
        throw new Error('Unexpected voice error');
      },
      onStateChange: (listening) => stateChanges.push(listening),
    });

    expect(session).not.toBeNull();
    const instance = getInstance()!;
    expect(instance.lang).toBe('en-IN');
    expect(instance.interimResults).toBe(true);
    expect(instance.continuous).toBe(false);
    expect(stateChanges).toEqual([true]);

    // Simulate interim then final Hinglish speech result.
    instance.onresult?.({
      resultIndex: 0,
      results: {
        length: 1,
        0: { isFinal: false, length: 1, 0: { transcript: 'Mujhe pizza' } },
      },
    });
    expect(interims).toEqual(['Mujhe pizza']);

    instance.onresult?.({
      resultIndex: 0,
      results: {
        length: 1,
        0: { isFinal: true, length: 1, 0: { transcript: 'Mujhe pizza order karna hai' } },
      },
    });
    expect(draftInput).toBe('Mujhe pizza order karna hai');

    // User can edit or append more recognized text before sending.
    draftInput = appendTranscriptToInput(draftInput, 'cheese mat dalna');
    expect(draftInput).toBe('Mujhe pizza order karna hai cheese mat dalna');

    session?.stop();
    expect(instance.stop).toHaveBeenCalledTimes(1);
    expect(stateChanges).toEqual([true, false]);
  });

  it('handles permission denial, microphone missing, no-speech, and network errors gracefully', () => {
    const codes = ['not-allowed', 'service-not-allowed', 'audio-capture', 'no-speech', 'network'];
    for (const code of codes) {
      const msg = formatSpeechErrorMessage(code);
      expect(msg.length).toBeGreaterThan(10);
      expect(msg.toLowerCase()).not.toContain('confirm');
    }
    expect(formatSpeechErrorMessage('aborted')).toBe('');

    const { env, getInstance } = createMockRecognitionEnv();
    const errors: Array<{ message: string; code: string }> = [];
    const finals: string[] = [];
    const states: boolean[] = [];

    startVoiceInputSession({
      lang: 'hi-IN',
      win: env,
      onFinal: (t) => finals.push(t),
      onError: (message, code) => errors.push({ message, code }),
      onStateChange: (listening) => states.push(listening),
    });

    getInstance()!.onerror?.({ error: 'not-allowed' });
    expect(finals).toEqual([]);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.code).toBe('not-allowed');
    expect(errors[0]?.message).toContain('permission');
    expect(states).toEqual([true, false]);
  });

  it('reports unsupported browser cleanly without throwing', () => {
    const errors: string[] = [];
    const states: boolean[] = [];

    const session = startVoiceInputSession({
      lang: 'en-IN',
      win: {},
      onFinal: () => undefined,
      onError: (msg) => errors.push(msg),
      onStateChange: (s) => states.push(s),
    });

    expect(session).toBeNull();
    expect(errors[0]).toContain('not supported');
    expect(states).toEqual([false]);
  });
});

describe('Voice output formatting, playback & stop (mocked SpeechSynthesis)', () => {
  it('strips Markdown, raw catalog/order IDs, and formats INR cleanly without translating names', () => {
    const raw = [
      'Aapka order successfully place ho gaya hai!',
      '- **Order ID:** `cmy5sslrp0007utyojr1gxraq`',
      '- **Restaurant:** Dragon Express 9 (R009)',
      '- **Dish:** Kadai Paneer (Regular) (D0218) — ₹409',
      '- **Total:** ₹439',
    ].join('\n');

    const speech = formatAssistantTextForSpeech(raw);
    expect(speech).toContain('Dragon Express 9');
    expect(speech).toContain('Kadai Paneer (Regular)');
    expect(speech).toContain('409 rupees');
    expect(speech).toContain('439 rupees');
    expect(speech).not.toContain('**');
    expect(speech).not.toContain('`');
    expect(speech).not.toContain('R009');
    expect(speech).not.toContain('D0218');
    expect(speech).not.toContain('Order ID');
    expect(speech).not.toContain('cmy5sslrp0007utyojr1gxraq');
  });

  it('selects Indian English or Hindi/Hinglish voices when available and supports stop/cancel', () => {
    const { env, spoken, cancel } = createMockSynthesisEnv();

    expect(detectSpeechLanguage('Your order status is currently PLACED.')).toBe('en-IN');
    expect(detectSpeechLanguage('Maine aapke cart mein Kadai Paneer add kar diya hai.')).toBe(
      'hi-IN',
    );

    const hiVoice = selectPreferredVoice(env.speechSynthesis!.getVoices(), 'hi-IN');
    expect(hiVoice?.lang).toBe('hi-IN');

    const enVoice = selectPreferredVoice(env.speechSynthesis!.getVoices(), 'en-IN');
    expect(enVoice?.lang).toBe('en-IN');

    const started = vi.fn();
    const ended = vi.fn();
    const ok = speakAssistantText({
      text: 'Maine aapke cart mein **Kadai Paneer** add kar diya hai (₹439).',
      onStart: started,
      onEnd: ended,
      win: env,
    });
    expect(ok).toBe(true);
    expect(started).toHaveBeenCalledTimes(1);
    expect(spoken).toHaveLength(1);
    expect(spoken[0]?.lang).toBe('hi-IN');
    expect(spoken[0]?.voice?.lang).toBe('hi-IN');
    expect(spoken[0]?.text).not.toContain('**');
    expect(spoken[0]?.text).toContain('439 rupees');

    spoken[0]?.onend?.();
    expect(ended).toHaveBeenCalledTimes(1);

    stopSpeaking(env);
    expect(cancel).toHaveBeenCalled();
  });

  it('fails gracefully when SpeechSynthesis is unsupported', () => {
    const onError = vi.fn();
    expect(speakAssistantText({ text: 'Hello', onError, win: {} })).toBe(false);
    expect(onError).toHaveBeenCalledWith('Voice playback is not supported in this browser.');
  });
});

describe('SpeechPlaybackController lifecycle & race safety (mocked SpeechSynthesis)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('transitions Listen -> Stop immediately even when utterance.onstart does not fire', () => {
    const { env } = createMockSynthesisEnv(undefined, { autoFireOnStart: false });
    const controller = createSpeechPlaybackController(() => env);
    let activeId: string | null = null;

    const ok = controller.speak({
      messageId: 'msg-1',
      text: 'Hello, your order is ready.',
      onStart: () => {
        activeId = 'msg-1';
      },
      onEnd: () => {
        activeId = null;
      },
    });

    expect(ok).toBe(true);
    expect(activeId).toBe('msg-1');
    expect(controller.getActiveMessageId()).toBe('msg-1');
  });

  it('resets state exactly once on playback completion', () => {
    const { env, spoken } = createMockSynthesisEnv();
    const controller = createSpeechPlaybackController(() => env);
    const onEnd = vi.fn();

    controller.speak({ messageId: 'msg-1', text: 'Order placed.', onEnd });
    spoken[0]?.onend?.();
    spoken[0]?.onend?.(); // duplicate event ignored

    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(controller.getActiveMessageId()).toBeNull();
  });

  it('resets state and reports error once on playback error', () => {
    const { env, spoken } = createMockSynthesisEnv();
    const controller = createSpeechPlaybackController(() => env);
    const onError = vi.fn();
    const onEnd = vi.fn();

    controller.speak({ messageId: 'msg-1', text: 'Order placed.', onError, onEnd });
    spoken[0]?.onerror?.();
    spoken[0]?.onend?.(); // trailing onend after onerror ignored

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith('Could not play voice response.');
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(controller.getActiveMessageId()).toBeNull();
  });

  it('ignores stale callbacks from an earlier utterance when starting a second message', () => {
    const { env, spoken, cancel } = createMockSynthesisEnv();
    const controller = createSpeechPlaybackController(() => env);
    let activeId: string | null = null;
    const errors: string[] = [];

    controller.speak({
      messageId: 'msg-1',
      text: 'First message.',
      onStart: () => {
        activeId = 'msg-1';
      },
      onEnd: () => {
        activeId = null;
      },
      onError: (msg) => errors.push(`1:${msg}`),
    });
    expect(activeId).toBe('msg-1');

    // Start playing msg-2 while msg-1 is still active.
    controller.speak({
      messageId: 'msg-2',
      text: 'Second message.',
      onStart: () => {
        activeId = 'msg-2';
      },
      onEnd: () => {
        activeId = null;
      },
      onError: (msg) => errors.push(`2:${msg}`),
    });
    expect(cancel).toHaveBeenCalled();
    expect(activeId).toBe('msg-2');
    expect(controller.getActiveMessageId()).toBe('msg-2');

    // Delayed async callbacks from cancelled msg-1 MUST NOT reset msg-2 or raise errors.
    spoken[0]?.onerror?.();
    spoken[0]?.onend?.();
    expect(activeId).toBe('msg-2');
    expect(controller.getActiveMessageId()).toBe('msg-2');
    expect(errors).toEqual([]);

    // Completing msg-2 resets state cleanly.
    spoken[1]?.onend?.();
    expect(activeId).toBeNull();
    expect(controller.getActiveMessageId()).toBeNull();
  });

  it('Stop cancels playback and discards stale async callbacks', () => {
    const { env, spoken, cancel } = createMockSynthesisEnv();
    const controller = createSpeechPlaybackController(() => env);
    const onError = vi.fn();
    const onEnd = vi.fn();

    controller.speak({ messageId: 'msg-1', text: 'Playing now.', onError, onEnd });
    controller.stop();

    expect(cancel).toHaveBeenCalled();
    expect(controller.getActiveMessageId()).toBeNull();

    // Browser firing onerror/onend after cancel must be ignored.
    spoken[0]?.onerror?.();
    spoken[0]?.onend?.();
    expect(onError).not.toHaveBeenCalled();
    expect(onEnd).not.toHaveBeenCalled();
  });

  it('does not stay stuck on Stop if playback silently never starts', () => {
    vi.useFakeTimers();
    const { env, cancel } = createMockSynthesisEnv(undefined, {
      autoFireOnStart: false,
      markSpeaking: false,
    });
    const controller = createSpeechPlaybackController(() => env);
    const onError = vi.fn();
    const onEnd = vi.fn();

    controller.speak({
      messageId: 'msg-stuck',
      text: 'Silent browser test.',
      startTimeoutMs: 500,
      onError,
      onEnd,
    });
    expect(controller.getActiveMessageId()).toBe('msg-stuck');

    vi.advanceTimersByTime(500);
    expect(cancel).toHaveBeenCalledTimes(2); // initial cancel + watchdog cancel
    expect(controller.getActiveMessageId()).toBeNull();
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith('Voice playback could not start in this browser.');
  });

  it('keeps long playback active when utterance.onstart fires before the watchdog', () => {
    vi.useFakeTimers();
    const { env, spoken } = createMockSynthesisEnv(undefined, {
      autoFireOnStart: true,
      markSpeaking: true,
    });
    const controller = createSpeechPlaybackController(() => env);
    const onError = vi.fn();
    const onEnd = vi.fn();

    controller.speak({
      messageId: 'msg-long',
      text: 'A very long assistant response.',
      startTimeoutMs: 500,
      onError,
      onEnd,
    });

    vi.advanceTimersByTime(10_000);
    expect(controller.getActiveMessageId()).toBe('msg-long');
    expect(onError).not.toHaveBeenCalled();
    expect(onEnd).not.toHaveBeenCalled();

    spoken[0]?.onend?.();
    expect(controller.getActiveMessageId()).toBeNull();
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('handles unavailable SpeechSynthesis without entering Stop state', () => {
    const controller = createSpeechPlaybackController(() => ({}));
    const onStart = vi.fn();
    const onError = vi.fn();

    const ok = controller.speak({ messageId: 'msg-1', text: 'Hello', onStart, onError });
    expect(ok).toBe(false);
    expect(onStart).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith('Voice playback is not supported in this browser.');
    expect(controller.getActiveMessageId()).toBeNull();
  });
});

describe('Three-mode voice language selector (EN / HI / HINGLISH, mocked)', () => {
  it('defines compact EN, HI, and HINGLISH options with accurate recognition locales', () => {
    expect(DEFAULT_VOICE_LANGUAGE_MODE).toBe('en');
    expect(VOICE_LANGUAGE_OPTIONS.map((o) => ({ mode: o.mode, label: o.label }))).toEqual([
      { mode: 'en', label: 'EN' },
      { mode: 'hi', label: 'HI' },
      { mode: 'hinglish', label: 'HINGLISH' },
    ]);
    expect(getRecognitionLangForMode('en')).toBe('en-IN');
    expect(getRecognitionLangForMode('hi')).toBe('hi-IN');
    expect(getRecognitionLangForMode('hinglish')).toBe('en-IN');
    expect(getVoiceModeConfig('hi').responseStyle).toContain('Devanagari');
    expect(getVoiceModeConfig('hinglish').title.toLowerCase()).toContain('no standard hinglish');
  });

  it('passes the selected mode locale to SpeechRecognition across EN -> HI -> HINGLISH', () => {
    const { env, getInstance } = createMockRecognitionEnv();
    const modes: Array<{ mode: 'en' | 'hi' | 'hinglish'; expectedLang: 'en-IN' | 'hi-IN' }> = [
      { mode: 'en', expectedLang: 'en-IN' },
      { mode: 'hi', expectedLang: 'hi-IN' },
      { mode: 'hinglish', expectedLang: 'en-IN' },
    ];

    for (const { mode, expectedLang } of modes) {
      const session = startVoiceInputSession({
        lang: getRecognitionLangForMode(mode),
        win: env,
        onFinal: () => undefined,
        onError: () => {
          throw new Error(`Unexpected error for mode ${mode}`);
        },
        onStateChange: () => undefined,
      });
      expect(getInstance()?.lang).toBe(expectedLang);
      session?.stop();
    }
  });

  it('detects Devanagari Hindi for TTS voice selection and preserves names/prices when formatting', () => {
    expect(detectSpeechLanguage('मैंने आपके कार्ट में Kadai Paneer जोड़ दिया है।')).toBe('hi-IN');

    const cleaned = formatAssistantTextForSpeech(
      'आपका ऑर्डर तैयार है!\n- **Order ID:** `cmy5sslrp0007utyojr1gxraq`\n- **रेस्टोरेंट:** Dragon Express 9 (R009)\n- **डिश:** Kadai Paneer (D0218) — ₹439',
    );
    expect(cleaned).toContain('आपका ऑर्डर तैयार है');
    expect(cleaned).toContain('Dragon Express 9');
    expect(cleaned).toContain('Kadai Paneer');
    expect(cleaned).toContain('439 rupees');
    expect(cleaned).not.toContain('R009');
    expect(cleaned).not.toContain('D0218');
    expect(cleaned).not.toContain('cmy5sslrp0007utyojr1gxraq');
    expect(cleaned).not.toContain('**');

    const { env, spoken } = createMockSynthesisEnv();
    const controller = createSpeechPlaybackController(() => env);
    controller.speak({
      messageId: 'msg-hi',
      text: 'मैंने आपका ऑर्डर देख लिया है।',
      preferredLang: 'hi-IN',
    });
    expect(spoken[0]?.lang).toBe('hi-IN');
    expect(spoken[0]?.voice?.lang).toBe('hi-IN');
  });

  it('joins consecutive speech recognition chunks with spaces and detects expanded Hinglish TTS cues', () => {
    const { env, getInstance } = createMockRecognitionEnv();
    const finals: string[] = [];
    const interims: string[] = [];

    startVoiceInputSession({
      lang: 'en-IN',
      win: env,
      onInterim: (t) => interims.push(t),
      onFinal: (t) => finals.push(t),
      onError: () => undefined,
      onStateChange: () => undefined,
    });

    getInstance()!.onresult?.({
      resultIndex: 0,
      results: {
        length: 2,
        0: { isFinal: true, length: 1, 0: { transcript: 'Mujhe' } },
        1: { isFinal: true, length: 1, 0: { transcript: 'pizza chahiye' } },
      },
    });
    expect(finals).toEqual(['Mujhe pizza chahiye']);

    getInstance()!.onresult?.({
      resultIndex: 0,
      results: {
        length: 2,
        0: { isFinal: false, length: 1, 0: { transcript: 'koi' } },
        1: { isFinal: false, length: 1, 0: { transcript: 'achha restaurant' } },
      },
    });
    expect(interims).toEqual(['koi achha restaurant']);

    expect(detectSpeechLanguage('Paneer Tikka cart mein jod diya hai.')).toBe('hi-IN');
    expect(detectSpeechLanguage('Shukriya, order ho gaya.')).toBe('hi-IN');
    expect(detectSpeechLanguage('Your order total is ₹439.')).toBe('en-IN');
  });
});
