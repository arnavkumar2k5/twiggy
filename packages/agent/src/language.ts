import type { ConversationMessage } from './types.js';

export type ConversationLanguage = 'en' | 'hi' | 'hinglish';

const DEVANAGARI_SCRIPT_PATTERN = /[\u0900-\u097F]/;

const EXPLICIT_ENGLISH_SWITCH_PATTERN =
  /\b(switch\s+to\s+english|reply\s+in\s+english|respond\s+in\s+english|talk\s+in\s+english|speak\s+in\s+english|english\s+please|in\s+english|english\s+mein|english\s+me\s+baat)\b/i;

const EXPLICIT_HINDI_SWITCH_PATTERN =
  /\b(switch\s+to\s+hindi|reply\s+in\s+hindi|respond\s+in\s+hindi|talk\s+in\s+hindi|speak\s+in\s+hindi|hindi\s+please|in\s+hindi|hindi\s+mein|hindi\s+me\s+baat|devanagari)\b|हिन्दी\s+में|हिंदी\s+में|देवनागरी/i;

const EXPLICIT_HINGLISH_SWITCH_PATTERN =
  /\b(switch\s+to\s+hinglish|reply\s+in\s+hinglish|respond\s+in\s+hinglish|talk\s+in\s+hinglish|speak\s+in\s+hinglish|hinglish\s+please|in\s+hinglish|hinglish\s+mein|hinglish\s+me\s+baat|roman\s+hindi|roman\s+script|use\s+roman)\b/i;

