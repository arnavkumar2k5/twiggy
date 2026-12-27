import type { VoiceLanguageMode, VoiceRecognitionLang } from './voice';

const storageKey = (userId: string) => `twiggy.voice-mode.${userId}`;

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

function defaultStorage(): StorageLike | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.localStorage;
  } catch {
    return undefined;
  }
}

/** Returns the mode this user explicitly chose, or null if they never chose one. */
export function loadVoiceMode(
  userId: string,
  storage: StorageLike | undefined = defaultStorage(),
): VoiceLanguageMode | null {
  try {
    const value = storage?.getItem(storageKey(userId));
    return value === 'en' || value === 'hi' || value === 'hinglish' ? value : null;
  } catch {
    return null;
  }
}

export function saveVoiceMode(
  userId: string,
  mode: VoiceLanguageMode,
  storage: StorageLike | undefined = defaultStorage(),
): void {
  try {
    storage?.setItem(storageKey(userId), mode);
  } catch {
    // Private browsing or full storage: the choice still lasts for this page.
  }
}

/** Roman-script text (English or Hinglish) is read by an Indian English voice. */
export function speechLangForText(text: string): VoiceRecognitionLang {
  return /[\u0900-\u097F]/.test(text) ? 'hi-IN' : 'en-IN';
}
