import 'dotenv/config';
import express, { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';
import type {
  AspectRatioFormat,
  CameraMotion,
  GenerateVideoRequest,
  SceneItem,
  VideoProject,
  VisualStyleId,
} from './src/types/story.ts';
import { parseScriptLocally } from './src/utils/localScriptParser.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

const AI_HORDE_BASE = 'https://aihorde.net/api/v2';
const AI_HORDE_ANON_KEY = '0000000000';
const AI_HORDE_CLIENT_AGENT = 'DocuMakerAI:1.0:web';

const STYLE_DIRECTIVES: Record<
  VisualStyleId,
  { label: string; promptEn: string }
> = {
  'documental-cinematografico': {
    label: 'Documental Cinematográfico',
    promptEn:
      'cinematic documentary 35mm film still, prestige documentary cinematography, anamorphic lens, dramatic natural lighting, shallow depth of field, authentic film grain, ultra detailed textures, 16:9 widescreen, family friendly, no text, no watermark',
  },
  'ilustracion-realista': {
    label: 'Ilustración Realista',
    promptEn:
      'highly detailed realistic editorial illustration, museum-grade concept art, lifelike proportions and lighting, volumetric atmosphere, rich natural textures, cinematic composition, 16:9 widescreen, family friendly, no text, no watermark',
  },
  'comic-novela-grafica': {
    label: 'Cómic Novela Gráfica',
    promptEn:
      'stylized dark graphic novel comic book illustration, expressive ink shadows, crisp brushwork, dramatic lighting, moody curated color palette with warm highlights, subtle textured paper grain, 16:9 widescreen, family friendly, no text, no speech bubbles',
  },
  'pintura-digital': {
    label: 'Pintura Digital',
    promptEn:
      'masterpiece painterly digital art, epic matte painting style, expressive visible brushstrokes, glowing volumetric light, dramatic skies and atmospheric depth, 16:9 widescreen, family friendly, no text, no watermark',
  },
};

const VALID_MOTIONS: CameraMotion[] = [
  'zoom-in',
  'pan-right',
  'zoom-out',
  'pan-left',
];

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'Falta configurar GEMINI_API_KEY en el entorno del servidor.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

let cachedTtsClient: GoogleGenAI | null = null;
function getTtsClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('Falta configurar GEMINI_API_KEY en el entorno del servidor.');
  }
  if (!cachedTtsClient) {
    // speechMetadata and speechConfig require v1beta (SDK 3.0+ defaults to v1)
    cachedTtsClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedTtsClient;
}

// Sanitize harsh or sensitive terms so AI Horde generates cleanly with nsfw: false
const UNSAFE_REPLACEMENTS: Array<[RegExp, string]> = [
  [/\b(blood|bloody|bleeding|gore|gory|hemorrhage)\b/gi, 'warm crimson light'],
  [/\b(corpse|dead body|cadaver|bodies|skeletons)\b/gi, 'quiet ancient silhouette'],
  [/\b(murder|killing|slaughter|massacre|execution|assassination|genocide)\b/gi, 'solemn historical turning point'],
  [/\b(kill|killed|stab|shoot|shot|decapitate|behead|torture|mutilate|hang|hanged)\b/gi, 'confront'],
  [/\b(gun|guns|rifle|pistol|shotgun|weapon|weapons|knife|blade|dagger|sword|spear)\b/gi, 'dramatic shadow'],
  [/\b(explosion|bomb|bombs|grenade|missile|nuclear blast)\b/gi, 'bright burst of golden sparks in the sky'],
  [/\b(violence|violent|brutal|gruesome|horrific|terrifying|macabre)\b/gi, 'intense dramatic'],
  [/\b(wound|wounded|scarred|injured|bleed|burn|burned)\b/gi, 'weathered'],
  [/\b(war|battlefield|combat|invasion)\b/gi, 'misty historical horizon at dusk'],
  [/\b(nude|naked|nsfw|sexual|erotic|seductive)\b/gi, 'classic silhouette'],
  [/\b(suicide|self-harm|overdose|drug|drugs|cocaine|heroin)\b/gi, 'quiet solitude'],
  [/\b(terrorist|terrorism|nazi|swastika)\b/gi, 'archival dark silhouette'],
];

