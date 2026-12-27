import { Router, type RequestHandler } from 'express';
import { AgentError, type SpeechTranscriber } from '@twiggy/agent';
import { ApiError, asyncHandler } from '../errors.js';

// About 525 KB of audio, comfortably above a 45 second Opus or AAC recording.
const MAX_AUDIO_BASE64_LENGTH = 700_000;

const GEMINI_MIME_TYPES: Record<string, string> = {
  'audio/webm': 'audio/webm',
  'audio/ogg': 'audio/ogg',
  'audio/mp4': 'audio/m4a',
};

export function createTranscribeRouter(
  transcriberFactory: () => SpeechTranscriber,
  requireAuth: RequestHandler,
): Router {
  const router = Router();

  router.post(
    '/api/agent/transcribe',
    requireAuth,
    asyncHandler(async (req, res) => {
      const { audioBase64, mimeType } = (req.body ?? {}) as {
        audioBase64?: unknown;
        mimeType?: unknown;
      };
      const baseType = typeof mimeType === 'string' ? mimeType.split(';')[0]!.trim() : '';
      const geminiType = GEMINI_MIME_TYPES[baseType];

      if (
        !geminiType ||
        typeof audioBase64 !== 'string' ||
        audioBase64.length === 0 ||
        audioBase64.length > MAX_AUDIO_BASE64_LENGTH ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(audioBase64)
      ) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid or oversized audio recording.');
      }

      const abortController = new AbortController();
      res.on('close', () => abortController.abort());

      try {
        const text = await transcriberFactory().transcribe({
          audioBase64,
          mimeType: geminiType,
          signal: abortController.signal,
        });
        res.status(200).json({ text });
      } catch (error) {
        if (error instanceof AgentError) {
          throw new ApiError(error.statusCode, error.code, error.message);
        }
        throw error;
      }
    }),
  );

  return router;
}
