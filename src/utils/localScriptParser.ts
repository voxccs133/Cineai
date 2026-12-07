import type {
  AspectRatioFormat,
  CameraMotion,
  SceneItem,
  VideoProject,
  VisualStyleId,
} from '../types/story';

const VALID_MOTIONS: CameraMotion[] = [
  'zoom-in',
  'pan-right',
  'zoom-out',
  'pan-left',
];

export const STYLE_PROMPTS_EN: Record<VisualStyleId, string> = {
  'documental-cinematografico':
    'cinematic documentary 35mm film still, prestige documentary cinematography, anamorphic lens, dramatic natural lighting, shallow depth of field, authentic film grain, ultra detailed textures, 16:9 widescreen, family friendly, no text, no watermark',
  'ilustracion-realista':
    'highly detailed realistic editorial illustration, museum-grade concept art, lifelike proportions and lighting, volumetric atmosphere, rich natural textures, cinematic composition, 16:9 widescreen, family friendly, no text, no watermark',
  'comic-novela-grafica':
    'stylized dark graphic novel comic book illustration, expressive ink shadows, crisp brushwork, dramatic lighting, moody curated color palette with warm highlights, subtle textured paper grain, 16:9 widescreen, family friendly, no text, no speech bubbles',
  'pintura-digital':
    'masterpiece painterly digital art, epic matte painting style, expressive visible brushstrokes, glowing volumetric light, dramatic skies and atmospheric depth, 16:9 widescreen, family friendly, no text, no watermark',
};

const CAMERA_FRAMINGS = [
  'wide establishing shot',
  'medium cinematic shot',
  'atmospheric close-up shot',
  'dramatic low-angle shot',
  'panoramic wide angle view',
];

// Common Spanish-to-English visual terms for better AI Horde prompt fidelity in offline/local fallback mode
const ES_TO_EN_VISUAL_TERMS: Array<[RegExp, string]> = [
  [/\bplano a[eé]reo\b/gi, 'aerial drone view'],
  [/\bprimer plano\b/gi, 'detailed close-up shot'],
  [/\bplano general\b/gi, 'wide establishing shot'],
  [/\bplano medio\b/gi, 'medium shot'],
  [/\bpanor[aá]mica\b/gi, 'panoramic view'],
  [/\btoma cinematogr[aá]fica\b/gi, 'cinematic shot'],
  [/\btoma lenta\b/gi, 'slow atmospheric shot'],
  [/\bzoom lento\b/gi, 'focused cinematic framing'],
  [/\bal atardecer\b/gi, 'at golden hour sunset'],
  [/\bal amanecer\b/gi, 'at misty dawn sunrise'],
  [/\bde noche|nocturn[oa]\b/gi, 'at night under moonlight'],
  [/\blluvia|lluvios[oa]\b/gi, 'falling rain, wet reflections'],
  [/\bniebla|neblina\b/gi, 'atmospheric mist and fog'],
  [/\btormenta\b/gi, 'dramatic stormy sky'],
  [/\bciudad antigua\b/gi, 'ancient historical city'],
  [/\bciudad\b/gi, 'cityscape'],
  [/\bbosque\b/gi, 'dense ancient forest'],
  [/\bmonta[nñ]as?\b/gi, 'majestic mountains'],
  [/\boc[eé]ano|mar\b/gi, 'vast deep ocean'],
  [/\bdesierto\b/gi, 'vast golden desert'],
  [/\bruinas\b/gi, 'ancient weathered stone ruins'],
  [/\bbiblioteca\b/gi, 'grand historic library'],
  [/\btemplo\b/gi, 'ancient monument temple'],
  [/\bcastillo\b/gi, 'historic stone castle'],
  [/\bcallej[oó]n\b/gi, 'narrow cobblestone alley'],
  [/\binterior\b/gi, 'moody interior'],
  [/\bexterior\b/gi, 'exterior landscape'],
  [/\bmapa antiguo|mapas antiguos\b/gi, 'aged parchment vintage map'],
  [/\bpergaminos?\b/gi, 'ancient rolled parchment scrolls'],
  [/\barchivos? hist[oó]ricos?\b/gi, 'vintage historical archive documents'],
  [/\breloj\b/gi, 'ornate antique brass clock'],
  [/\bbarcos?\b/gi, 'historic wooden sailing ship'],
  [/\bestrellas|cielo estrellado\b/gi, 'starry night sky'],
  [/\bnubes\b/gi, 'dramatic towering clouds'],
  [/\bluz c[aá]lida|luz dorada\b/gi, 'warm golden volumetric light'],
  [/\bsombras?\b/gi, 'dramatic chiaroscuro shadows'],
  [/\bsilueta\b/gi, 'dramatic silhouette'],
  [/\bvelas?\b/gi, 'flickering warm candlelight'],
  [/\bfuego|llamas\b/gi, 'warm glowing embers'],
  [/\bhielo|nieve\b/gi, 'frozen snow and ice landscape'],
  [/\bsubmarino|sumergible\b/gi, 'deep sea exploration submersible'],
  [/\bespacio|universo|galaxia\b/gi, 'deep cosmos nebula stars'],
  [/\bplaneta tierra\b/gi, 'planet Earth from orbit'],
  [/\bciencia|laboratorio\b/gi, 'historic scientific laboratory'],
  [/\binvestigador|detective\b/gi, 'thoughtful investigator in coat'],
  [/\bpersonas|multitud\b/gi, 'distant silhouettes of people'],
  [/\bhombre|anciano|sabio\b/gi, 'distinguished historical scholar'],
  [/\bmujer|joven\b/gi, 'thoughtful explorer'],
  [/\bantigu[oa]s?\b/gi, 'ancient historic'],
  [/\boscuro|oscura|oscuridad\b/gi, 'moody dark atmospheric'],
  [/\bmisterios[oa]\b/gi, 'mysterious atmospheric'],
];

