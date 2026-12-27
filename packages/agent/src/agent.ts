import type { Content, Part } from '@google/genai';
import { RESTAURANT_ID_PATTERN } from '@twiggy/shared';
import type { ConversationStore } from './conversation-store.js';
import type { GeminiGenerator } from './gemini-client.js';
import { resolveConversationLanguage, type ConversationLanguage } from './language.js';
import { buildGenieSystemInstruction } from './prompt.js';
import {
  isExplicitHighValueConfirmation,
  isExplicitOrderConfirmation,
  redactSensitiveRecord,
  sanitizePreviewOrderArgs,
  sanitizeText,
  summarizeToolResult,
} from './safety.js';
import { mapMcpToolsToGeminiDeclarations } from './schema-mapper.js';
import {
  AgentError,
  type AgentChatResult,
  type AgentStreamEvent,
  type AgentUserProfile,
  type McpClientAdapter,
  type PendingConfirmationState,
  type PendingConfirmationSummary,
  type ToolTraceEntry,
} from './types.js';

export interface RunGenieAgentOptions {
  message: string;
  conversationId?: string;
  userProfile: AgentUserProfile;
  bearerToken: string;
  model: string;
  maxIterations: number;
  highValueThresholdInr: number;
  gemini: GeminiGenerator;
  mcpClient: McpClientAdapter;
  conversationStore: ConversationStore;
  preferredLanguage?: ConversationLanguage;
  secretsToMask?: readonly string[];
  onEvent?: (event: AgentStreamEvent) => void;
  signal?: AbortSignal;
}

function isPendingConfirmationActive(state: PendingConfirmationState): boolean {
  return Boolean(
    state.confirmationId && (!state.expiresAt || state.expiresAt.getTime() > Date.now()),
  );
}

function buildPendingSummary(state: PendingConfirmationState): PendingConfirmationSummary | null {
  if (!isPendingConfirmationActive(state)) return null;
  return {
    required: true,
    requiresHighValue: state.requiresHighValue,
    totalInr: state.totalInr,
    expiresAt: state.expiresAt ? state.expiresAt.toISOString() : null,
  };
}

function historyToContents(
  history: ReadonlyArray<{ role: 'user' | 'assistant'; content: string }>,
  currentMessage: string,
): Content[] {
  const contents: Content[] = history.slice(-20).map((msg) => ({
    role: msg.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: msg.content }],
  }));
  contents.push({
    role: 'user',
    parts: [{ text: currentMessage }],
  });
  return contents;
}

function sanitizeToolPayloadForModel(
  toolName: string,
  structured: Record<string, unknown> | null,
  text: string,
  secretsToMask: readonly string[],
): Record<string, unknown> {
  if (structured) {
    // Mask raw confirmationId when sending preview back to the model so it cannot
    // leak tokens prematurely; server injects the bound preview ID on explicit confirm.
    const sanitized =
      toolName === 'preview_order' ? redactSensitiveRecord(structured, secretsToMask) : structured;
    return redactSensitiveRecord(sanitized, secretsToMask);
  }
  return { text: sanitizeText(text, secretsToMask) };
}

