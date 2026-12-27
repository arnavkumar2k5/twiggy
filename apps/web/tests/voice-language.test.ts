import { afterEach, describe, expect, it, vi } from 'vitest';
import { startRecordedTranscription } from '../src/lib/recorder';
import { appendTranscriptToInput } from '../src/lib/voice';
import { loadVoiceMode, saveVoiceMode, speechLangForText } from '../src/lib/voice-preferences';

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

describe('voice mode persistence', () => {
  it('remembers each mode per user and allows switching', () => {
    const storage = memoryStorage();
    expect(loadVoiceMode('a', storage)).toBeNull();
    for (const mode of ['en', 'hi', 'hinglish'] as const) {
      saveVoiceMode('a', mode, storage);
      expect(loadVoiceMode('a', storage)).toBe(mode);
    }
    expect(loadVoiceMode('b', storage)).toBeNull();
  });

  it('ignores corrupt values and storage errors', () => {
    expect(loadVoiceMode('a', { getItem: () => 'fr', setItem: () => {} })).toBeNull();
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(loadVoiceMode('a', broken)).toBeNull();
    expect(() => saveVoiceMode('a', 'hi', broken)).not.toThrow();
  });
});

describe('speech synthesis language', () => {
  it('follows the script of the message', () => {
    expect(speechLangForText('आपका कुल ₹439 है')).toBe('hi-IN');
    expect(speechLangForText('Aapka total ₹439 hai')).toBe('en-IN');
    expect(speechLangForText('The band is great tonight')).toBe('en-IN');
  });
});

function fakeMicrophone() {
  const tracks = [{ stop: vi.fn() }];
  class FakeRecorder {
    static isTypeSupported = () => true;
    state = 'inactive';
    mimeType = 'audio/webm';
    ondataavailable: ((event: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    start() {
      this.state = 'recording';
    }
    stop() {
      this.state = 'inactive';
      this.ondataavailable?.({ data: new Blob(['abc']) });
      this.onstop?.();
    }
  }
  class FakeReader {
    result = 'data:audio/webm;base64,YWJj';
    onload: (() => void) | null = null;
    readAsDataURL() {
      queueMicrotask(() => this.onload?.());
    }
  }
  vi.stubGlobal('MediaRecorder', FakeRecorder);
  vi.stubGlobal('FileReader', FakeReader);
  vi.stubGlobal('navigator', {
    mediaDevices: { getUserMedia: async () => ({ getTracks: () => tracks }) },
  });
  const fetchMock = vi.fn(async () => Response.json({ text: 'mujhe veg biryani chahiye' }));
  vi.stubGlobal('fetch', fetchMock);
  return { tracks, fetchMock };
}

function record() {
  const events: string[] = [];
  let input = 'Bhai ';
  const session = startRecordedTranscription({
    onRecording: () => events.push('recording'),
    onTranscribing: () => events.push('transcribing'),
    onTranscript: (text) => {
      input = appendTranscriptToInput(input, text);
    },
    onError: (message) => events.push(message),
    onDone: () => events.push('done'),
  });
  return { session, events, input: () => input };
}

describe('recorded Hinglish input (mocked microphone and server)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('puts the transcript in the input and releases the microphone', async () => {
    const mic = fakeMicrophone();
    const run = record();
    await vi.waitFor(() => expect(run.events).toContain('recording'));
    run.session.stop();
    await vi.waitFor(() => expect(run.events).toContain('done'));
    expect(run.input()).toBe('Bhai mujhe veg biryani chahiye');
    expect(mic.tracks[0]!.stop).toHaveBeenCalled();
    expect(mic.fetchMock).toHaveBeenCalledTimes(1);
  });

  it('uploads nothing when aborted', async () => {
    const mic = fakeMicrophone();
    const run = record();
    await vi.waitFor(() => expect(run.events).toContain('recording'));
    run.session.abort();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(run.input()).toBe('Bhai ');
    expect(mic.fetchMock).not.toHaveBeenCalled();
  });
});