function sanitizePromptForSafety(promptEn: string): string {
  let clean = promptEn.replace(/\s+/g, ' ').trim();
  for (const [pattern, replacement] of UNSAFE_REPLACEMENTS) {
    clean = clean.replace(pattern, replacement);
  }
  return clean.slice(0, 820);
}

function generateRandomSeed(): number {
  return Math.floor(10000 + Math.random() * 89999000);
}

function formatTimestamp(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function estimateNarrationSeconds(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  const raw = Math.round(words / 2.3 + 0.8);
  return Math.max(10, Math.min(18, raw));
}

function isAllowedHordeImageHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (
    h === 'localhost' ||
    h === '::1' ||
    h.startsWith('127.') ||
    h.startsWith('10.') ||
    h.startsWith('192.168.') ||
    h.startsWith('169.254.')
  ) {
    return false;
  }
  return (
    h === 'aihorde.net' ||
    h.endsWith('.aihorde.net') ||
    h === 'stablehorde.net' ||
    h.endsWith('.stablehorde.net') ||
    h.endsWith('.r2.cloudflarestorage.com') ||
    h.endsWith('.r2.dev')
  );
}

interface RawGeminiDocumentary {
  title?: string;
  synopsis?: string;
  visualContinuity?: string;
  scenes?: Array<{
    title?: string;
    timestampLabel?: string;
    visualCueEs?: string;
    narration?: string;
    imagePromptEn?: string;
    cameraMotion?: string;
    mood?: string;
    estimatedSeconds?: number;
  }>;
}

const GEMINI_SCRIPT_MODELS = ['gemini-2.5-flash', 'gemini-2.5-flash-lite'] as const;
const MAX_RETRY_ATTEMPTS = 3;
const RETRY_DELAY_MS = 3000;

function isTransientGeminiError(err: unknown): boolean {
  const anyErr = err as { status?: number; code?: number; message?: string } | null;
  const status = anyErr?.status ?? anyErr?.code;
  if (status === 503 || status === 429 || status === 500 || status === 502 || status === 504) {
    return true;
  }
  const msg = (err instanceof Error ? err.message : String(err ?? '')).toLowerCase();
  return (
    msg.includes('503') ||
    msg.includes('429') ||
    msg.includes('unavailable') ||
    msg.includes('high demand') ||
    msg.includes('overloaded') ||
    msg.includes('resource_exhausted') ||
    msg.includes('rate limit') ||
    msg.includes('timeout') ||
    msg.includes('fetch failed') ||
    msg.includes('econnreset')
  );
}