export async function runGenieAgent(options: RunGenieAgentOptions): Promise<AgentChatResult> {
  const secretsToMask = [...(options.secretsToMask ?? []), options.bearerToken];
  const conversation = await options.conversationStore.createOrLoad(
    options.userProfile.userId,
    options.conversationId,
  );

  // Clone pending confirmation state so we can update it safely across tool calls.
  let pending: PendingConfirmationState = { ...conversation.pendingConfirmation };
  let pendingExpired = false;
  if (pending.confirmationId) {
    secretsToMask.push(pending.confirmationId);
    if (pending.expiresAt && pending.expiresAt.getTime() <= Date.now()) {
      pendingExpired = true;
      pending = {
        confirmationId: null,
        totalInr: null,
        requiresHighValue: false,
        highValueWarned: false,
        expiresAt: null,
      };
    }
  }

  const toolTraces: ToolTraceEntry[] = [];
  let finalMessage = '';
  let toolSequence = 0;
  let promptTokens = 0;
  let candidateTokens = 0;
  let totalTokens = 0;
  let sawTokenUsage = false;

  const emit = (event: AgentStreamEvent): void => {
    if (options.onEvent) {
      options.onEvent(event);
    }
  };

  try {
    emit({ type: 'start', conversationId: conversation.id });
    const discoveredTools = await options.mcpClient.listTools();
    const allowlist = new Set(discoveredTools.map((t) => t.name));
    const functionDeclarations = mapMcpToolsToGeminiDeclarations(discoveredTools);

    const contents = historyToContents(conversation.messages, options.message);
    const responseLanguage = resolveConversationLanguage(
      conversation.messages,
      options.message,
      options.preferredLanguage,
    );
    const languageLocked = Boolean(options.preferredLanguage);
    let iterations = 0;

    while (iterations < options.maxIterations) {
      if (options.signal?.aborted) {
        throw new AgentError(499, 'REQUEST_CANCELLED', 'Request was cancelled by client.');
      }
      iterations++;
      const systemInstruction = buildGenieSystemInstruction(
        options.userProfile,
        pending,
        options.highValueThresholdInr,
        responseLanguage,
        languageLocked,
      );

      let streamedText = '';
      const response = await options.gemini.generate({
        model: options.model,
        systemInstruction,
        contents,
        functionDeclarations,
        signal: options.signal,
        ...(options.onEvent
          ? {
              onTextDelta: (rawDelta: string) => {
                const safeDelta = sanitizeText(rawDelta, secretsToMask);
                if (safeDelta.length > 0) {
                  streamedText += safeDelta;
                  emit({ type: 'text_delta', delta: safeDelta });
                }
              },
            }
          : {}),
      });

      if (response.tokenUsage) {
        sawTokenUsage = true;
        promptTokens += response.tokenUsage.promptTokens;
        candidateTokens += response.tokenUsage.candidateTokens;
        totalTokens += response.tokenUsage.totalTokens;
      }

      if (response.functionCalls.length === 0) {
        finalMessage = sanitizeText(response.text.trim(), secretsToMask);
        if (!finalMessage) {
          finalMessage =
            streamedText.trim() ||
            (responseLanguage === 'hi'
              ? 'मैं आपके फ़ूड ऑर्डर में कैसे मदद कर सकता हूँ?'
              : responseLanguage === 'hinglish'
                ? 'Main aapke food order mein kaise help karoon?'
                : 'How can I help with your food order?');
          if (options.onEvent && streamedText.length === 0) {
            emit({ type: 'text_delta', delta: finalMessage });
          }
        }
        break;
      }

      // Preserve the model's exact turn content (including any thought parts).
      contents.push(
        response.modelContent ?? {
          role: 'model',
          parts: response.functionCalls.map((fc) => ({ functionCall: fc })),
        },
      );

      const functionResponseParts: Part[] = [];

      for (const call of response.functionCalls) {
        if (options.signal?.aborted) {
          throw new AgentError(499, 'REQUEST_CANCELLED', 'Request was cancelled by client.');
        }
        const toolName = call.name ?? '';
        const incomingArgs =
          call.args && typeof call.args === 'object'
            ? { ...call.args }
            : ({} as Record<string, unknown>);
        const rawArgs =
          toolName === 'preview_order'
            ? sanitizePreviewOrderArgs(incomingArgs, options.userProfile, options.message).args
            : incomingArgs;
        const order = ++toolSequence;
        const toolCallId = `tool-${order}`;
        const safeInput = redactSensitiveRecord(rawArgs, secretsToMask);
        const startedAt = Date.now();

        emit({
          type: 'tool_start',
          id: toolCallId,
          toolName,
          inputSummary: safeInput,
          order,
        });

        const recordError = (errorCode: string, message: string) => {
          const durationMs = Date.now() - startedAt;
          const summary = sanitizeText(`[${errorCode}] ${message}`.slice(0, 280), secretsToMask);
          toolTraces.push({
            toolName,
            inputSummary: safeInput,
            status: 'error',
            errorCode,
            resultSummary: summary,
            durationMs,
          });
          emit({
            type: 'tool_end',
            id: toolCallId,
            toolName,
            status: 'error',
            errorCode,
            resultSummary: summary,
            durationMs,
            order,
          });
          functionResponseParts.push({
            functionResponse: {
              name: toolName,
              response: { error: { code: errorCode, message } },
            },
          });
        };

        // Allowlist enforcement: never execute arbitrary tool names returned by the model.
        if (!allowlist.has(toolName)) {
          recordError(
            'TOOL_NOT_ALLOWED',
            `Tool "${toolName}" is not available on the authenticated MCP server.`,
          );
          continue;
        }

        // Reject invalid restaurant IDs before invoking MCP so the model recovers cleanly
        // by calling search_restaurants instead of sending names or guessed IDs.
        if (toolName === 'get_menu') {
          const restaurantId =
            typeof rawArgs.restaurantId === 'string' ? rawArgs.restaurantId.trim() : '';
          if (!RESTAURANT_ID_PATTERN.test(restaurantId)) {
            recordError(
              'INVALID_RESTAURANT_ID',
              'Restaurant ID must match the exact R001-R120 format returned by search_restaurants. Call search_restaurants first and pass the exact id returned — never pass a restaurant name or guess an ID.',
            );
            continue;
          }
          rawArgs.restaurantId = restaurantId;
        }

        // Reuse an unexpired pending confirmation instead of issuing a redundant preview_order
        // when the user is explicitly confirming the order.
        if (
          toolName === 'preview_order' &&
          isExplicitOrderConfirmation(options.message) &&
          isPendingConfirmationActive(pending)
        ) {
          const durationMs = Date.now() - startedAt;
          const summary = sanitizeText(
            `Reused existing valid order preview (total ₹${pending.totalInr ?? 'unknown'}, original ETA preserved).`,
            secretsToMask,
          );
          toolTraces.push({
            toolName,
            inputSummary: safeInput,
            status: 'success',
            resultSummary: summary,
            durationMs,
          });
          emit({
            type: 'tool_end',
            id: toolCallId,
            toolName,
            status: 'success',
            resultSummary: summary,
            durationMs,
            order,
          });
          const reusedResponse: Record<string, unknown> = {
            status: 'reused',
            reusedExistingPreview: true,
            requiresExtraConfirmation: pending.requiresHighValue,
            expiresAt: pending.expiresAt ? pending.expiresAt.toISOString() : null,
            note: 'An unexpired order preview already exists for this cart. Its original total and ETA are preserved. Do not call preview_order again; call place_order directly.',
          };
          if (pending.totalInr !== null) {
            reusedResponse.pricing = { totalInr: pending.totalInr };
          }
          functionResponseParts.push({
            functionResponse: {
              name: toolName,
              response: reusedResponse,
            },
          });
          continue;
        }

        // Deterministic confirmation guardrails enforced OUTSIDE the LLM.
        if (toolName === 'place_order') {
          if (!isExplicitOrderConfirmation(options.message)) {
            recordError(
              'CONFIRMATION_REQUIRED',
              'Explicit user confirmation is required in the current message before placing an order. Present the order preview summary and ask the user to confirm.',
            );
            continue;
          }

          if (!pending.confirmationId) {
            recordError(
              pendingExpired ? 'CONFIRMATION_EXPIRED' : 'PREVIEW_REQUIRED',
              pendingExpired
                ? 'The order preview confirmation has expired. Call preview_order again and ask the user to confirm.'
                : 'No active order preview confirmation exists. Call preview_order first and ask the user to confirm.',
            );
            continue;
          }

          if (pending.expiresAt && pending.expiresAt.getTime() <= Date.now()) {
            pendingExpired = true;
            pending = {
              confirmationId: null,
              totalInr: null,
              requiresHighValue: false,
              highValueWarned: false,
              expiresAt: null,
            };
            recordError(
              'CONFIRMATION_EXPIRED',
              'The order preview confirmation has expired. Call preview_order again and ask the user to confirm.',
            );
            continue;
          }

          if (pending.requiresHighValue) {
            const allowedHighValue = isExplicitHighValueConfirmation(
              options.message,
              pending.highValueWarned,
              pending.totalInr,
            );
            if (!allowedHighValue) {
              pending.highValueWarned = true;
              recordError(
                'HIGH_VALUE_CONFIRMATION_REQUIRED',
                `This order totals ₹${pending.totalInr ?? 'above threshold'} (exceeds ₹${options.highValueThresholdInr}). Inform the user of the exact total and ask for additional explicit confirmation before placing.`,
              );
              continue;
            }
            rawArgs.confirmHighValue = true;
          }

          // Bind strictly to the server-recorded preview confirmation ID so the LLM never fabricates it.
          rawArgs.confirmationId = pending.confirmationId;
        }

        const mcpResult = await options.mcpClient.callTool(toolName, rawArgs);
        const durationMs = Date.now() - startedAt;

        // Track confirmation state transitions from authoritative MCP tool responses.
        if (!mcpResult.isError) {
          if (toolName === 'add_to_cart') {
            // Cart modified -> invalidate any previously stored preview confirmation.
            pending = {
              confirmationId: null,
              totalInr: null,
              requiresHighValue: false,
              highValueWarned: false,
              expiresAt: null,
            };
          } else if (toolName === 'preview_order' && mcpResult.structuredContent) {
            const sc = mcpResult.structuredContent;
            const confirmationId = typeof sc.confirmationId === 'string' ? sc.confirmationId : null;
            const pricing = sc.pricing as { totalInr?: number } | undefined;
            const requiresHighValue = Boolean(sc.requiresExtraConfirmation);
            const expiresAt = typeof sc.expiresAt === 'string' ? new Date(sc.expiresAt) : null;

            if (confirmationId) {
              secretsToMask.push(confirmationId);
            }
            pendingExpired = false;
            pending = {
              confirmationId,
              totalInr: typeof pricing?.totalInr === 'number' ? pricing.totalInr : null,
              requiresHighValue,
              // Only mark warned AFTER the assistant presents the high-value warning to the user.
              highValueWarned: false,
              expiresAt,
            };
          } else if (toolName === 'place_order') {
            pending = {
              confirmationId: null,
              totalInr: null,
              requiresHighValue: false,
              highValueWarned: false,
              expiresAt: null,
            };
          }
        }

        const { summary, errorCode } = summarizeToolResult(
          toolName,
          mcpResult.isError,
          mcpResult.structuredContent,
          mcpResult.text,
          secretsToMask,
        );

        toolTraces.push({
          toolName,
          inputSummary: safeInput,
          status: mcpResult.isError ? 'error' : 'success',
          resultSummary: summary,
          durationMs,
          ...(errorCode ? { errorCode } : {}),
        });

        emit({
          type: 'tool_end',
          id: toolCallId,
          toolName,
          status: mcpResult.isError ? 'error' : 'success',
          resultSummary: summary,
          durationMs,
          ...(errorCode ? { errorCode } : {}),
          order,
        });

        functionResponseParts.push({
          functionResponse: {
            name: toolName,
            response: sanitizeToolPayloadForModel(
              toolName,
              mcpResult.structuredContent,
              mcpResult.text,
              secretsToMask,
            ),
          },
        });
      }

      contents.push({
        role: 'user',
        parts: functionResponseParts,
      });
    }

    if (!finalMessage) {
      throw new AgentError(
        502,
        'MAX_ITERATIONS_EXCEEDED',
        `The assistant reached the maximum tool-calling limit (${options.maxIterations} iterations) without completing a response.`,
      );
    }

    // If a high-value preview was shown in this turn, mark that the user has now been warned.
    const assistantWarnedHighValue =
      pending.requiresHighValue &&
      (pending.highValueWarned ||
        /2,?000|high[\s-]?value|additional|extra confirmation/i.test(finalMessage));
    pending.highValueWarned = assistantWarnedHighValue;

    const sanitizedUserMessage = sanitizeText(options.message, secretsToMask);
    const titleIfUnset = conversation.title ? undefined : sanitizedUserMessage.slice(0, 80);

    await options.conversationStore.saveTurn({
      conversationId: conversation.id,
      userId: options.userProfile.userId,
      titleIfUnset,
      userMessage: sanitizedUserMessage,
      assistantMessage: finalMessage,
      toolTraces,
      pendingConfirmation: pending,
    });

    const finalResult: AgentChatResult = {
      conversationId: conversation.id,
      message: finalMessage,
      toolTraces,
      pendingConfirmation: buildPendingSummary(pending),
      ...(sawTokenUsage
        ? {
            tokenUsage: {
              promptTokens,
              candidateTokens,
              totalTokens,
            },
          }
        : {}),
    };

    emit({
      type: 'done',
      ...finalResult,
    });

    return finalResult;
  } catch (error) {
    const code = error instanceof AgentError ? error.code : 'INTERNAL_SERVER_ERROR';
    const message =
      error instanceof AgentError
        ? error.message
        : 'An unexpected error occurred while processing your request.';
    emit({ type: 'error', code, message });
    throw error;
  } finally {
    await options.mcpClient.close();
  }
}
