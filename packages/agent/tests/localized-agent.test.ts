import { describe, expect, it } from 'vitest';
import type { RunGenieAgentOptions } from '../src/agent.js';
import { highValueWarning, preservesFacts, violatesLanguage } from '../src/language-guard.js';
import { runLocalizedGenieAgent } from '../src/localized-agent.js';
import { isExplicitHighValueConfirmation } from '../src/safety.js';
import { cleanTranscript } from '../src/transcribe.js';
import type { AgentStreamEvent, PendingConfirmationState } from '../src/types.js';

const EMPTY: PendingConfirmationState = {
  confirmationId: null,
  totalInr: null,
  requiresHighValue: false,
  highValueWarned: false,
  expiresAt: null,
};

function setup(replies: string[], extra: Partial<RunGenieAgentOptions> = {}) {
  const saved: string[] = [];
  const events: AgentStreamEvent[] = [];
  let calls = 0;
  const options: RunGenieAgentOptions = {
    message: 'Find me a restaurant',
    preferredLanguage: 'hinglish',
    userProfile: {
      userId: 'u1',
      email: 'u@example.com',
      name: 'U',
      diet: 'veg',
      allergens: [],
      city: 'Bengaluru',
      budgetInr: null,
      deliveryAddress: null,
      deliveryLat: null,
      deliveryLng: null,
      maxSpiceLevel: null,
    },
    bearerToken: 'test-bearer-token',
    model: 'mock',
    maxIterations: 3,
    highValueThresholdInr: 2000,
    gemini: {
      generate: async () => ({
        text: replies[calls++] ?? '',
        functionCalls: [],
        modelContent: null,
      }),
    },
    mcpClient: {
      listTools: async () => [],
      callTool: async () => ({ isError: false, text: '', structuredContent: null }),
      close: async () => {},
    },
    conversationStore: {
      createOrLoad: async () => ({
        id: 'c1',
        userId: 'u1',
        title: null,
        pendingConfirmation: { ...EMPTY },
        messages: [],
      }),
      saveTurn: async (turn) => {
        saved.push(turn.assistantMessage);
      },
      list: async () => {
        throw new Error('unused');
      },
      getById: async () => {
        throw new Error('unused');
      },
      delete: async () => {
        throw new Error('unused');
      },
    },
    onEvent: (event) => events.push(event),
    ...extra,
  };
  return { options, saved, events, calls: () => calls };
}

describe('language guard', () => {
  it('detects wrong language or script per mode', () => {
    expect(violatesLanguage('Here are some good restaurants for you.', 'hinglish')).toBe(true);
    expect(violatesLanguage('Yahan kuch acche restaurants hain aapke liye.', 'hinglish')).toBe(
      false,
    );
    expect(violatesLanguage('यहाँ कुछ अच्छे रेस्टोरेंट हैं।', 'hinglish')).toBe(true);
    expect(violatesLanguage('यहाँ कुछ अच्छे रेस्टोरेंट हैं।', 'hi')).toBe(false);
    expect(violatesLanguage('Here are some good restaurants for you.', 'hi')).toBe(true);
    expect(violatesLanguage('Here are some good restaurants for you.', 'en')).toBe(false);
  });

  it('rejects rewrites that change facts', () => {
    const original = '**Spice Garden** (R004): total ₹2,450, status PLACED';
    expect(
      preservesFacts(original, '**Spice Garden** (R004): total ₹2450 hai, status PLACED'),
    ).toBe(true);
    expect(preservesFacts(original, '**Spice Garden** (R004): total ₹2540, status PLACED')).toBe(
      false,
    );
    expect(preservesFacts(original, 'Spice Garden (R004): total ₹2450, status PLACED')).toBe(false);
  });

  it('writes high-value warnings whose suggested reply passes the confirmation guard', () => {
    for (const language of ['en', 'hi', 'hinglish'] as const) {
      const suggested = highValueWarning(language, 2450, 2000).match(/"([^"]+)"/)![1]!;
      expect(isExplicitHighValueConfirmation(suggested, true, 2450)).toBe(true);
    }
  });
});

