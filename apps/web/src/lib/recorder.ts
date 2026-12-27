export const MAX_RECORDING_MS = 45_000;

const MIME_CANDIDATES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
  'audio/ogg;codecs=opus',
];

export interface RecorderSession {
  /** Finish recording and transcribe. */
  stop: () => void;
  /** Discard the recording or the in-flight transcription. */
  abort: () => void;
}

export interface RecorderOptions {
  onRecording: () => void;
  onTranscribing: () => void;
  onTranscript: (text: string) => void;
  onError: (message: string) => void;
  onDone: () => void;
}

export function isRecorderSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.MediaRecorder !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia)
  );
}

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(new Error('Could not read the recording.'));
    reader.readAsDataURL(blob);
  });
}

/** Records one utterance and returns a Roman-script transcript from the server. Never sends a chat. */
export function startRecordedTranscription(options: RecorderOptions): RecorderSession {
  const request = new AbortController();
  let recorder: MediaRecorder | null = null;
  let stream: MediaStream | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let aborted = false;
  let stopRequested = false;
  let done = false;

  const release = () => {
    if (timer) clearTimeout(timer);
    stream?.getTracks().forEach((track) => track.stop());
  };
  const finish = () => {
    if (done) return;
    done = true;
    release();
    options.onDone();
  };
  const fail = (message: string) => {
    if (!aborted) options.onError(message);
    finish();
  };
  const stop = () => {
    stopRequested = true;
    if (recorder?.state === 'recording') recorder.stop();
  };

  const transcribe = async (blob: Blob) => {
    release();
    if (aborted) return finish();
    if (blob.size === 0) return fail('No speech was detected. Please try again.');
    options.onTranscribing();
    try {
      const res = await fetch('/api/agent/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ audioBase64: await toBase64(blob), mimeType: blob.type }),
        signal: request.signal,
      });
      const data = (await res.json()) as { text?: string; error?: { message?: string } };
      if (aborted) return finish();
      if (!res.ok) return fail(data.error?.message ?? 'Could not transcribe the recording.');
      if (!data.text) return fail('No speech was detected. Please try again.');
      options.onTranscript(data.text);
      finish();
    } catch {
      fail('Could not transcribe the recording. Please try again or type your message.');
    }
  };

  void (async () => {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      return fail('Microphone permission was denied or no microphone was found.');
    }
    if (aborted || stopRequested) return finish();
    try {
      const mimeType = MIME_CANDIDATES.find((type) => MediaRecorder.isTypeSupported(type));
      recorder = new MediaRecorder(stream, {
        ...(mimeType ? { mimeType } : {}),
        audioBitsPerSecond: 32_000,
      });
      const chunks: Blob[] = [];
      recorder.ondataavailable = (event) => chunks.push(event.data);
      recorder.onstop = () => {
        void transcribe(new Blob(chunks, { type: recorder?.mimeType || mimeType }));
      };
      recorder.start();
      timer = setTimeout(stop, MAX_RECORDING_MS);
      options.onRecording();
    } catch {
      fail('Could not start recording. Please type your message.');
    }
  })();

  return {
    stop,
    abort: () => {
      aborted = true;
      request.abort();
      if (recorder?.state === 'recording') recorder.stop();
      finish();
    },
  };
}
