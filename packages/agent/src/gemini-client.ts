import {
  GoogleGenAI,
  type Content,
  type FunctionCall,
  type FunctionDeclaration,
  type Part,
} from '@google/genai';
import { AgentError, type TokenUsage } from './types.js';

export interface GeminiGenerateRequest {
  model: string;
  systemInstruction: string;
  contents: Content[];
  functionDeclarations: FunctionDeclaration[];
  onTextDelta?: (delta: string) => void;
  signal?: AbortSignal;
}

export interface GeminiGenerateResponse {
  text: string;
  functionCalls: FunctionCall[];
  modelContent: Content | null;
  tokenUsage?: TokenUsage;
}

export interface GeminiGenerator {
  generate(request: GeminiGenerateRequest): Promise<GeminiGenerateResponse>;
}

export function createGeminiGenerator(apiKey: string): GeminiGenerator {
  if (!apiKey || apiKey.trim().length === 0) {
    throw new AgentError(
      500,
      'GEMINI_NOT_CONFIGURED',
      'GEMINI_API_KEY is not configured on the server.',
    );
  }

  const ai = new GoogleGenAI({ apiKey });

  return {
    async generate(request: GeminiGenerateRequest): Promise<GeminiGenerateResponse> {
      try {
        const config = {
          systemInstruction: request.systemInstruction,
          temperature: 0.2,
          ...(request.functionDeclarations.length > 0
            ? {
                tools: [{ functionDeclarations: request.functionDeclarations }],
              }
            : {}),
          ...(request.signal ? { abortSignal: request.signal } : {}),
        };

        // Use true streaming from @google/genai when a delta listener is supplied.
        if (request.onTextDelta) {
          const stream = await ai.models.generateContentStream({
            model: request.model,
            contents: request.contents,
            config,
          });

          const collectedParts: Part[] = [];
          const functionCalls: FunctionCall[] = [];
          let fullText = '';
          let tokenUsage: TokenUsage | undefined;

          for await (const chunk of stream) {
            if (request.signal?.aborted) {
              throw new AgentError(499, 'REQUEST_CANCELLED', 'Streaming request was cancelled.');
            }
            if (chunk.usageMetadata) {
              tokenUsage = {
                promptTokens: chunk.usageMetadata.promptTokenCount ?? 0,
                candidateTokens: chunk.usageMetadata.candidatesTokenCount ?? 0,
                totalTokens: chunk.usageMetadata.totalTokenCount ?? 0,
              };
            }
            const chunkCalls = chunk.functionCalls ?? [];
            for (const fc of chunkCalls) {
              functionCalls.push(fc);
            }
            const candidateParts = chunk.candidates?.[0]?.content?.parts ?? [];
            for (const part of candidateParts) {
              collectedParts.push(part);
              if (
                typeof part.text === 'string' &&
                part.text.length > 0 &&
                chunkCalls.length === 0
              ) {
                fullText += part.text;
                request.onTextDelta(part.text);
              }
            }
          }

          return {
            text: fullText,
            functionCalls,
            modelContent:
              collectedParts.length > 0 ? { role: 'model', parts: collectedParts } : null,
            tokenUsage,
          };
        }

        const response = await ai.models.generateContent({
          model: request.model,
          contents: request.contents,
          config,
        });

        const candidate = response.candidates?.[0];
        const modelContent = candidate?.content ?? null;
        const functionCalls = response.functionCalls ?? [];
        const text = response.text ?? '';
        const tokenUsage: TokenUsage | undefined = response.usageMetadata
          ? {
              promptTokens: response.usageMetadata.promptTokenCount ?? 0,
              candidateTokens: response.usageMetadata.candidatesTokenCount ?? 0,
              totalTokens: response.usageMetadata.totalTokenCount ?? 0,
            }
          : undefined;

        return {
          text,
          functionCalls,
          modelContent,
          tokenUsage,
        };
      } catch (error) {
        if (error instanceof AgentError) {
          throw error;
        }
        const message = error instanceof Error ? error.message : 'unknown error';
        console.error('Gemini API request failed:', message);
        if (/\b429\b|RESOURCE_EXHAUSTED|rate[\s-]?limit/i.test(message)) {
          throw new AgentError(
            429,
            'GEMINI_RATE_LIMITED',
            'The AI assistant is temporarily rate-limited by the upstream model quota. Please retry in a minute.',
          );
        }
        throw new AgentError(
          502,
          'GEMINI_API_FAILED',
          'The AI assistant encountered an upstream model error. Please try again.',
        );
      }
    },
  };
}