describe('runLocalizedGenieAgent (mocked Gemini, MCP and store)', () => {
  const english = 'Here are some good restaurants for you.';
  const hinglish = 'Yahan aapke liye kuch acche restaurants hain.';

  it('stores, returns and streams the repaired reply', async () => {
    const t = setup([english, hinglish]);
    const result = await runLocalizedGenieAgent(t.options);
    expect(result.message).toBe(hinglish);
    expect(t.saved).toEqual([hinglish]);
    const done = t.events.find((e) => e.type === 'done');
    expect(done).toMatchObject({ message: hinglish });
  });

  it('makes no extra model call when the reply already matches', async () => {
    const t = setup([hinglish]);
    await runLocalizedGenieAgent(t.options);
    expect(t.calls()).toBe(1);
  });

  it('keeps the original when the rewrite is still wrong', async () => {
    const t = setup([english, english]);
    expect((await runLocalizedGenieAgent(t.options)).message).toBe(english);
  });

  it('never rewrites allergen text', async () => {
    const warning = 'This dish has a peanut allergen so it was not added.';
    const t = setup([warning]);
    expect((await runLocalizedGenieAgent(t.options)).message).toBe(warning);
    expect(t.calls()).toBe(1);
  });
});

describe('cleanTranscript', () => {
  it('normalises spacing and treats silence as empty', () => {
    expect(cleanTranscript('  mujhe   do  paneer tikka chahiye \n')).toBe(
      'mujhe do paneer tikka chahiye',
    );
    expect(cleanTranscript('[NO_SPEECH]')).toBe('');
  });
});

describe('selected language and high-value orders (mocked)', () => {
  it.each([
    ['en', 'Sure, I added it to your cart.'],
    ['hi', 'ज़रूर, मैंने इसे आपके कार्ट में डाल दिया है।'],
    ['hinglish', 'Bilkul, maine ise aapke cart mein add kar diya hai.'],
  ] as const)('keeps %s on an English-looking follow-up', async (mode, reply) => {
    let instruction = '';
    const t = setup([], {
      message: 'Paneer tikka add please',
      preferredLanguage: mode,
      gemini: {
        generate: async (req) => {
          instruction = req.systemInstruction;
          return { text: reply, functionCalls: [], modelContent: null };
        },
      },
    });
    expect((await runLocalizedGenieAgent(t.options)).message).toBe(reply);
    expect(instruction).toContain(`ACTIVE: ${mode === 'hi' ? 'HINDI' : mode.toUpperCase()}`);
  });

  it('appends a localized high-value warning after a preview and records it', async () => {
    let turn = 0;
    let warned: boolean | undefined;
    const base = setup([]).options;
    const t = setup([], {
      message: 'order preview dikhao',
      gemini: {
        generate: async () =>
          turn++ === 0
            ? { text: '', functionCalls: [{ name: 'preview_order', args: {} }], modelContent: null }
            : { text: 'Yeh aapka order preview hai.', functionCalls: [], modelContent: null },
      },
      mcpClient: {
        listTools: async () => [
          { name: 'preview_order', description: 'preview', inputSchema: { type: 'object' } },
        ],
        callTool: async () => ({
          isError: false,
          text: '',
          structuredContent: {
            confirmationId: 'confirmation-token-123456',
            pricing: { totalInr: 2450 },
            requiresExtraConfirmation: true,
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
          },
        }),
        close: async () => {},
      },
      conversationStore: {
        ...base.conversationStore,
        saveTurn: async (saved) => {
          warned = saved.pendingConfirmation.highValueWarned;
        },
      },
    });
    const result = await runLocalizedGenieAgent(t.options);
    expect(result.message).toContain('total ₹2450 hai');
    expect(warned).toBe(true);
    expect(result.toolTraces.map((x) => x.toolName)).toEqual(['preview_order']);
  });
});