// Safety sanitizer covering both English & Spanish sensitive/violent terms
const SAFE_REPLACEMENTS: Array<[RegExp, string]> = [
  [/\b(blood|bloody|bleeding|gore|gory|hemorrhage|sangre|sangrient[oa]s?)\b/gi, 'warm crimson light'],
  [/\b(corpse|dead body|cadaver|cad[aá]ver(?:es)?|muert[oa]s?|esqueletos?)\b/gi, 'quiet ancient silhouette'],
  [/\b(murder|killing|slaughter|massacre|execution|assassination|genocide|asesinato|masacre|ejecuci[oó]n|matanza)\b/gi, 'solemn historical turning point'],
  [/\b(kill|killed|stab|shoot|shot|decapitate|behead|torture|mutilate|matar|apu[nñ]alar|disparar|tortura)\b/gi, 'confront'],
  [/\b(gun|guns|rifle|pistol|shotgun|weapon|weapons|knife|blade|dagger|sword|spear|arma|armas|pistola|cuchillo|espada|fusil)\b/gi, 'dramatic shadow'],
  [/\b(explosion|explosi[oó]n|bomb|bombs|bomba|grenade|missile)\b/gi, 'bright burst of golden sparks'],
  [/\b(violence|violent|violencia|violent[oa]|brutal|gruesome|horrific|macabre)\b/gi, 'intense dramatic'],
  [/\b(wound|wounded|herid[oa]s?|scarred|injured)\b/gi, 'weathered'],
  [/\b(war|guerra|batalla|battlefield|combat|combate|invasion|invasi[oó]n)\b/gi, 'misty historical horizon at dusk'],
  [/\b(nude|naked|desnud[oa]|nsfw|sexual|erotic)\b/gi, 'classic silhouette'],
  [/\b(suicide|suicidio|self-harm|overdose|droga|drogas|cocaine|heroin)\b/gi, 'quiet solitude'],
  [/\b(terrorist|terrorism|terrorismo|nazi|swastika)\b/gi, 'archival dark silhouette'],
];

