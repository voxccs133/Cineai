export interface VoiceOption {
  voiceURI: string;
  name: string;
  lang: string;
  isMaleLikely: boolean;
  voice: SpeechSynthesisVoice;
}

const MALE_VOICE_KEYWORDS = [
  'alvaro',
  'álvaro',
  'jorge',
  'dario',
  'darío',
  'tomas',
  'tomás',
  'pablo',
  'raul',
  'raúl',
  'diego',
  'carlos',
  'juan',
  'emilio',
  'alonso',
  'arnau',
  'elias',
  'elías',
  'enrique',
  'fabi',
  'gerardo',
  'gonzalo',
  'hector',
  'héctor',
  'ivan',
  'iván',
  'javier',
  'leo',
  'lorenzo',
  'lucas',
  'luis',
  'mateo',
  'miguel',
  'nicolas',
  'nicolás',
  'omar',
  'oscar',
  'pedro',
  'rafael',
  'ramon',
  'rodrigo',
  'salome',
  'santiago',
  'sebastian',
  'sergio',
  'teodoro',
  'valentin',
  'male',
  'hombre',
  'masculin',
];

const FEMALE_VOICE_KEYWORDS = [
  'elena',
  'elvira',
  'dalia',
  'paulina',
  'monica',
  'mónica',
  'luciana',
  'paloma',
  'sofia',
  'sofía',
  'carmen',
  'laura',
  'helena',
  'sabina',
  'marisol',
  'conchita',
  'mia',
  'penelope',
  'female',
  'mujer',
  'femenin',
];

function detectMaleSpanishVoice(nameLower: string): boolean {
  if (FEMALE_VOICE_KEYWORDS.some((kw) => nameLower.includes(kw))) return false;
  return MALE_VOICE_KEYWORDS.some((kw) => nameLower.includes(kw));
}

/**
 * Ranks Spanish voices prioritizing the most natural, deep male documentary voices.
 */
function scoreSpanishVoice(voice: SpeechSynthesisVoice): number {
  const lang = voice.lang.toLowerCase();
  const name = voice.name.toLowerCase();
  if (!lang.startsWith('es')) return -1;

  let score = 10;
  const isMale = detectMaleSpanishVoice(name);
  const isFemale = FEMALE_VOICE_KEYWORDS.some((kw) => name.includes(kw));

  // Strong preference for male documentary narrator voices
  if (isMale) score += 60;
  else if (!isFemale) score += 20;

  // Prefer natural / neural / online / enhanced voices
  if (name.includes('natural') || name.includes('neural')) score += 45;
  if (name.includes('online')) score += 20;
  if (name.includes('enhanced') || name.includes('premium')) score += 35;
  if (name.includes('google')) score += 28;

  // Flagship deep Spanish male voices across Edge/Windows/macOS/Android
  if (
    name.includes('alvaro') ||
    name.includes('álvaro') ||
    name.includes('jorge') ||
    name.includes('alonso') ||
    name.includes('tomas') ||
    name.includes('tomás') ||
    name.includes('dario') ||
    name.includes('darío') ||
    name.includes('enrique') ||
    name.includes('gerardo')
  ) {
    score += 30;
  }

  if (lang === 'es-es' || lang === 'es-mx' || lang === 'es-us' || lang === 'es-419') {
    score += 10;
  }

  return score;
}

export function getSpanishVoices(): VoiceOption[] {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return [];
  }
  const all = window.speechSynthesis.getVoices();
  return all
    .filter((v) => v.lang.toLowerCase().startsWith('es'))
    .sort((a, b) => scoreSpanishVoice(b) - scoreSpanishVoice(a))
    .map((voice) => {
      const lower = voice.name.toLowerCase();
      return {
        voiceURI: voice.voiceURI,
        name: voice.name.replace(/Microsoft |Google /g, '').trim(),
        lang: voice.lang,
        isMaleLikely: detectMaleSpanishVoice(lower),
        voice,
      };
    });
}

export function isSpeechSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}
