export interface SubtitleCue {
  text: string;
  words: string[];
  startChar: number;
  endChar: number;
  startRatio: number;
  endRatio: number;
}

export interface ActiveSubtitleState {
  cue: SubtitleCue;
  activeWordIndex: number;
}

/**
 * Splits a Spanish narration string into crisp, modern YouTube/documentary subtitle blocks
 * of 6 to 8 words each, respecting natural punctuation boundaries.
 */
export function buildSubtitleCues(narration: string): SubtitleCue[] {
  const clean = narration.replace(/\s+/g, ' ').trim();
  if (!clean) return [];

  const allTokens = clean.split(' ').filter(Boolean);
  if (allTokens.length === 0) return [];

  const minWords = 5;
  const targetWords = 7;
  const maxWords = 8;

  const rawGroups: string[][] = [];
  let current: string[] = [];

  for (let i = 0; i < allTokens.length; i++) {
    const word = allTokens[i];
    current.push(word);

    const endsSentence = /[.!?…]$/.test(word);
    const endsClause = /[,;:]$/.test(word);
    const remaining = allTokens.length - (i + 1);

    if (endsSentence && current.length >= 3) {
      rawGroups.push(current);
      current = [];
    } else if (endsClause && current.length >= minWords) {
      rawGroups.push(current);
      current = [];
    } else if (current.length >= maxWords) {
      rawGroups.push(current);
      current = [];
    } else if (current.length >= targetWords && remaining >= 4) {
      rawGroups.push(current);
      current = [];
    }
  }

  if (current.length > 0) {
    // Merge a tiny 1-2 word orphan into the previous block if total stays readable (<= 9 words)
    if (
      rawGroups.length > 0 &&
      current.length <= 2 &&
      rawGroups[rawGroups.length - 1].length + current.length <= 9
    ) {
      rawGroups[rawGroups.length - 1].push(...current);
    } else {
      rawGroups.push(current);
    }
  }

  const totalLen = Math.max(1, clean.length);
  const cues: SubtitleCue[] = [];
  let cursor = 0;

  for (let i = 0; i < rawGroups.length; i++) {
    const words = rawGroups[i];
    const text = words.join(' ');
    const foundIndex = clean.indexOf(text, cursor);
    const startChar = foundIndex >= 0 ? foundIndex : cursor;
    const endChar = Math.min(clean.length, startChar + text.length);
    cursor = endChar;

    cues.push({
      text,
      words,
      startChar,
      endChar,
      startRatio: startChar / totalLen,
      endRatio: i === rawGroups.length - 1 ? 1 : endChar / totalLen,
    });
  }

  return cues;
}

export function getActiveSubtitleState(
  cues: SubtitleCue[],
  progressRatio: number,
  charIndex: number | null
): ActiveSubtitleState | null {
  if (cues.length === 0) return null;

  let cue: SubtitleCue | undefined;
  if (charIndex !== null && charIndex >= 0) {
    cue = cues.find((c) => charIndex >= c.startChar && charIndex <= c.endChar + 1);
  }
  if (!cue) {
    const clamped = Math.max(0, Math.min(0.9999, progressRatio));
    cue = cues.find((c) => clamped >= c.startRatio && clamped <= c.endRatio) ?? cues[cues.length - 1];
  }

  // Compute active word index within the 6-8 word block
  let activeWordIndex = 0;
  if (charIndex !== null && charIndex >= cue.startChar) {
    let offset = cue.startChar;
    for (let i = 0; i < cue.words.length; i++) {
      const end = offset + cue.words[i].length;
      if (charIndex <= end) {
        activeWordIndex = i;
        break;
      }
      offset = end + 1;
      activeWordIndex = i;
    }
  } else {
    const span = Math.max(0.001, cue.endRatio - cue.startRatio);
    const local = Math.max(0, Math.min(0.999, (progressRatio - cue.startRatio) / span));
    activeWordIndex = Math.min(
      cue.words.length - 1,
      Math.floor(local * cue.words.length)
    );
  }

  return { cue, activeWordIndex };
}

export function getActiveSubtitle(
  cues: SubtitleCue[],
  progressRatio: number,
  charIndex: number | null
): string {
  return getActiveSubtitleState(cues, progressRatio, charIndex)?.cue.text ?? '';
}