export function sanitizeVisualPrompt(text: string): string {
  let out = text.replace(/\s+/g, ' ').trim();
  for (const [pattern, replacement] of SAFE_REPLACEMENTS) {
    out = out.replace(pattern, replacement);
  }
  return out.slice(0, 820);
}

function formatTs(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function parseTimeToSeconds(mmss: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(mmss.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function isAudioOnlyCue(cue: string): boolean {
  const lower = cue.toLowerCase().trim();
  return /^(m[uú]sica|sonido|audio|sfx|efecto de sonido|pausa|silencio|transici[oó]n|voz|tono|ambiente sonoro)\b/.test(
    lower
  );
}

function splitNarrationIntoChunks(text: string, targetWords = 32): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];

  const allWords = clean.split(' ');
  if (allWords.length <= 42) {
    return [clean];
  }

  // Split by sentence boundaries while keeping punctuation intact
  const sentences = clean.split(/(?<=[.!?…])\s+/).filter(Boolean);
  const chunks: string[] = [];
  let buffer = '';

  const pushWordSplit = (longStr: string) => {
    const clauses = longStr.split(/(?<=[,;:])\s+/).filter(Boolean);
    let sub = '';
    for (const clause of clauses) {
      const candidate = sub ? `${sub} ${clause}` : clause;
      if (candidate.split(' ').length <= 38 || !sub) {
        sub = candidate;
      } else {
        chunks.push(sub.trim());
        sub = clause;
      }
    }
    if (sub) {
      const subWords = sub.split(' ');
      if (subWords.length <= 44) {
        chunks.push(sub.trim());
      } else {
        for (let i = 0; i < subWords.length; i += targetWords) {
          const slice = subWords.slice(i, i + targetWords).join(' ').trim();
          if (slice) chunks.push(slice);
        }
      }
    }
  };

  for (const sentence of sentences) {
    const sentWords = sentence.split(' ').length;
    if (sentWords > 44) {
      if (buffer) {
        chunks.push(buffer.trim());
        buffer = '';
      }
      pushWordSplit(sentence);
      continue;
    }

    const candidate = buffer ? `${buffer} ${sentence}` : sentence;
    if (!buffer || candidate.split(' ').length <= 38) {
      buffer = candidate;
    } else {
      chunks.push(buffer.trim());
      buffer = sentence;
    }
  }

  if (buffer.trim()) {
    // Avoid leaving a tiny orphan trailing chunk (< 10 words) when we can merge cleanly
    if (
      chunks.length > 0 &&
      buffer.trim().split(' ').length < 10 &&
      chunks[chunks.length - 1].split(' ').length + buffer.trim().split(' ').length <= 45
    ) {
      chunks[chunks.length - 1] = `${chunks[chunks.length - 1]} ${buffer.trim()}`;
    } else {
      chunks.push(buffer.trim());
    }
  }

  return chunks;
}

function buildSafeEnglishPromptFromCue(
  cueEs: string,
  narrationEs: string,
  styleId: VisualStyleId,
  aspectRatio: AspectRatioFormat,
  subIndex: number
): string {
  const rawSource = (cueEs || narrationEs.slice(0, 140)).trim();
  let translated = sanitizeVisualPrompt(rawSource);

  for (const [pattern, en] of ES_TO_EN_VISUAL_TERMS) {
    translated = translated.replace(pattern, en);
  }

  const framing = CAMERA_FRAMINGS[subIndex % CAMERA_FRAMINGS.length];
  const baseStyle =
    STYLE_PROMPTS_EN[styleId] ?? STYLE_PROMPTS_EN['documental-cinematografico'];
  const stylePrompt =
    aspectRatio === '9:16'
      ? baseStyle.replace(/16:9 widescreen/gi, '9:16 vertical portrait framing')
      : baseStyle;

  return sanitizeVisualPrompt(`${framing}, ${translated}, ${stylePrompt}`);
}

interface RawBlock {
  headerTitle?: string;
  startSec?: number;
  endSec?: number;
  visualCues: string[];
  narratorLines: string[];
  fallbackLines: string[];
}

const TIMESTAMP_HEADER_RE =
  /^\s*(?:(?:#{1,4}\s*)?(?:ESCENA|BLOQUE|PARTE|ACTO|CAP[IÍ]TULO|SECCI[OÓ]N)\s*\d*\s*[:\-–—]?\s*)?[\[(]?\s*(\d{1,2}:\d{2})\s*(?:[-–—a]|hasta)\s*(\d{1,2}:\d{2})\s*[\])]?\s*(?:[:\-–—|]\s*(.+))?$/i;

const SINGLE_TIMESTAMP_RE =
  /^\s*[\[(]\s*(\d{1,2}:\d{2})\s*[\])]\s*(?:[:\-–—|]\s*(.+))?$/;

const SCENE_LABEL_RE =
  /^\s*(?:#{1,4}\s*)?(?:ESCENA|BLOQUE|PARTE|SECCI[OÓ]N)\s+\d+(?:\s*[:\-–—]\s*(.+))?$/i;

/**
 * Deterministic verbatim local script parser (backup when Gemini returns 503/429 after retries).
 * Extracts `[0:00 - 0:25]`, `(Visual: ...)`, and exact `Narrador:` text, dividing into ~12-15s scenes.
 */
export function parseScriptLocally(params: {
  script: string;
  styleId: VisualStyleId;
  aspectRatio?: AspectRatioFormat;
  titleHint?: string;
}): VideoProject {
  const { script, styleId, aspectRatio = '16:9', titleHint } = params;
  const normalized = script.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  const lines = normalized.split('\n');

  const blocks: RawBlock[] = [];
  let current: RawBlock | null = null;
  let inNarratorMode = false;
  let detectedTitle = '';

  const ensureBlock = (): RawBlock => {
    if (!current) {
      current = { visualCues: [], narratorLines: [], fallbackLines: [] };
      blocks.push(current);
    }
    return current;
  };

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const line = rawLine.trim();

    if (!line) {
      inNarratorMode = false;
      // Separate un-marked scripts into blocks on empty lines if current already has narration
      if (
        current &&
        (current.narratorLines.length > 0 || current.fallbackLines.length > 0) &&
        current.startSec === undefined
      ) {
        current = null;
      }
      continue;
    }

    // Check explicit title line at very top
    if (!detectedTitle && blocks.length === 0) {
      const titleMatch = /^(?:T[IÍ]TULO|TITLE|#)\s*:?\s*(.+)$/i.exec(line);
      if (titleMatch && titleMatch[1].trim().length <= 110) {
        detectedTitle = titleMatch[1].replace(/^["«*]+|["»*]+$/g, '').trim();
        continue;
      }
    }

    // Remove markdown bold markers when matching headers
    const plainLine = line.replace(/\*\*/g, '').trim();

    // 1) Block with range timestamp like [0:00 - 0:25] or 00:00 - 00:15
    const tsRangeMatch = TIMESTAMP_HEADER_RE.exec(plainLine);
    if (tsRangeMatch) {
      const startSec = parseTimeToSeconds(tsRangeMatch[1]) ?? undefined;
      const endSec = parseTimeToSeconds(tsRangeMatch[2]) ?? undefined;
      current = {
        headerTitle: tsRangeMatch[3]?.trim() || undefined,
        startSec,
        endSec,
        visualCues: [],
        narratorLines: [],
        fallbackLines: [],
      };
      blocks.push(current);
      inNarratorMode = false;
      continue;
    }

    // 2) Single timestamp like [0:15]
    const singleTsMatch = SINGLE_TIMESTAMP_RE.exec(plainLine);
    if (singleTsMatch) {
      current = {
        headerTitle: singleTsMatch[2]?.trim() || undefined,
        startSec: parseTimeToSeconds(singleTsMatch[1]) ?? undefined,
        visualCues: [],
        narratorLines: [],
        fallbackLines: [],
      };
      blocks.push(current);
      inNarratorMode = false;
      continue;
    }

    // 3) Scene header without timestamp like ESCENA 1: Introducción
    const sceneHeaderMatch = SCENE_LABEL_RE.exec(plainLine);
    if (sceneHeaderMatch) {
      current = {
        headerTitle: sceneHeaderMatch[1]?.trim() || undefined,
        visualCues: [],
        narratorLines: [],
        fallbackLines: [],
      };
      blocks.push(current);
      inNarratorMode = false;
      continue;
    }

    const blk = ensureBlock();

    // 4) Extract inline or standalone (Visual: ...) / [Visual: ...] directives
    let working = line;
    const inlineVisualRe =
      /[\[(]\s*(?:visual|imagen|escena|plano|b-roll|video|c[aá]mara)\s*:\s*([^\])]+)[\])]/gi;
    let vMatch: RegExpExecArray | null;
    while ((vMatch = inlineVisualRe.exec(working)) !== null) {
      const cue = vMatch[1].trim();
      if (cue && !isAudioOnlyCue(cue)) {
        blk.visualCues.push(cue);
      }
    }
    working = working.replace(inlineVisualRe, ' ').trim();

    // Bare "Visual: ..." line without brackets/parens
    const bareVisualMatch =
      /^(?:\*\*)?(?:visual|imagen|plano|b-roll)\s*:(?:\*\*)?\s*(.+)$/i.exec(
        working
      );
    if (bareVisualMatch) {
      const cue = bareVisualMatch[1].replace(/\*\*/g, '').trim();
      if (cue && !isAudioOnlyCue(cue)) blk.visualCues.push(cue);
      inNarratorMode = false;
      continue;
    }

    // Standalone parenthetical or bracketed stage direction e.g. (Plano aéreo...)
    const standaloneParen = /^[\[(]([^\]()]{4,})[\])]$/.exec(
      working.replace(/\*\*/g, '').trim()
    );
    if (standaloneParen) {
      const cue = standaloneParen[1].trim();
      if (!isAudioOnlyCue(cue)) {
        blk.visualCues.push(cue);
      }
      inNarratorMode = false;
      continue;
    }

    if (!working) continue;

    // 5) Check explicit Narrador: / Voz en off: / Locutor: label
    const narratorMatch =
      /^(?:\*\*)?(?:narrador|voz en off|locutor|voiceover|vo)\s*:(?:\*\*)?\s*(.*)$/i.exec(
        working
      );
    if (narratorMatch) {
      inNarratorMode = true;
      const spoken = narratorMatch[1]
        .replace(/^["«]|["»]$/g, '')
        .replace(/\*\*/g, '')
        .trim();
      if (spoken) {
        blk.narratorLines.push(spoken);
      }
      continue;
    }

    // Strip any inline audio/music parentheticals like (música tensa) from spoken line
    const cleanedSpoken = working
      .replace(/[\[(]\s*(?:m[uú]sica|sonido|sfx|pausa|silencio|efecto)[^\])]*[\])]/gi, ' ')
      .replace(/\*\*/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (!cleanedSpoken) continue;

    if (inNarratorMode) {
      blk.narratorLines.push(cleanedSpoken);
    } else {
      blk.fallbackLines.push(cleanedSpoken);
    }
  }

  // Convert parsed blocks into 12-15s scenes keeping every narrator word verbatim
  const scenes: SceneItem[] = [];
  let runningSeconds = 0;

  for (const blk of blocks) {
    const rawSpoken = (
      blk.narratorLines.length > 0 ? blk.narratorLines : blk.fallbackLines
    )
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (!rawSpoken) continue;

    const chunks = splitNarrationIntoChunks(rawSpoken, 32);
    const blockSpanSec =
      blk.startSec !== undefined &&
      blk.endSec !== undefined &&
      blk.endSec > blk.startSec
        ? blk.endSec - blk.startSec
        : null;

    for (let cIdx = 0; cIdx < chunks.length; cIdx++) {
      if (scenes.length >= 45) break;
      const narration = chunks[cIdx];
      const words = narration.split(/\s+/).filter(Boolean).length;
      const estSec = blockSpanSec
        ? Math.max(9, Math.min(18, Math.round(blockSpanSec / chunks.length)))
        : Math.max(10, Math.min(16, Math.round(words / 2.3 + 0.8)));

      const startSec = runningSeconds;
      runningSeconds += estSec;

      const cueEs =
        blk.visualCues[cIdx] ??
        blk.visualCues[blk.visualCues.length - 1] ??
        '';

      const sceneIndex = scenes.length + 1;
      const baseTitle = blk.headerTitle
        ? chunks.length > 1
          ? `${blk.headerTitle} (${cIdx + 1}/${chunks.length})`
          : blk.headerTitle
        : `Escena ${sceneIndex}`;

      scenes.push({
        index: sceneIndex,
        title: baseTitle.slice(0, 64),
        timestampLabel: `${formatTs(startSec)} - ${formatTs(runningSeconds)}`,
        visualCueEs: cueEs || undefined,
        narration,
        imagePromptEn: buildSafeEnglishPromptFromCue(
          cueEs,
          narration,
          styleId,
          aspectRatio,
          sceneIndex - 1
        ),
        imageUrl: '',
        seed: Math.floor(10000 + Math.random() * 89999000),
        cameraMotion: VALID_MOTIONS[(sceneIndex - 1) % VALID_MOTIONS.length],
        mood: 'Documental',
        estimatedSeconds: estSec,
      });
    }
  }

  // Last-resort safety if script had unusual formatting
  if (scenes.length === 0) {
    const plain = normalized
      .replace(/\[[^\]]*\]/g, ' ')
      .replace(/\([^)]*\)/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const fallbackChunks = splitNarrationIntoChunks(plain || normalized, 32);
    fallbackChunks.slice(0, 45).forEach((narration, i) => {
      const estSec = Math.max(
        10,
        Math.min(16, Math.round(narration.split(' ').length / 2.3 + 0.8))
      );
      const startSec = runningSeconds;
      runningSeconds += estSec;
      scenes.push({
        index: i + 1,
        title: `Escena ${i + 1}`,
        timestampLabel: `${formatTs(startSec)} - ${formatTs(runningSeconds)}`,
        narration,
        imagePromptEn: buildSafeEnglishPromptFromCue(
          '',
          narration,
          styleId,
          aspectRatio,
          i
        ),
        imageUrl: '',
        seed: Math.floor(10000 + Math.random() * 89999000),
        cameraMotion: VALID_MOTIONS[i % VALID_MOTIONS.length],
        mood: 'Documental',
        estimatedSeconds: estSec,
      });
    });
  }

  const firstSentence = (scenes[0]?.narration ?? '').split(/[.!?]/)[0]?.trim() ?? '';
  const finalTitle =
    titleHint?.trim() ||
    detectedTitle ||
    (firstSentence ? firstSentence.slice(0, 68) : 'Documental narrado');

  return {
    id: `doc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    title: finalTitle,
    synopsis: (scenes[0]?.narration ?? '').slice(0, 180),
    originalScript: script,
    styleId,
    aspectRatio,
    visualContinuity: '',
    totalEstimatedSeconds: runningSeconds,
    scenes,
    createdAt: Date.now(),
  };
}