const NEGATED_HINGLISH_PATTERN =
  /\b(?:no|not|don'?t|do\s+not|stop)\s+(?:reply(?:ing)?\s+|talk(?:ing)?\s+|speak(?:ing)?\s+|respond(?:ing)?\s+)?in\s+hinglish\b|\bhinglish\s+(?:mein|me)\s+(?:nahi|nahin|nhi|mat)\b/i;

const NEGATED_HINDI_PATTERN =
  /\b(?:no|not|don'?t|do\s+not|stop)\s+(?:reply(?:ing)?\s+|talk(?:ing)?\s+|speak(?:ing)?\s+|respond(?:ing)?\s+)?in\s+hindi\b|\b(?:hindi|devanagari)\s+(?:mein|me)\s+(?:nahi|nahin|nhi|mat)\b|\bdevanagari\s+(?:nahi|nahin|nhi|mat)\b|(?:हिन्दी|हिंदी|देवनागरी)\s+(?:में\s+)?(?:नहीं|मत)/i;

const NEGATED_ENGLISH_PATTERN =
  /\b(?:no|not|don'?t|do\s+not|stop)\s+(?:reply(?:ing)?\s+|talk(?:ing)?\s+|speak(?:ing)?\s+|respond(?:ing)?\s+)?in\s+english\b|\benglish\s+(?:mein|me)\s+(?:nahi|nahin|nhi|mat)\b/i;

// Unambiguous Roman-script Hinglish markers (avoiding English collisions like `hi`, `do`, `me`, `main`, `to`, `is`, `in`, `no`, `par`, `se`).
const HINGLISH_WORD_PATTERN =
  /\b(mujhe|mujhko|mera|meri|mere|mereko|tereko|tum|tumhe|aap|aapko|aapka|aapke|aapki|apna|apni|apne|koi|kuch|kuchh|kya|kyu|kyun|kaise|kahan|kidhar|kab|kaunsa|kaunsi|chahiye|chaiye|chahie|dikhao|dikha|dikhana|dikhaiye|batao|bata|batana|bataiye|bta|btao|bhejo|bhejdo|bhejde|bhejdena|mangwa|mangwao|mangwana|mangao|mangwaao|dhoondo|dhoondho|dhundho|dhundo|kholo|khana|khaana|khao|khilao|khake|peeke|bhook|bhookh|bhooka|milega|milta|milti|milte|hoga|hogi|honge|hai|hain|hoon|karo|karna|karni|karne|krna|krni|krne|kardo|krdo|karde|karden|karwa|karwao|karke|kariye|rakho|rakhna|rakha|rakhi|rakhde|rakhdo|daalo|dalo|dalna|daalna|daldo|daaldo|hatao|hatado|hatade|hata|badlo|badal|badaldo|badla|jodo|nikalo|nikal|nikaldo|lagao|laga|lage|aaya|aayi|gaya|gayi|gaye|deta|deti|dete|lena|dena|jao|aao|lao|laao|pehle|abhi|nahi|nahin|nhi|mat|haan|haanji|hanji|han|bilkul|zaroor|zarur|theek|theekh|thik|achha|accha|acha|acchha|achchha|badiya|badhiya|sasta|sasti|saste|mehnga|mehanga|zyada|jyada|thoda|thodi|kitna|kitne|kitni|kitney|sirf|bas|aur|lekin|phir|fir|wala|wali|wale|waala|waali|waale|mein|isme|ismein|usme|usmein|iska|iski|iske|uska|uski|uske|yeh|woh|dekho|dekhiye|dekhte|soch|sochne|sochke|teekha|teekhi|tikha|meetha|mitha|thanda|garam|garm|namkeen|pyaaz|pyaz|lehsun|lahsun|namak|paani|pani|bina|andar|upar|uppar|neeche|niche|jaldi|baad|paise|rupay|rupaye|shukriya|dhanyawad|namaste|yaar|bhai|samajh|samjha|samjhe|pakka|sahi|galat|chalo|khula|khule|khuli|rehne|ruko|banao|dedo|lelo|dono|sab|aaj|kal|subah|shaam|sham|raat|dopahar|nashta|ka|ki|ke|ko|pe|tak|shayad|magar|kisko|kiska|kiski|dijiye|kijiye|baat)\b/i;

const HINGLISH_PHRASE_PATTERN =
  /\b(kar\s+(?:do|de|dena|dijiye|du|doon|diya|raha|rahi|sakte)|daal\s+(?:do|de|dena)|dal\s+(?:do|de|dena)|hata\s+(?:do|de|dena)|bata\s+(?:do|de)|dikha\s+(?:do|de|raha)|mil\s+raha|aa\s+raha|ho\s+(?:raha|sakta|gaya|gayi)|de\s+(?:do|de)|le\s+lo|badha\s+(?:do|de)|ghata\s+(?:do|de)|kam\s+kar\s*(?:do|de)?|zyada\s+kar|jyada\s+kar|nahi\s+chahiye|nahin\s+chahiye|nhi\s+chahiye|koi\s+aur|kuch\s+aur|ek\s+aur|aur\s+ek|ek\s+baar|phir\s+se|fir\s+se|kya\s+hai|kaha\s+hai|kahan\s+hai|kaun\s+sa|kaun\s+si|mera\s+order|mere\s+cart|aapka\s+order|mujhe\s+ek|mujhe\s+bhi|lag\s+raha|lag\s+rahi|lag\s+rahe|kam\s+teekha|kam\s+tikha|kam\s+spicy|aage\s+badho|ke\s+andar|ke\s+baad|ke\s+bina|ke\s+saath|ke\s+sath|ke\s+liye|ke\s+baare|se\s+pehle|mat\s+dalna|mat\s+daalna|mat\s+karo|mat\s+karna|mat\s+rakhna|mat\s+bhejna|mat\s+batao|raha\s+hai|rahi\s+hai|rahe\s+hain|band\s+hai|chahiye\s+tha|order\s+(?:kar|karna|kardo|krdo)|add\s+(?:kar|krdo|kardo)|remove\s+kar|cancel\s+kar|preview\s+dikha|menu\s+dikha|cart\s+dikha|bill\s+bata|total\s+bata|status\s+bata|price\s+bata|ye\s+wala|yeh\s+wala|wo\s+wala|woh\s+wala|par\s+(?:abhi|mat|nahi|nahin|baad))\b/i;

export function hasDevanagariScript(text: string): boolean {
  return DEVANAGARI_SCRIPT_PATTERN.test(text);
}

const ENGLISH_CUE_PATTERN =
  /\b(find|show|get|give|add|remove|delete|update|change|replace|swap|preview|place|confirm|cancel|track|view|search|menu|restaurants?|dish|dishes|cart|order|orders|please|thanks|thank|yes|yeah|yep|nope|no|not|dont|don't|maybe|later|wait|looks|sounds|good|great|nice|want|need|would|like|could|should|what|which|where|when|how|total|price|budget|under|below|above|over|without|allergic|allergy|spicy|mild|less|more|two|one|three|my|me|the|and|for|with|from|that|this|it|is|are|was|will|can|have|has|switch|english)\b/i;

const NEUTRAL_ONLY_PATTERN =
  /^[\s\d.,!?।₹:/()_-]*(?:ok|okay|k|r\d{3}|d\d{4}|[\d]+)?[\s\d.,!?।₹:/()_-]*$/i;

/**
 * Detects whether a single user message is written in Devanagari Hindi, Roman-script Hinglish, or English.
 * Returns `null` for language-neutral messages (IDs, numbers, "ok") so the caller
 * can maintain the active conversation language.
 */
export function detectMessageLanguage(message: string): ConversationLanguage | null {
  const trimmed = message.trim();
  if (trimmed.length === 0) return null;

  // Explicit user switch commands always win immediately (respecting negated target language).
  const negatedHinglish = NEGATED_HINGLISH_PATTERN.test(trimmed);
  const negatedHindi = NEGATED_HINDI_PATTERN.test(trimmed);
  const negatedEnglish = NEGATED_ENGLISH_PATTERN.test(trimmed);

  if (!negatedHinglish && EXPLICIT_HINGLISH_SWITCH_PATTERN.test(trimmed)) return 'hinglish';
  if (!negatedHindi && EXPLICIT_HINDI_SWITCH_PATTERN.test(trimmed)) return 'hi';
  if (!negatedEnglish && EXPLICIT_ENGLISH_SWITCH_PATTERN.test(trimmed)) return 'en';

  if (negatedHinglish) return 'en';
  if (negatedHindi) return 'en';
  if (negatedEnglish) return DEVANAGARI_SCRIPT_PATTERN.test(trimmed) ? 'hi' : 'hinglish';

  if (NEUTRAL_ONLY_PATTERN.test(trimmed)) return null;

  if (DEVANAGARI_SCRIPT_PATTERN.test(trimmed)) {
    return 'hi';
  }

  if (HINGLISH_PHRASE_PATTERN.test(trimmed) || HINGLISH_WORD_PATTERN.test(trimmed)) {
    return 'hinglish';
  }

  if (ENGLISH_CUE_PATTERN.test(trimmed)) {
    return 'en';
  }

  return null;
}

/**
 * Resolves the response language for the current turn.
 * When `preferredLanguage` is explicitly supplied (e.g., from the user's selected
 * voice language mode), it always takes precedence so manual voice mode selection
 * never conflicts with automatic language detection or previous assistant messages.
 * Otherwise, normal typed messages use automatic English/Hinglish/Hindi detection.
 */
export function resolveConversationLanguage(
  history: ReadonlyArray<Pick<ConversationMessage, 'role' | 'content'>>,
  currentMessage: string,
  preferredLanguage?: ConversationLanguage,
): ConversationLanguage {
  if (preferredLanguage) {
    return preferredLanguage;
  }

  const current = detectMessageLanguage(currentMessage);
  if (current) return current;

  for (let i = history.length - 1; i >= 0; i--) {
    const msg = history[i];
    if (msg?.role !== 'user') continue;
    const detected = detectMessageLanguage(msg.content);
    if (detected) return detected;
  }

  return 'en';
}
