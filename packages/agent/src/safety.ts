const NEGATION_OR_HESITATION_PATTERN =
  /\b(no|not|don'?t|do\s+not|never|maybe|later|wait|hold\s+on|let\s+me\s+think|not\s+sure|cancel|stop|skip|yet|but|what\s+is|show\s+me|check|looks\s+good|sounds\s+good|hmm|perhaps|might|nahi|nahin|nhi|mat|abhi|baad\s+mein|ruko|ruk|dekhte|soch|sochne|shayad|lekin|magar|par\s+(?:abhi|mat|nahi|nahin|baad)|rehne\s+do|hata\s+do|hatado|dikhao|batao|kitna|kitne|kitni|lag\s+raha|lag\s+rahi|lag\s+rahe|kya|karna\s+hai|karein|karoon)\b|(?:नहीं|नही|मत|अभी|बाद\s+में|रुको|रुक|देखते|सोचने|सोच|शायद|लेकिन|मगर|पर\s+(?:अभी|मत|नहीं|नही|बाद)|रहने\s+दो|हटा\s+दो|हटादो|कैंसिल|दिखाओ|बताओ|कितना|कितने|कितनी|लग\s+रहा|लग\s+रही|लग\s+रहे|क्या|करना\s+है|करें|करूँ|करूं)/i;

const EXPLICIT_CONFIRMATION_PATTERN =
  /\b(yes|yeah|yep|confirm|confirmed|place\s+(?:the|my)?\s*order|go\s+ahead(?:\s+and\s+(?:order|place|confirm))?|proceed(?:\s+with\s+(?:the|my)?\s*order)?|order\s+(?:it|now)|buy\s+it|submit\s+(?:the|my)?\s*order|haan|haanji|hanji|pakka|bilkul|order\s+(?:place|confirm)\s+kar\s*(?:do|dena|dijiye)|order\s+kar\s*(?:do|dena|dijiye)|confirm\s+kar\s*(?:do|dena|dijiye)|mangwa\s*(?:do|lo|dijiye)|aage\s+badho)\b|(?<![\u0900-\u097F])(?:हाँ|हां|हाँजी|हांजी|पक्का|बिलकुल|बिल्कुल)(?![\u0900-\u097F])|ऑर्डर\s+(?:प्लेस|कन्फर्म|कनफर्म|कॅन्फर्म)\s+कर\s*(?:दो|देना|दीजिए)|ऑर्डर\s+कर\s*(?:दो|देना|दीजिए)|(?:कन्फर्म|कनफर्म)\s+कर\s*(?:दो|देना|दीजिए)|मंगवा\s*(?:दो|लो|दीजिए)|आगे\s+बढ़ो/i;

const STRONG_CONFIRM_ACTION_PATTERN =
  /\b(confirm|confirmed|place\s+(?:the|my)?\s*order|go\s+ahead\s+and\s+(?:order|place|confirm)|proceed\s+with\s+(?:the|my)?\s*order|yes[,!\s]+(?:place|confirm|order|go\s+ahead|proceed)|order\s+(?:it|now)|submit\s+(?:the|my)?\s*order|order\s+(?:place|confirm)\s+kar\s*(?:do|dena|dijiye)|order\s+kar\s*(?:do|dena|dijiye)|confirm\s+kar\s*(?:do|dena|dijiye)|mangwa\s*(?:do|lo|dijiye)|(?:haan|haanji|hanji|pakka|bilkul)[,!\s]+(?:order\s+)?(?:place|confirm|kar\s*do|mangwa|aage\s+badho))\b|ऑर्डर\s+(?:प्लेस|कन्फर्म|कनफर्म|कॅन्फर्म)\s+कर\s*(?:दो|देना|दीजिए)|ऑर्डर\s+कर\s*(?:दो|देना|दीजिए)|(?:कन्फर्म|कनफर्म)\s+कर\s*(?:दो|देना|दीजिए)|मंगवा\s*(?:दो|लो|दीजिए)|(?:हाँ|हां|हाँजी|हांजी|पक्का|बिलकुल|बिल्कुल)[,!\s]+(?:ऑर्डर\s+)?(?:प्लेस|कन्फर्म|कनफर्म|कर\s*दो|मंगवा|आगे\s+बढ़ो)/i;

const HIGH_VALUE_REFERENCE_PATTERN =
  /\b(yes|confirm|approved?|accept|agree|understand|high[\s-]?value|above|over|₹|rs\.?|inr|2,?000|total|amount|place\s+(?:the|my)?\s*order|go\s+ahead|proceed|haan|haanji|hanji|pakka|bilkul|wala|rupay|rupaye|zyada|jyada|upar|uppar|order|mangwa|kar\s*(?:do|dena|dijiye))\b|(?:हाँ|हां|हाँजी|हांजी|पक्का|बिलकुल|बिल्कुल|वाला|रुपये|रुपए|ज़्यादा|ज्यादा|ऊपर|ऑर्डर|कन्फर्म|कनफर्म|मंगवा|कर\s*(?:दो|देना|दीजिए))/i;

const CURRENCY_PREFIX_PATTERN = /(?:₹|\brs\.?|\binr)\s*$/i;
const LABELED_LAT_PATTERN = /\b(?:lat|latitude)\s*[:=]?\s*(-?\d{1,2}(?:\.\d+)?)\b/i;
const LABELED_LNG_PATTERN = /\b(?:lng|lon|long|longitude)\s*[:=]?\s*(-?\d{1,3}(?:\.\d+)?)\b/i;
const UNLABELED_COORD_PAIR_PATTERN =
  /(?<![\d.])(-?\d{1,2}\.\d{2,})\s*,\s*(-?\d{1,3}\.\d{2,})(?!\d|\.)/g;

export interface DeliveryCoordinates {
  deliveryLat: number;
  deliveryLng: number;
}

export function isValidCoordinates(lat: unknown, lng: unknown): lat is number {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

/**
 * Extracts explicit delivery coordinates supplied by the user in their current message.
 * Requires either explicit lat/lng labels or a decimal coordinate pair outside currency contexts.
 */
export function extractExplicitCoordinatesFromMessage(message: string): DeliveryCoordinates | null {
  const latMatch = LABELED_LAT_PATTERN.exec(message);
  const lngMatch = LABELED_LNG_PATTERN.exec(message);
  if (latMatch?.[1] !== undefined && lngMatch?.[1] !== undefined) {
    const lat = Number.parseFloat(latMatch[1]);
    const lng = Number.parseFloat(lngMatch[1]);
    if (isValidCoordinates(lat, lng)) {
      return { deliveryLat: lat, deliveryLng: lng };
    }
    return null;
  }

  UNLABELED_COORD_PAIR_PATTERN.lastIndex = 0;
  let pairMatch: RegExpExecArray | null;
  while ((pairMatch = UNLABELED_COORD_PAIR_PATTERN.exec(message)) !== null) {
    const prefix = message.slice(Math.max(0, pairMatch.index - 8), pairMatch.index);
    if (CURRENCY_PREFIX_PATTERN.test(prefix)) {
      continue;
    }
    const lat = Number.parseFloat(pairMatch[1]!);
    const lng = Number.parseFloat(pairMatch[2]!);
    if (isValidCoordinates(lat, lng)) {
      return { deliveryLat: lat, deliveryLng: lng };
    }
  }

  return null;
}

/**
 * Prevents hallucinated delivery coordinates on preview_order tool calls.
 * - Accepts valid coordinates explicitly supplied in the user's current message.
 * - Otherwise preserves valid authenticated profile coordinates when coordinates are provided.
 * - Otherwise removes deliveryLat and deliveryLng so the backend uses its documented fallback.
 */
export function sanitizePreviewOrderArgs(
  rawArgs: Record<string, unknown>,
  profile: { deliveryLat: number | null; deliveryLng: number | null },
  userMessage: string,
): {
  args: Record<string, unknown>;
  coordinatesAction: 'none' | 'stripped' | 'profile' | 'explicit';
} {
  const args: Record<string, unknown> = { ...rawArgs };
  const hasModelCoords =
    (args.deliveryLat !== undefined && args.deliveryLat !== null) ||
    (args.deliveryLng !== undefined && args.deliveryLng !== null);

  const explicitCoords = extractExplicitCoordinatesFromMessage(userMessage);
  if (explicitCoords) {
    args.deliveryLat = explicitCoords.deliveryLat;
    args.deliveryLng = explicitCoords.deliveryLng;
    return { args, coordinatesAction: 'explicit' };
  }

  if (isValidCoordinates(profile.deliveryLat, profile.deliveryLng)) {
    if (hasModelCoords) {
      args.deliveryLat = profile.deliveryLat;
      args.deliveryLng = profile.deliveryLng;
      return { args, coordinatesAction: 'profile' };
    }
    delete args.deliveryLat;
    delete args.deliveryLng;
    return { args, coordinatesAction: 'none' };
  }

  delete args.deliveryLat;
  delete args.deliveryLng;
  return { args, coordinatesAction: hasModelCoords ? 'stripped' : 'none' };
}

const JWT_PATTERN = /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g;
const GOOGLE_API_KEY_PATTERN = /AIza[0-9A-Za-z_-]{20,}/g;
const BEARER_PATTERN = /Bearer\s+[A-Za-z0-9._-]+/gi;

const SENSITIVE_KEYS = new Set([
  'confirmationId',
  'confirmation_id',
  'token',
  'authorization',
  'Authorization',
  'apiKey',
  'api_key',
  'GEMINI_API_KEY',
  'JWT_SECRET',
  'password',
  'passwordHash',
]);

/**
 * Deterministic guard verifying the user's latest message expresses explicit
 * intent to place an order (never treats "looks good", "maybe", or questions
 * as confirmation).
 */
export function isExplicitOrderConfirmation(message: string): boolean {
  const normalized = message.trim();
  if (normalized.length === 0) return false;
  if (normalized.includes('?')) return false;
  if (NEGATION_OR_HESITATION_PATTERN.test(normalized)) return false;
  if (STRONG_CONFIRM_ACTION_PATTERN.test(normalized)) return true;
  return EXPLICIT_CONFIRMATION_PATTERN.test(normalized) && normalized.length <= 40;
}

/**
 * Requires explicit confirmation AFTER the user has been warned about a
 * high-value total exceeding ₹2,000 (or explicitly citing the amount/high-value).
 */
export function isExplicitHighValueConfirmation(
  message: string,
  highValueWarned: boolean,
  expectedTotalInr: number | null,
): boolean {
  if (!isExplicitOrderConfirmation(message)) return false;
  if (!highValueWarned) return false;

  const normalized = message.trim();
  if (expectedTotalInr !== null && normalized.includes(String(expectedTotalInr))) {
    return true;
  }
  return HIGH_VALUE_REFERENCE_PATTERN.test(normalized);
}

export function sanitizeText(input: string, secretsToMask: readonly string[] = []): string {
  let out = input
    .replace(BEARER_PATTERN, 'Bearer [REDACTED]')
    .replace(JWT_PATTERN, '[REDACTED_JWT]')
    .replace(GOOGLE_API_KEY_PATTERN, '[REDACTED_API_KEY]');

  for (const secret of secretsToMask) {
    if (secret && secret.length >= 6) {
      out = out.split(secret).join('[REDACTED]');
    }
  }
  return out;
}

export function redactSensitiveRecord(
  value: Record<string, unknown>,
  secretsToMask: readonly string[] = [],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (SENSITIVE_KEYS.has(key)) {
      out[key] = '[REDACTED]';
    } else if (typeof entry === 'string') {
      out[key] = sanitizeText(entry, secretsToMask);
    } else if (Array.isArray(entry)) {
      out[key] = entry.map((item) =>
        typeof item === 'string'
          ? sanitizeText(item, secretsToMask)
          : item && typeof item === 'object'
            ? redactSensitiveRecord(item as Record<string, unknown>, secretsToMask)
            : item,
      );
    } else if (entry && typeof entry === 'object') {
      out[key] = redactSensitiveRecord(entry as Record<string, unknown>, secretsToMask);
    } else {
      out[key] = entry;
    }
  }
  return out;
}

export function summarizeToolResult(
  toolName: string,
  isError: boolean,
  structured: Record<string, unknown> | null,
  fallbackText: string,
  secretsToMask: readonly string[] = [],
): { summary: string; errorCode?: string } {
  if (isError) {
    const errObj = structured?.error as { code?: string; message?: string } | undefined;
    const errorCode = errObj?.code ?? 'TOOL_ERROR';
    const message = errObj?.message ?? fallbackText;
    return {
      errorCode,
      summary: sanitizeText(`[${errorCode}] ${message}`.slice(0, 280), secretsToMask),
    };
  }

  if (toolName === 'search_restaurants' && structured) {
    const pagination = structured.pagination as { total?: number } | undefined;
    const items = structured.items as unknown[] | undefined;
    return {
      summary: `Found ${pagination?.total ?? items?.length ?? 0} matching restaurant(s) (showing ${items?.length ?? 0}).`,
    };
  }

  if (toolName === 'get_menu' && structured) {
    const r = structured.restaurant as { id?: string; name?: string; isOpen?: boolean } | undefined;
    const items = structured.items as unknown[] | undefined;
    return {
      summary: `Loaded ${items?.length ?? 0} profile-compatible dish(es) from ${r?.name ?? r?.id ?? 'restaurant'} (${r?.isOpen ? 'OPEN' : 'CLOSED'}).`,
    };
  }

  if ((toolName === 'add_to_cart' || toolName === 'view_cart') && structured) {
    const itemCount = structured.itemCount as number | undefined;
    const totalInr = structured.totalInr as number | undefined;
    return {
      summary: `Cart has ${itemCount ?? 0} item(s), total ₹${totalInr ?? 0}.`,
    };
  }

  if (toolName === 'preview_order' && structured) {
    const pricing = structured.pricing as { totalInr?: number } | undefined;
    const eta = structured.eta as { estimatedMinutes?: number } | undefined;
    const highValue = Boolean(structured.requiresExtraConfirmation);
    // Intentionally omit raw confirmationId from traces!
    return {
      summary: `Order preview ready: total ₹${pricing?.totalInr ?? 0}, ETA ~${eta?.estimatedMinutes ?? 'N/A'} min${highValue ? ' (extra high-value confirmation required)' : ''}.`,
    };
  }

  if (
    (toolName === 'place_order' || toolName === 'track_order' || toolName === 'cancel_order') &&
    structured
  ) {
    const id = structured.id as string | undefined;
    const status = structured.status as string | undefined;
    const totalInr = structured.totalInr as number | undefined;
    return {
      summary: `Order ${id ?? ''} status: ${status ?? 'UNKNOWN'}${totalInr !== undefined ? ` (₹${totalInr})` : ''}.`,
    };
  }

  return {
    summary: sanitizeText(fallbackText.slice(0, 240), secretsToMask),
  };
}
