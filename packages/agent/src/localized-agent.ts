import { runGenieAgent, type RunGenieAgentOptions } from './agent.js';
import {
  buildRewriteInstruction,
  highValueWarning,
  preservesFacts,
  violatesLanguage,
} from './language-guard.js';
import { resolveConversationLanguage, type ConversationLanguage } from './language.js';
import { sanitizeText } from './safety.js';
import type { AgentChatResult, ConversationMessage, ToolTraceEntry } from './types.js';

// Replies about these are never machine-rewritten, so their wording cannot drift.
const SAFETY_TOOLS = new Set(['preview_order', 'place_order', 'cancel_order']);
const SAFETY_TEXT = /allerg|एलर्जी/i;

async function repairLanguage(
  options: RunGenieAgentOptions,
  text: string,
  language: ConversationLanguage,
  traces: ToolTraceEntry[],
): Promise<string> {
  if (!violatesLanguage(text, language)) return text;
  if (SAFETY_TEXT.test(text) || traces.some((t) => SAFETY_TOOLS.has(t.toolName))) return text;

  try {
    const response = await options.gemini.generate({
      model: options.model,
      systemInstruction: buildRewriteInstruction(language),
      contents: [{ role: 'user', parts: [{ text }] }],
      functionDeclarations: [],
      signal: options.signal,
    });
    const rewritten = sanitizeText(response.text.trim(), [
      ...(options.secretsToMask ?? []),
      options.bearerToken,
    ]);
    const usable =
      rewritten.length > 0 &&
      !violatesLanguage(rewritten, language) &&
      preservesFacts(text, rewritten);
    return usable ? rewritten : text;
  } catch {
    // A failed rewrite must never lose an otherwise valid reply.
    return text;
  }
}

/**
 * Runs the Genie agent, then enforces the selected reply language on the final text
 * before it is stored and sent. Tool execution and confirmation guards are unchanged.
 */
export async function runLocalizedGenieAgent(
  options: RunGenieAgentOptions,
): Promise<AgentChatResult> {
  const store = options.conversationStore;
  let history: ConversationMessage[] = [];
  let finalText: string | null = null;

  const result = await runGenieAgent({
    ...options,
    conversationStore: {
      createOrLoad: async (userId, conversationId) => {
        const loaded = await store.createOrLoad(userId, conversationId);
        history = loaded.messages;
        return loaded;
      },
      saveTurn: async (turn) => {
        const language = resolveConversationLanguage(
          history,
          options.message,
          options.preferredLanguage,
        );
        let text = await repairLanguage(options, turn.assistantMessage, language, turn.toolTraces);
        let pending = turn.pendingConfirmation;
        const previewed = turn.toolTraces.some(
          (t) => t.toolName === 'preview_order' && t.status === 'success',
        );
        // The agent only recognises English high-value wording. Add the warning ourselves
        // so it is always shown, in the selected language, before it counts as shown.
        if (
          previewed &&
          pending.requiresHighValue &&
          !pending.highValueWarned &&
          pending.totalInr !== null
        ) {
          text = `${text}\n\n${highValueWarning(language, pending.totalInr, options.highValueThresholdInr)}`;
          pending = { ...pending, highValueWarned: true };
        }
        finalText = text;
        await store.saveTurn({ ...turn, assistantMessage: text, pendingConfirmation: pending });
      },
      list: (userId, page, limit) => store.list(userId, page, limit),
      getById: (userId, id) => store.getById(userId, id),
      delete: (userId, id) => store.delete(userId, id),
    },
    ...(options.onEvent
      ? {
          onEvent: (event) => {
            options.onEvent!(
              event.type === 'done' && finalText !== null
                ? { ...event, message: finalText }
                : event,
            );
          },
        }
      : {}),
  });

  return { ...result, message: finalText ?? result.message };
}