async function runGeminiModelWithRetries<T>(
  modelName: string,
  fn: () => Promise<T>
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= MAX_RETRY_ATTEMPTS; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const transient = isTransientGeminiError(err);
      console.warn(
        `[DocuMaker] ${modelName} intento ${attempt}/${MAX_RETRY_ATTEMPTS} falló (${
          transient ? 'transitorio 503/429' : 'error'
        }):`,
        err instanceof Error ? err.message : err
      );
      if (!transient) {
        throw err;
      }
      if (attempt < MAX_RETRY_ATTEMPTS) {
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
      }
    }
  }
  throw lastError;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '3mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  // Submit async image generation job to AI Horde (Stable Horde)
  app.post('/api/horde/generate', async (req: Request, res: Response) => {
    try {
      const rawPrompt =
        typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
      const rawKey =
        typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : '';
      const aspectRatio: AspectRatioFormat =
        req.body?.aspectRatio === '9:16' ? '9:16' : '16:9';
      const apiKey = rawKey.length > 0 ? rawKey : AI_HORDE_ANON_KEY;

      if (!rawPrompt) {
        res.status(400).json({ error: 'Falta el prompt visual para AI Horde.' });
        return;
      }

      const safePrompt = sanitizePromptForSafety(rawPrompt);
      const framingHint =
        aspectRatio === '9:16' ? 'vertical 9:16 composition' : '16:9 widescreen';
      const finalPrompt = `${safePrompt}, ${framingHint}, cinematic lighting, high quality, detailed`;

      const width = aspectRatio === '9:16' ? 576 : 1024;
      const height = aspectRatio === '9:16' ? 1024 : 576;

      const hordeBody = {
        prompt: finalPrompt,
        params: {
          width,
          height,
          steps: 20,
          n: 1,
        },
        models: ['AlbedoBase XL (SDXL)', 'Deliberate', 'stable_diffusion'],
        nsfw: false,
        censor_nsfw: true,
        r2: true,
      };

      const upstream = await fetch(`${AI_HORDE_BASE}/generate/async`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: apiKey,
          'Client-Agent': AI_HORDE_CLIENT_AGENT,
        },
        body: JSON.stringify(hordeBody),
      });

      const data = (await upstream.json().catch(() => ({}))) as {
        id?: string;
        kudos?: number;
        message?: string;
        rc?: string;
      };

      if (!upstream.ok || !data.id) {
        res.status(upstream.status || 502).json({
          error:
            data.message ||
            'AI Horde no pudo iniciar la generación de esta escena.',
          rc: data.rc,
        });
        return;
      }

      res.json({ id: data.id, kudos: data.kudos });
    } catch (error) {
      const msg =
        error instanceof Error ? error.message : 'Error conectando con AI Horde.';
      res.status(502).json({ error: msg });
    }
  });

  // Poll AI Horde generation status by job ID
  app.get('/api/horde/status/:id', async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id || '').trim();
      if (!id || !/^[a-zA-Z0-9_-]{6,80}$/.test(id)) {
        res.status(400).json({ error: 'ID de trabajo AI Horde inválido.' });
        return;
      }

      const upstream = await fetch(`${AI_HORDE_BASE}/generate/status/${id}`, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'Client-Agent': AI_HORDE_CLIENT_AGENT,
        },
      });

      const data = (await upstream.json().catch(() => ({}))) as {
        done?: boolean;
        faulted?: boolean;
        is_possible?: boolean;
        wait_time?: number;
        queue_position?: number;
        processing?: number;
        waiting?: number;
        finished?: number;
        generations?: Array<{
          img?: string;
          seed?: string;
          censored?: boolean;
          model?: string;
        }>;
        message?: string;
      };

      if (!upstream.ok) {
        res.status(upstream.status || 502).json({
          error: data.message || 'No se pudo consultar el estado en AI Horde.',
        });
        return;
      }

      res.json(data);
    } catch (error) {
      const msg =
        error instanceof Error
          ? error.message
          : 'Error consultando estado en AI Horde.';
      res.status(502).json({ error: msg });
    }
  });

  // Same-origin image proxy allowlisted to AI Horde R2 hosts so HTML5 canvas export never taints
  app.get('/api/proxy-image', async (req: Request, res: Response) => {
    try {
      const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
      if (!rawUrl) {
        res.status(400).json({ error: 'Falta parámetro url.' });
        return;
      }

      let parsed: URL;
      try {
        parsed = new URL(rawUrl);
      } catch {
        res.status(400).json({ error: 'URL inválida.' });
        return;
      }

      if (parsed.protocol !== 'https:' || !isAllowedHordeImageHost(parsed.hostname)) {
        res.status(403).json({ error: 'Dominio de imagen no permitido.' });
        return;
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 30000);

      const upstream = await fetch(parsed.toString(), {
        signal: controller.signal,
        headers: {
          Accept: 'image/*,*/*;q=0.8',
          'User-Agent': AI_HORDE_CLIENT_AGENT,
        },
      });
      clearTimeout(timeout);

      if (!upstream.ok) {
        res.status(upstream.status).json({ error: 'No se pudo cargar la imagen.' });
        return;
      }

      const contentType = upstream.headers.get('content-type') || 'image/webp';
      if (!contentType.startsWith('image/')) {
        res.status(502).json({ error: 'Respuesta no válida de imagen.' });
        return;
      }

      const buffer = Buffer.from(await upstream.arrayBuffer());
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(buffer);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Error al obtener imagen.';
      res.status(504).json({ error: msg });
    }
  });

  // Free-tier Gemini Flash Lite TTS route used during .webm export to embed deep male Spanish narration
  app.post('/api/tts', async (req: Request, res: Response) => {
    try {
      const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
      const voiceName =
        typeof req.body?.voiceName === 'string' &&
        ['Charon', 'Fenrir', 'Puck', 'Kore', 'Zephyr'].includes(req.body.voiceName)
          ? req.body.voiceName
          : 'Charon';

      if (!text || text.length > 1400) {
        res.status(400).json({ error: 'Texto inválido para narración.' });
        return;
      }

      const ttsAi = getTtsClient();
      const response = await ttsAi.models.generateContent({
        model: 'gemini-3.8-flash-lite-tts',
        contents: [
          {
            role: 'user',
            parts: [
              {
                text,
                speechMetadata: {
                  style:
                    'Voz masculina grave, pausada, natural y autoritativa de narrador de documental en español neutro para YouTube',
                },
              },
            ],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName },
            },
          },
        },
      });

      const base64Audio =
        response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;

      if (!base64Audio) {
        res.status(502).json({ error: 'No se recibió audio del servicio TTS.' });
        return;
      }

      const wavBuffer = Buffer.from(base64Audio, 'base64');
      res.setHeader('Content-Type', 'audio/wav');
      res.setHeader('Cache-Control', 'no-store');
      res.send(wavBuffer);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error TTS';
      const status =
        message.includes('429') || message.includes('RESOURCE_EXHAUSTED')
          ? 429
          : 500;
      res.status(status).json({ error: message });
    }
  });

  // Documentary script parser: verbatim Narrador: extraction, 12-15s scene splitting, safe English prompts
  app.post('/api/parse-script', async (req: Request, res: Response) => {
    try {
      const body = req.body as Partial<GenerateVideoRequest>;
      const rawScript = typeof body.script === 'string' ? body.script.trim() : '';
      const styleId = body.styleId as VisualStyleId;
      const aspectRatio: AspectRatioFormat =
        body.aspectRatio === '9:16' ? '9:16' : '16:9';
      const titleHint =
        typeof body.titleHint === 'string' ? body.titleHint.trim().slice(0, 120) : '';

      if (!rawScript || rawScript.length < 15) {
        res.status(400).json({
          error:
            'Pega un guion más completo (mínimo 15 caracteres) para generar el documental.',
        });
        return;
      }

      if (rawScript.length > 32000) {
        res.status(400).json({
          error: 'El guion supera el límite máximo de 32,000 caracteres.',
        });
        return;
      }

      if (!STYLE_DIRECTIVES[styleId]) {
        res.status(400).json({ error: 'Estilo visual no válido.' });
        return;
      }

      const styleInfo = STYLE_DIRECTIVES[styleId];

      const systemInstruction = [
        'Eres un director y editor de documentales para YouTube experto en ritmo audiovisual.',
        'Recibirás un guion completo dividido por bloques de tiempo, indicaciones visuales tipo "(Visual: ...)" o "[Visual: ...]" y texto de "Narrador:".',
        '',
        'REGLAS ESTRICTAS:',
        '1. EXTRAE "Narrador:" PALABRA POR PALABRA: Copia en "narration" el texto exacto del narrador SIN modificar, resumir, reescribir ni omitir una sola palabra. Excluye únicamente encabezados, bloques de tiempo (ej. 00:00 - 00:30), indicaciones "(Visual: ...)" / "[Visual: ...]" y la etiqueta "Narrador:". Si unimos todos los campos "narration" en orden, debe obtenerse el texto hablado completo y fiel del guion.',
        '2. ESCENAS CORTAS DE 12 A 15 SEGUNDOS: Divide el guion en escenas cortas de aproximadamente 12 a 15 segundos cada una (~26 a 38 palabras de narración en español por escena) para que las imágenes cambien seguido y mantengan la retención. Si un bloque de tiempo del usuario dura 30 o 45 segundos, subdivídelo en 2 o 3 escenas de 12-15 s variando el encuadre visual en cada una. Soporta guiones largos de 4:30 min o más (hasta 45 escenas).',
        '3. PROMPTS VISUALES EN INGLÉS 100% SEGUROS (SFW): Toma cada indicación "(Visual: ...)" (y el contexto de la narración) y redáctala en "imagePromptEn" EXCLUSIVAMENTE en inglés, muy descriptiva (sujeto, acción, plano cinematográfico, iluminación, atmósfera, época, colores) e integrada con "visualContinuity". EVITA CUALQUIER palabra violenta, sangrienta, bélica explícita, de armas, muerte gráfica, drogas o sensible (no uses blood, gore, murder, kill, weapon, gun, knife, corpse, war, explosion, wound, nude, suicide). Si el guion trata un hecho oscuro, histórico o dramático, usa metáforas visuales elegantes y seguras (cielos tormentosos, mapas antiguos, siluetas sobrias, arquitectura en penumbra, niebla, velas, archivos históricos). Sin texto dentro de la imagen.',
        '4. MOVIMIENTO DE CÁMARA: Alterna "cameraMotion" entre: zoom-in, zoom-out, pan-left, pan-right, drift-up.',
      ].join('\n');

      const userPrompt = [
        titleHint ? `Título del documental: "${titleHint}"` : '',
        `Estilo visual seleccionado: ${styleInfo.label}.`,
        'Procesa el siguiente guion completo:',
        '--- GUION ---',
        rawScript,
        '--- FIN DEL GUION ---',
      ]
        .filter(Boolean)
        .join('\n');

      const responseSchema = {
        type: Type.OBJECT,
        properties: {
          title: {
            type: Type.STRING,
            description: 'Título cinematográfico del documental en español.',
          },
          synopsis: {
            type: Type.STRING,
            description: 'Resumen breve de 1 a 2 frases en español.',
          },
          visualContinuity: {
            type: Type.STRING,
            description:
              'Guía en inglés (25-45 palabras) con época, paleta de color, estética y sujetos recurrentes para coherencia visual (100% apto para todo público).',
          },
          scenes: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                title: {
                  type: Type.STRING,
                  description: 'Título corto de la escena en español (2-5 palabras).',
                },
                timestampLabel: {
                  type: Type.STRING,
                  description: 'Bloque de tiempo (ej. 00:00 - 00:14).',
                },
                visualCueEs: {
                  type: Type.STRING,
                  description: 'Indicación visual original resumida en español.',
                },
                narration: {
                  type: Type.STRING,
                  description:
                    'Texto exacto palabra por palabra de Narrador: para esta escena (sin etiquetas ni acotaciones).',
                },
                imagePromptEn: {
                  type: Type.STRING,
                  description:
                    'Detailed, descriptive, 100% safe family-friendly English visual prompt (30-55 words), no violent/bloody/sensitive words, no text inside image.',
                },
                cameraMotion: {
                  type: Type.STRING,
                  description:
                    'Uno de: zoom-in, zoom-out, pan-left, pan-right, drift-up.',
                },
                mood: {
                  type: Type.STRING,
                  description: 'Tono o atmósfera breve en español.',
                },
                estimatedSeconds: {
                  type: Type.INTEGER,
                  description: 'Duración estimada en segundos (idealmente 12 a 15).',
                },
              },
              required: [
                'title',
                'narration',
                'imagePromptEn',
                'cameraMotion',
                'mood',
                'estimatedSeconds',
              ],
            },
          },
        },
        required: ['title', 'synopsis', 'visualContinuity', 'scenes'],
      };

      let parsed: RawGeminiDocumentary | null = null;
      let usedModel = '';
      let lastGeminiError: unknown = null;

      // Try gemini-2.5-flash (3 attempts, 3s apart on 503/429), then fallback to gemini-2.5-flash-lite (3 attempts, 3s apart)
      if (process.env.GEMINI_API_KEY) {
        const ai = getGeminiClient();
        for (const modelName of GEMINI_SCRIPT_MODELS) {
          try {
            const response = await runGeminiModelWithRetries(modelName, () =>
              ai.models.generateContent({
                model: modelName,
                contents: userPrompt,
                config: {
                  systemInstruction,
                  responseMimeType: 'application/json',
                  responseSchema,
                },
              })
            );
            const rawText = (response.text ?? '').trim();
            if (rawText) {
              const candidate = JSON.parse(rawText) as RawGeminiDocumentary;
              if (Array.isArray(candidate.scenes) && candidate.scenes.length > 0) {
                parsed = candidate;
                usedModel = modelName;
                break;
              }
            }
          } catch (err) {
            lastGeminiError = err;
            const msg = err instanceof Error ? err.message : String(err ?? '');
            // Auth errors should propagate clearly unless user wants offline fallback on 503/429
            if (msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED')) {
              res.status(403).json({
                error:
                  'No se pudo validar la clave de Gemini API. Revisa Settings > Secrets.',
              });
              return;
            }
            // Continue to next model (e.g. gemini-2.5-flash-lite)
          }
        }
      }

      // If both Gemini models were saturated (503/429) or unavailable after retries, use local JS parser backup
      if (!parsed) {
        console.warn(
          '[DocuMaker] Servidores de Gemini saturados o sin respuesta tras reintentos. Usando parser local de respaldo.',
          lastGeminiError instanceof Error ? lastGeminiError.message : ''
        );
        const localProject = parseScriptLocally({
          script: rawScript,
          styleId,
          aspectRatio,
          titleHint: titleHint || undefined,
        });
        res.json({
          project: localProject,
          parserMode: 'local-fallback',
        });
        return;
      }

      const rawScenes = parsed.scenes ?? [];
      const continuityEn = sanitizePromptForSafety(parsed.visualContinuity ?? '');
      let runningSeconds = 0;

      const scenes: SceneItem[] = rawScenes
        .slice(0, 45)
        .filter((s) => (s.narration ?? '').trim().length > 0)
        .map((scene, idx) => {
          const narration = (scene.narration ?? '').trim();
          const modelSec = Number(scene.estimatedSeconds);
          const estimatedSeconds =
            Number.isFinite(modelSec) && modelSec >= 9 && modelSec <= 18
              ? Math.round(modelSec)
              : estimateNarrationSeconds(narration);

          const startSec = runningSeconds;
          runningSeconds += estimatedSeconds;

          const timestampLabel = `${formatTimestamp(startSec)} - ${formatTimestamp(
            runningSeconds
          )}`;

          const seed = generateRandomSeed();
          const safeScenePrompt = sanitizePromptForSafety(scene.imagePromptEn ?? '');
          const promptVisualIngles = sanitizePromptForSafety(
            [
              safeScenePrompt,
              continuityEn ? `consistent style: ${continuityEn}` : '',
              styleInfo.promptEn,
            ]
              .filter(Boolean)
              .join(', ')
          );

          const cameraMotion: CameraMotion =
            VALID_MOTIONS[idx % VALID_MOTIONS.length];

          return {
            index: idx + 1,
            title: (scene.title ?? `Escena ${idx + 1}`).trim(),
            timestampLabel,
            visualCueEs: (scene.visualCueEs ?? '').trim() || undefined,
            narration,
            imagePromptEn: promptVisualIngles,
            imageUrl: '', // Populated asynchronously via AI Horde
            seed,
            cameraMotion,
            mood: (scene.mood ?? 'Documental').trim(),
            estimatedSeconds,
          };
        });

      if (scenes.length === 0) {
        const localProject = parseScriptLocally({
          script: rawScript,
          styleId,
          aspectRatio,
          titleHint: titleHint || undefined,
        });
        res.json({
          project: localProject,
          parserMode: 'local-fallback',
        });
        return;
      }

      const project: VideoProject = {
        id: `doc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        title: titleHint || (parsed.title ?? 'Documental sin título').trim(),
        synopsis: (parsed.synopsis ?? '').trim(),
        originalScript: rawScript,
        styleId,
        aspectRatio,
        visualContinuity: continuityEn,
        totalEstimatedSeconds: runningSeconds,
        scenes,
        createdAt: Date.now(),
      };

      res.json({ project, parserMode: usedModel });
    } catch (error: unknown) {
      console.error('Error parsing documentary script:', error);
      // Even on unexpected server error (e.g. JSON parse edge case or timeout), use local backup so the user is never blocked
      const body = req.body as Partial<GenerateVideoRequest>;
      const rawScript = typeof body.script === 'string' ? body.script.trim() : '';
      const styleId = (
        STYLE_DIRECTIVES[body.styleId as VisualStyleId]
          ? body.styleId
          : 'documental-cinematografico'
      ) as VisualStyleId;
      const titleHint =
        typeof body.titleHint === 'string' ? body.titleHint.trim().slice(0, 120) : '';

      const aspectRatio: AspectRatioFormat =
        body.aspectRatio === '9:16' ? '9:16' : '16:9';
      if (rawScript.length >= 15) {
        const localProject = parseScriptLocally({
          script: rawScript,
          styleId,
          aspectRatio,
          titleHint: titleHint || undefined,
        });
        res.json({ project: localProject, parserMode: 'local-fallback' });
        return;
      }

      res.status(500).json({
        error:
          error instanceof Error
            ? error.message
            : 'Error inesperado al procesar el guion.',
      });
    }
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`DocuMaker AI server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
