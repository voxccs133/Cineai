export type VisualStyleId =
  | 'documental-cinematografico'
  | 'ilustracion-realista'
  | 'comic-novela-grafica'
  | 'pintura-digital';

export type AspectRatioFormat = '16:9' | '9:16';

export type AmbientMusicMood = 'suspenso' | 'epico' | 'misterio' | 'none';

export type SubtitleStyleMode = 'glass' | 'outline';

export type CameraMotion =
  | 'zoom-in'
  | 'zoom-out'
  | 'pan-left'
  | 'pan-right';

export interface SceneItem {
  index: number;
  title: string;
  timestampLabel: string;
  visualCueEs?: string;
  narration: string;
  imagePromptEn: string;
  imageUrl: string;
  seed: number;
  cameraMotion: CameraMotion;
  mood: string;
  estimatedSeconds: number;
}

export interface VideoProject {
  id: string;
  title: string;
  synopsis: string;
  originalScript: string;
  styleId: VisualStyleId;
  aspectRatio: AspectRatioFormat;
  visualContinuity: string;
  totalEstimatedSeconds: number;
  scenes: SceneItem[];
  createdAt: number;
}

export interface StudioSettings {
  hordeApiKey: string;
  defaultAspectRatio: AspectRatioFormat;
  defaultMusicMood: AmbientMusicMood;
  defaultMusicVolume: number; // 0..1
  defaultSubtitleStyle: SubtitleStyleMode;
  defaultDeepPitch: boolean;
}

export interface GenerateVideoRequest {
  script: string;
  styleId: VisualStyleId;
  aspectRatio?: AspectRatioFormat;
  titleHint?: string;
}
