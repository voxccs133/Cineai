import type { StudioSettings, VideoProject } from '../types/story';

const STORAGE_KEY = 'documaker_ai_projects_v3';
const SETTINGS_KEY = 'cinestudio_ai_settings_v1';
const LEGACY_HORDE_KEY = 'documaker_ai_horde_key_v1';
const MAX_SAVED_PROJECTS = 24;

export const DEFAULT_STUDIO_SETTINGS: StudioSettings = {
  hordeApiKey: '',
  defaultAspectRatio: '16:9',
  defaultMusicMood: 'misterio',
  defaultMusicVolume: 0.35,
  defaultSubtitleStyle: 'glass',
  defaultDeepPitch: true,
};

export function loadStudioSettings(): StudioSettings {
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    const legacyKey = window.localStorage.getItem(LEGACY_HORDE_KEY) ?? '';
    if (!raw) {
      return { ...DEFAULT_STUDIO_SETTINGS, hordeApiKey: legacyKey };
    }
    const parsed = JSON.parse(raw) as Partial<StudioSettings>;
    return {
      hordeApiKey:
        typeof parsed.hordeApiKey === 'string' ? parsed.hordeApiKey : legacyKey,
      defaultAspectRatio:
        parsed.defaultAspectRatio === '9:16' ? '9:16' : '16:9',
      defaultMusicMood:
        parsed.defaultMusicMood === 'suspenso' ||
        parsed.defaultMusicMood === 'epico' ||
        parsed.defaultMusicMood === 'misterio' ||
        parsed.defaultMusicMood === 'none'
          ? parsed.defaultMusicMood
          : 'misterio',
      defaultMusicVolume:
        typeof parsed.defaultMusicVolume === 'number' &&
        Number.isFinite(parsed.defaultMusicVolume)
          ? Math.max(0, Math.min(1, parsed.defaultMusicVolume))
          : 0.35,
      defaultSubtitleStyle:
        parsed.defaultSubtitleStyle === 'outline' ? 'outline' : 'glass',
      defaultDeepPitch:
        typeof parsed.defaultDeepPitch === 'boolean'
          ? parsed.defaultDeepPitch
          : true,
    };
  } catch {
    return { ...DEFAULT_STUDIO_SETTINGS };
  }
}

export function saveStudioSettings(settings: StudioSettings): void {
  try {
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    if (settings.hordeApiKey.trim()) {
      window.localStorage.setItem(LEGACY_HORDE_KEY, settings.hordeApiKey.trim());
    } else {
      window.localStorage.removeItem(LEGACY_HORDE_KEY);
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function loadProjectHistory(): VideoProject[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is VideoProject =>
          item &&
          typeof item.id === 'string' &&
          typeof item.title === 'string' &&
          Array.isArray(item.scenes) &&
          item.scenes.length > 0
      )
      .map((item) => ({
        ...item,
        aspectRatio: item.aspectRatio === '9:16' ? '9:16' : '16:9',
        scenes: item.scenes.map((s, idx) => ({
          ...s,
          cameraMotion:
            s.cameraMotion === 'zoom-in' ||
            s.cameraMotion === 'zoom-out' ||
            s.cameraMotion === 'pan-left' ||
            s.cameraMotion === 'pan-right'
              ? s.cameraMotion
              : (['zoom-in', 'pan-right', 'zoom-out', 'pan-left'] as const)[
                  idx % 4
                ],
        })),
      }));
  } catch {
    return [];
  }
}

export function saveProjectToHistory(project: VideoProject): VideoProject[] {
  const existing = loadProjectHistory().filter((p) => p.id !== project.id);
  const updated = [project, ...existing].slice(0, MAX_SAVED_PROJECTS);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
  } catch {
    // Ignore quota errors in private mode
  }
  return updated;
}

export function removeProjectFromHistory(projectId: string): VideoProject[] {
  const updated = loadProjectHistory().filter((p) => p.id !== projectId);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
  } catch {
    // Ignore storage errors
  }
  return updated;
}

export function formatTime(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Estimates spoken words by ignoring bracketed/parenthesized visual cues & timestamps.
 */
export function estimateScriptStats(rawScript: string): {
  spokenWords: number;
  estimatedSeconds: number;
  estimatedScenes: number;
} {
  const stripped = rawScript
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/^\s*(NARRADOR|VOZ EN OFF|LOCUTOR|ESCENA\s*\d+)\s*:?/gim, ' ')
    .replace(/\b\d{1,2}:\d{2}(\s*-\s*\d{1,2}:\d{2})?\b/g, ' ')
    .trim();

  const words = stripped ? stripped.split(/\s+/).filter(Boolean).length : 0;
  const seconds = words > 0 ? Math.max(12, Math.round(words / 2.3)) : 0;
  const scenes = words > 0 ? Math.max(1, Math.min(45, Math.round(seconds / 13.5))) : 0;

  return {
    spokenWords: words,
    estimatedSeconds: seconds,
    estimatedScenes: scenes,
  };
}
