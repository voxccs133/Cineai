import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  Check,
  ClipboardPaste,
  Download,
  FileEdit,
  Film,
  FolderOpen,
  HardDrive,
  KeyRound,
  Monitor,
  Music,
  Play,
  RotateCcw,
  Settings,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Subtitles,
  Trash2,
  X,
} from 'lucide-react';
import {
  getStylePreset,
  HERO_BACKDROP_URL,
  SAMPLE_SCRIPTS,
  VISUAL_STYLES,
} from '../data/presets';
import type {
  AspectRatioFormat,
  StudioSettings,
  VideoProject,
  VisualStyleId,
} from '../types/story';
import { MUSIC_MOOD_OPTIONS } from '../utils/ambientMusic';
import {
  clearAllImageCache,
  getImageCacheStats,
  loadCoverThumbnailFromDb,
  type GenerationJobRecord,
} from '../utils/imageDb';
import {
  estimateScriptStats,
  formatBytes,
  formatTime,
} from '../utils/storage';

export type StudioTab = 'create' | 'library' | 'settings';

interface HomeViewProps {
  activeTab: StudioTab;
  onTabChange: (tab: StudioTab) => void;
  titleHint: string;
  onTitleHintChange: (value: string) => void;
  script: string;
  onScriptChange: (value: string) => void;
  styleId: VisualStyleId;
  onStyleChange: (id: VisualStyleId) => void;
  aspectRatio: AspectRatioFormat;
  onAspectRatioChange: (ratio: AspectRatioFormat) => void;
  settings: StudioSettings;
  onUpdateSettings: (next: StudioSettings) => void;
  onGenerate: () => void;
  error: string | null;
  onClearError: () => void;
  history: VideoProject[];
  onOpenProject: (project: VideoProject, autoOpenExport?: boolean) => void;
  onEditProject: (project: VideoProject) => void;
  onDeleteProject: (projectId: string) => void;
  pendingJob?: GenerationJobRecord | null;
  onResumePendingJob?: (job: GenerationJobRecord) => void;
  onDiscardPendingJob?: (job: GenerationJobRecord) => void;
}

function formatDateShort(ts: number): string {
  try {
    return new Intl.DateTimeFormat('es-ES', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }).format(new Date(ts));
  } catch {
    return '';
  }
}

export function HomeView({
  activeTab,
  onTabChange,
  titleHint,
  onTitleHintChange,
  script,
  onScriptChange,
  styleId,
  onStyleChange,
  aspectRatio,
  onAspectRatioChange,
  settings,
  onUpdateSettings,
  onGenerate,
  error,
  onClearError,
  history,
  onOpenProject,
  onEditProject,
  onDeleteProject,
  pendingJob,
  onResumePendingJob,
  onDiscardPendingJob,
}: HomeViewProps) {
  const [coverMap, setCoverMap] = useState<Record<string, string>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [cacheStats, setCacheStats] = useState<{ count: number; totalBytes: number }>({
    count: 0,
    totalBytes: 0,
  });
  const [cacheClearedMsg, setCacheClearedMsg] = useState(false);
  const [keySavedFlash, setKeySavedFlash] = useState(false);

  const stats = useMemo(() => estimateScriptStats(script), [script]);

  // Load IndexedDB cover thumbnails for saved movies when viewing library
  useEffect(() => {
    if (activeTab !== 'library' || history.length === 0) return;
    let cancelled = false;
    const createdUrls: string[] = [];

    const loadAll = async () => {
      const next: Record<string, string> = {};
      for (const proj of history) {
        if (cancelled) break;
        const url = await loadCoverThumbnailFromDb(proj.id);
        if (url) {
          createdUrls.push(url);
          next[proj.id] = url;
        }
      }
      if (!cancelled) {
        setCoverMap((prev) => {
          Object.values(prev).forEach((u) => URL.revokeObjectURL(u));
          return next;
        });
      } else {
        createdUrls.forEach((u) => URL.revokeObjectURL(u));
      }
    };

    void loadAll();
    return () => {
      cancelled = true;
    };
  }, [activeTab, history]);

  // Cleanup cover blob URLs on unmount
  useEffect(() => {
    return () => {
      Object.values(coverMap).forEach((u) => URL.revokeObjectURL(u));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Load IndexedDB cache stats when viewing Settings
  useEffect(() => {
    if (activeTab !== 'settings') return;
    let cancelled = false;
    void getImageCacheStats().then((res) => {
      if (!cancelled) setCacheStats(res);
    });
    return () => {
      cancelled = true;
    };
  }, [activeTab]);

  const handlePasteClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        onScriptChange(text);
        if (error) onClearError();
      }
    } catch {
      // Clipboard API may be blocked in some iframes
    }
  };

  const handleClearCache = async () => {
    await clearAllImageCache();
    setCacheStats({ count: 0, totalBytes: 0 });
    Object.values(coverMap).forEach((u) => URL.revokeObjectURL(u));
    setCoverMap({});
    setCacheClearedMsg(true);
    window.setTimeout(() => setCacheClearedMsg(false), 3000);
  };

  const tabs: Array<{ id: StudioTab; label: string; shortLabel: string; icon: typeof Film; count?: number }> = [
    { id: 'create', label: 'Crear Película', shortLabel: 'Crear', icon: Sparkles },
    {
      id: 'library',
      label: 'Mis Películas Guardadas',
      shortLabel: 'Guardadas',
      icon: FolderOpen,
      count: history.length,
    },
    { id: 'settings', label: 'Ajustes', shortLabel: 'Ajustes', icon: Settings },
  ];

  return (
    <div className="min-h-screen bg-[#07080b] text-zinc-100 relative overflow-x-hidden">
      {/* Atmospheric cinema backdrop glow */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden="true">
        <img
          src={HERO_BACKDROP_URL}
          alt=""
          className="w-full h-[540px] object-cover opacity-[0.09] blur-2xl scale-105"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-[#07080b]/40 via-[#07080b]/92 to-[#07080b]" />
        <div className="absolute -top-40 left-1/2 -translate-x-1/2 w-[780px] h-[360px] rounded-full bg-rose-600/12 blur-[120px]" />
      </div>

      {/* 3-Zone Streaming Studio Top Bar */}
      <header className="sticky top-0 z-40 h-16 bg-[#090b10]/80 backdrop-blur-xl border-b border-white/[0.07]">
        <div className="max-w-7xl mx-auto h-full px-3 sm:px-6 flex items-center justify-between gap-3">
          {/* Left: Brand Logo */}
          <button
            type="button"
            onClick={() => onTabChange('create')}
            className="flex items-center gap-2.5 shrink-0 cursor-pointer group"
          >
            <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-rose-500 to-rose-700 flex items-center justify-center shadow-lg shadow-rose-900/40 ring-1 ring-white/20 group-hover:scale-105 transition-transform">
              <Film className="w-4.5 h-4.5 text-white" aria-hidden="true" />
            </span>
            <span className="font-display text-base sm:text-lg font-bold tracking-tight text-white whitespace-nowrap">
              CineStudio <span className="text-rose-400">AI</span>
            </span>
          </button>

          {/* Center: Animated Tab Navigation */}
          <nav
            aria-label="Navegación principal"
            className="flex items-center gap-1 sm:gap-2 overflow-x-auto no-scrollbar"
          >
            {tabs.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onTabChange(tab.id)}
                  className={`relative min-h-[40px] px-2.5 sm:px-4 rounded-xl text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 sm:gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isActive
                      ? 'text-white'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {isActive && (
                    <motion.span
                      layoutId="activeStudioTab"
                      transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                      className="absolute inset-0 rounded-xl bg-white/[0.08] border border-white/[0.12] shadow-inner"
                    />
                  )}
                  <Icon className="w-4 h-4 relative z-10" aria-hidden="true" />
                  <span className="hidden md:inline relative z-10">{tab.label}</span>
                  <span className="md:hidden relative z-10">{tab.shortLabel}</span>
                  {typeof tab.count === 'number' && tab.count > 0 && (
                    <span className="relative z-10 text-[11px] font-mono tabular-nums text-rose-300">
                      ({tab.count})
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Right: Quick Action */}
          <div className="hidden lg:flex items-center gap-3 shrink-0">
            <span className="text-xs text-zinc-400 tabular-nums whitespace-nowrap">
              {aspectRatio} · AI Horde gratis
            </span>
          </div>
        </div>
      </header>

      <main className="relative z-10 max-w-7xl mx-auto px-3 sm:px-6 py-7 sm:py-10">
        {/* Recovery banner for interrupted generation (estado: "generando" in IndexedDB) */}
        <AnimatePresence>
          {pendingJob && onResumePendingJob && (
            <motion.div
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              role="region"
              aria-label="Recuperar generación interrumpida"
              className="mb-6 studio-glass rounded-2xl p-4 sm:p-5 border border-amber-500/40 bg-amber-950/25 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
            >
              <div className="flex items-start gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-400/35 text-amber-300 flex items-center justify-center shrink-0">
                  <RotateCcw className="w-5 h-5" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-white truncate">
                    Película incompleta detectada: {pendingJob.project.title}
                  </p>
                  <p className="text-xs text-amber-100/80 mt-0.5 tabular-nums">
                    Quedaron {pendingJob.completedIndices.length} de{' '}
                    {pendingJob.totalScenes} escenas guardadas en IndexedDB. Podés
                    continuar exactamente donde se detuvo.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onResumePendingJob(pendingJob)}
                  className="min-h-[40px] px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-zinc-950 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                  Reanudar generación
                </button>
                {onDiscardPendingJob && (
                  <button
                    type="button"
                    onClick={() => onDiscardPendingJob(pendingJob)}
                    className="min-h-[40px] px-3 rounded-xl bg-white/[0.06] hover:bg-rose-950/60 border border-white/[0.1] text-xs font-medium text-zinc-300 hover:text-rose-200 transition-colors whitespace-nowrap cursor-pointer"
                  >
                    Descartar
                  </button>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence mode="wait">
          {activeTab === 'create' && (
            <motion.section
              key="tab-create"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.24, ease: 'easeOut' }}
              className="space-y-8"
            >
              {/* Animated Hero Header */}
              <div className="max-w-3xl">
                <p className="text-xs font-medium tracking-wider uppercase text-rose-400/90 mb-2.5">
                  Estudio de producción · Streaming instantáneo · Exportación WebM
                </p>
                <h1 className="font-display text-3xl sm:text-5xl font-bold text-white tracking-tight leading-[1.08]">
                  Convierte tu guion en una película narrada
                </h1>
                <p className="mt-3 text-sm sm:text-base text-zinc-400 leading-relaxed">
                  Pega tu guion con bloques de tiempo, indicaciones visuales y texto de{' '}
                  <span className="text-zinc-200 font-medium">Narrador:</span>. Respetamos cada
                  palabra, generamos imágenes gratuitas con IA y comenzamos a reproducir en cuanto
                  las primeras 2 escenas estén listas.
                </p>
              </div>

              {/* Error banner */}
              <AnimatePresence>
                {error && (
                  <motion.div
                    initial={{ opacity: 0, y: -8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -8 }}
                    role="alert"
                    className="rounded-xl bg-rose-950/60 border border-rose-500/40 backdrop-blur-md px-4 py-3 flex items-start justify-between gap-3 text-sm text-rose-100"
                  >
                    <div className="flex items-start gap-2.5">
                      <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                      <span>{error}</span>
                    </div>
                    <button
                      type="button"
                      onClick={onClearError}
                      aria-label="Cerrar aviso"
                      className="text-rose-300 hover:text-white cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Main Studio Composer Grid */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                {/* Left Column: Script Editor Card */}
                <div className="lg:col-span-7 space-y-5">
                  <div className="studio-glass rounded-2xl p-4 sm:p-6 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label
                        htmlFor="project-title-input"
                        className="text-xs font-semibold uppercase tracking-wider text-zinc-400"
                      >
                        Título de la película (opcional)
                      </label>
                      <span className="text-xs text-zinc-500">
                        Si lo dejas vacío, se detecta del guion
                      </span>
                    </div>
                    <input
                      id="project-title-input"
                      type="text"
                      value={titleHint}
                      onChange={(e) => onTitleHintChange(e.target.value)}
                      placeholder="Ej. Los secretos de la Biblioteca de Alejandría"
                      maxLength={120}
                      className="w-full rounded-xl bg-black/45 border border-white/[0.09] focus:border-rose-500/60 px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-500 transition-colors"
                    />

                    <div className="pt-2 flex flex-wrap items-center justify-between gap-2">
                      <label
                        htmlFor="script-editor-textarea"
                        className="text-xs font-semibold uppercase tracking-wider text-zinc-400"
                      >
                        Guion completo
                      </label>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handlePasteClipboard()}
                          className="px-2.5 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs text-zinc-200 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <ClipboardPaste className="w-3.5 h-3.5" aria-hidden="true" />
                          Pegar
                        </button>
                        {script.length > 0 && (
                          <button
                            type="button"
                            onClick={() => onScriptChange('')}
                            className="px-2.5 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-xs text-zinc-400 hover:text-white transition-colors cursor-pointer"
                          >
                            Limpiar
                          </button>
                        )}
                      </div>
                    </div>

                    <textarea
                      id="script-editor-textarea"
                      value={script}
                      onChange={(e) => {
                        onScriptChange(e.target.value);
                        if (error) onClearError();
                      }}
                      rows={12}
                      placeholder={`[0:00 - 0:15]\n(Visual: Plano aéreo cinematográfico de una antigua ciudad al amanecer entre la niebla dorada)\nNarrador: Hace más de dos mil años comenzó una historia que cambiaría el rumbo de la humanidad...\n\n[0:15 - 0:30]\n(Visual: Primer plano de un mapa antiguo de papiro iluminado por una lámpara cálida)\nNarrador: ...`}
                      className="w-full rounded-xl bg-black/50 border border-white/[0.09] focus:border-rose-500/60 p-4 text-sm text-zinc-100 placeholder:text-zinc-600 leading-relaxed resize-y min-h-[260px] font-sans transition-colors"
                    />

                    {/* Unboxed clean metadata strip */}
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400 tabular-nums pt-1">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                        <span>{stats.spokenWords} palabras narradas</span>
                        <span aria-hidden="true">·</span>
                        <span>~{stats.estimatedScenes} escenas (12–15 s)</span>
                        <span aria-hidden="true">·</span>
                        <span>Duración est. {formatTime(stats.estimatedSeconds)}</span>
                      </div>
                      <span className="text-zinc-500">Narración palabra por palabra</span>
                    </div>
                  </div>

                  {/* Sample Scripts Row */}
                  <div className="space-y-2.5">
                    <p className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                      Guiones de ejemplo listos para probar
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {SAMPLE_SCRIPTS.map((sample) => (
                        <button
                          key={sample.id}
                          type="button"
                          onClick={() => {
                            onTitleHintChange(sample.title);
                            onScriptChange(sample.script);
                            onStyleChange(sample.styleId);
                            if (error) onClearError();
                          }}
                          className="studio-glass studio-glass-hover rounded-xl p-3.5 text-left cursor-pointer"
                        >
                          <p className="text-sm font-semibold text-white line-clamp-1">
                            {sample.title}
                          </p>
                          <p className="text-xs text-zinc-400 mt-1 tabular-nums">
                            {sample.category} · {sample.estimatedLabel}
                          </p>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Right Column: Format, Style & Launch CTA */}
                <div className="lg:col-span-5 space-y-5">
                  {/* Video Format Selector */}
                  <div className="studio-glass rounded-2xl p-4 sm:p-5 space-y-3.5">
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                      1. Formato del video
                    </h2>
                    <div className="grid grid-cols-2 gap-3">
                      {(
                        [
                          {
                            id: '16:9' as const,
                            title: 'Horizontal 16:9',
                            subtitle: 'YouTube / PC',
                            res: '1280×720',
                            icon: Monitor,
                          },
                          {
                            id: '9:16' as const,
                            title: 'Vertical 9:16',
                            subtitle: 'Shorts / TikTok / Celular',
                            res: '720×1280',
                            icon: Smartphone,
                          },
                        ] as const
                      ).map((fmt) => {
                        const Icon = fmt.icon;
                        const active = aspectRatio === fmt.id;
                        return (
                          <button
                            key={fmt.id}
                            type="button"
                            onClick={() => onAspectRatioChange(fmt.id)}
                            aria-pressed={active}
                            className={`relative rounded-xl p-3.5 text-left border transition-all cursor-pointer ${
                              active
                                ? 'bg-rose-600/15 border-rose-500/80 shadow-lg shadow-rose-950/40'
                                : 'bg-black/35 border-white/[0.08] hover:border-white/20'
                            }`}
                          >
                            <div className="flex items-center justify-between mb-2">
                              <Icon
                                className={`w-5 h-5 ${
                                  active ? 'text-rose-400' : 'text-zinc-400'
                                }`}
                                aria-hidden="true"
                              />
                              {active && (
                                <Check
                                  className="w-4 h-4 text-rose-400"
                                  aria-hidden="true"
                                />
                              )}
                            </div>
                            <p className="text-sm font-semibold text-white">
                              {fmt.title}
                            </p>
                            <p className="text-[11px] text-zinc-400 mt-0.5">
                              {fmt.subtitle}
                            </p>
                            <p className="text-[11px] font-mono text-zinc-500 tabular-nums mt-1">
                              {fmt.res}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Visual Style Selector */}
                  <div className="studio-glass rounded-2xl p-4 sm:p-5 space-y-3.5">
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                      2. Estilo visual
                    </h2>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2.5">
                      {VISUAL_STYLES.map((st) => {
                        const active = styleId === st.id;
                        return (
                          <button
                            key={st.id}
                            type="button"
                            onClick={() => onStyleChange(st.id)}
                            aria-pressed={active}
                            className={`group flex items-center gap-3.5 p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                              active
                                ? 'bg-rose-600/15 border-rose-500/80 shadow-lg shadow-rose-950/30'
                                : 'bg-black/35 border-white/[0.08] hover:border-white/20'
                            }`}
                          >
                            <div className="relative w-20 h-13 rounded-lg overflow-hidden shrink-0 bg-zinc-900">
                              <img
                                src={st.imageUrl}
                                alt={st.name}
                                className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                              />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center justify-between gap-2">
                                <p className="text-sm font-semibold text-white truncate">
                                  {st.name}
                                </p>
                                {active && (
                                  <Check
                                    className="w-4 h-4 text-rose-400 shrink-0"
                                    aria-hidden="true"
                                  />
                                )}
                              </div>
                              <p className="text-[11px] text-zinc-400 truncate mt-0.5">
                                {st.shortTag}
                              </p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Generate Primary Button */}
                  <div className="studio-glass rounded-2xl p-4 sm:p-5 space-y-3">
                    <motion.button
                      whileHover={{ scale: 1.01 }}
                      whileTap={{ scale: 0.985 }}
                      type="button"
                      onClick={onGenerate}
                      className="w-full min-h-[54px] px-6 rounded-xl bg-gradient-to-r from-rose-600 to-rose-500 hover:from-rose-500 hover:to-rose-400 text-white font-display font-bold text-base shadow-xl shadow-rose-900/40 ring-1 ring-white/20 inline-flex items-center justify-center gap-2.5 transition-all cursor-pointer"
                    >
                      <Play className="w-5 h-5 fill-current" aria-hidden="true" />
                      <span>Crear Película</span>
                    </motion.button>
                    <p className="text-xs text-zinc-400 text-center leading-relaxed">
                      Gemini Flash divide tu guion · AI Horde genera máx. 2 imágenes a la vez ·
                      Empieza a reproducir tras las primeras 2 escenas.
                    </p>
                  </div>
                </div>
              </div>
            </motion.section>
          )}

          {activeTab === 'library' && (
            <motion.section
              key="tab-library"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.24, ease: 'easeOut' }}
              className="space-y-6"
            >
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                  <h1 className="font-display text-2xl sm:text-4xl font-bold text-white tracking-tight">
                    Mis Películas Guardadas
                  </h1>
                  <p className="text-sm text-zinc-400 mt-1">
                    Las imágenes generadas se guardan comprimidas en tu navegador (IndexedDB) para
                    reproducir y exportar al instante sin volver a esperar.
                  </p>
                </div>
                <span className="text-xs text-zinc-400 tabular-nums">
                  {history.length} {history.length === 1 ? 'proyecto' : 'proyectos'}
                </span>
              </div>

              {history.length === 0 ? (
                <div className="studio-glass rounded-2xl p-10 sm:p-14 text-center max-w-xl mx-auto">
                  <div className="w-14 h-14 rounded-2xl bg-white/[0.05] border border-white/[0.08] flex items-center justify-center mx-auto mb-4 text-zinc-400">
                    <Film className="w-6 h-6" aria-hidden="true" />
                  </div>
                  <h2 className="font-display text-xl font-semibold text-white">
                    Aún no has guardado ninguna película
                  </h2>
                  <p className="text-sm text-zinc-400 mt-2">
                    Crea tu primera película pegando un guion o eligiendo uno de los ejemplos. Se
                    guardará aquí automáticamente.
                  </p>
                  <button
                    type="button"
                    onClick={() => onTabChange('create')}
                    className="mt-6 min-h-[44px] px-5 rounded-xl bg-rose-600 hover:bg-rose-500 text-sm font-semibold text-white inline-flex items-center gap-2 transition-colors cursor-pointer"
                  >
                    <Sparkles className="w-4 h-4" aria-hidden="true" />
                    Ir a Crear Película
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
                  {history.map((proj, i) => {
                    const preset = getStylePreset(proj.styleId);
                    const coverUrl = coverMap[proj.id] || preset.imageUrl;
                    const isCached = Boolean(coverMap[proj.id]);
                    const isDeleting = confirmDeleteId === proj.id;

                    return (
                      <motion.article
                        key={proj.id}
                        initial={{ opacity: 0, y: 12 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.22, delay: Math.min(i * 0.04, 0.2) }}
                        className="studio-glass studio-glass-hover rounded-2xl overflow-hidden flex flex-col"
                      >
                        {/* Cover Thumbnail */}
                        <button
                          type="button"
                          onClick={() => onOpenProject(proj, false)}
                          className="group relative aspect-video w-full bg-black overflow-hidden text-left cursor-pointer"
                        >
                          <img
                            src={coverUrl}
                            alt={proj.title}
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                          />
                          <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/25 to-transparent" />
                          <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                            <span className="w-12 h-12 rounded-full bg-rose-600/95 text-white flex items-center justify-center shadow-xl">
                              <Play className="w-5 h-5 fill-current ml-0.5" aria-hidden="true" />
                            </span>
                          </div>
                          <div className="absolute bottom-3 left-3.5 right-3.5 flex items-center justify-between gap-2 text-[11px] font-mono text-zinc-200 tabular-nums">
                            <span>
                              {proj.aspectRatio} · {proj.scenes.length} escenas
                            </span>
                            <span>{formatTime(proj.totalEstimatedSeconds)}</span>
                          </div>
                        </button>

                        {/* Info & 4 Animated Action Buttons */}
                        <div className="p-4 flex-1 flex flex-col justify-between gap-4">
                          <div>
                            <h2 className="font-display text-base font-bold text-white line-clamp-1">
                              {proj.title}
                            </h2>
                            <p className="text-xs text-zinc-400 mt-1 tabular-nums">
                              {preset.name} · {formatDateShort(proj.createdAt)}
                              {isCached ? ' · Caché local' : ''}
                            </p>
                          </div>

                          {isDeleting ? (
                            <div className="rounded-xl bg-rose-950/50 border border-rose-500/35 p-3 space-y-2.5">
                              <p className="text-xs text-rose-100">
                                ¿Borrar esta película y sus imágenes guardadas?
                              </p>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setConfirmDeleteId(null);
                                    onDeleteProject(proj.id);
                                  }}
                                  className="flex-1 min-h-[36px] px-3 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white cursor-pointer"
                                >
                                  Sí, borrar
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="flex-1 min-h-[36px] px-3 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-xs font-medium text-zinc-200 cursor-pointer"
                                >
                                  Cancelar
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="grid grid-cols-2 gap-2">
                              <motion.button
                                whileHover={{ scale: 1.02 }}
                                whileTap={{ scale: 0.97 }}
                                type="button"
                                onClick={() => onOpenProject(proj, false)}
                                className="min-h-[38px] px-3 rounded-xl bg-white hover:bg-zinc-200 text-zinc-950 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                              >
                                <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                                Reproducir
                              </motion.button>

                              <motion.button
                                whileHover={{ scale: 1.02 }}
                                whileTap={{ scale: 0.97 }}
                                type="button"
                                onClick={() => onEditProject(proj)}
                                className="min-h-[38px] px-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.09] text-zinc-100 text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                              >
                                <FileEdit className="w-3.5 h-3.5" aria-hidden="true" />
                                Editar Guion
                              </motion.button>

                              <motion.button
                                whileHover={{ scale: 1.02 }}
                                whileTap={{ scale: 0.97 }}
                                type="button"
                                onClick={() => onOpenProject(proj, true)}
                                className="min-h-[38px] px-3 rounded-xl bg-rose-600/20 hover:bg-rose-600/35 border border-rose-500/40 text-rose-200 text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                              >
                                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                                Descargar .webm
                              </motion.button>

                              <motion.button
                                whileHover={{ scale: 1.02 }}
                                whileTap={{ scale: 0.97 }}
                                type="button"
                                onClick={() => setConfirmDeleteId(proj.id)}
                                className="min-h-[38px] px-3 rounded-xl bg-white/[0.04] hover:bg-rose-950/60 border border-white/[0.08] hover:border-rose-500/40 text-zinc-400 hover:text-rose-200 text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                Borrar
                              </motion.button>
                            </div>
                          )}
                        </div>
                      </motion.article>
                    );
                  })}
                </div>
              )}
            </motion.section>
          )}

          {activeTab === 'settings' && (
            <motion.section
              key="tab-settings"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.24, ease: 'easeOut' }}
              className="max-w-3xl space-y-6"
            >
              <div>
                <h1 className="font-display text-2xl sm:text-4xl font-bold text-white tracking-tight">
                  Ajustes del Estudio
                </h1>
                <p className="text-sm text-zinc-400 mt-1">
                  Configura tu clave opcional de AI Horde, las preferencias de reproducción y la
                  caché local de imágenes.
                </p>
              </div>

              {/* Gemini server-side info notice (no client key input per security policy) */}
              <div className="studio-glass rounded-2xl p-5 flex items-start gap-3.5">
                <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-5 h-5" aria-hidden="true" />
                </div>
                <div className="space-y-1">
                  <h2 className="font-display text-base font-semibold text-white">
                    Gemini Flash gestionado en el servidor
                  </h2>
                  <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
                    Para mantener tus credenciales protegidas al publicar, la clave de Gemini se
                    configura de forma segura en el servidor mediante{' '}
                    <span className="text-zinc-200 font-medium">Settings &gt; Secrets</span>{' '}
                    (<code className="text-zinc-300 text-xs">GEMINI_API_KEY</code>). Incluye
                    respaldo automático con{' '}
                    <span className="text-zinc-300">gemini-2.5-flash-lite</span> y divisor local
                    de guiones si hay error 503.
                  </p>
                </div>
              </div>

              {/* Optional AI Horde API Key */}
              <div className="studio-glass rounded-2xl p-5 space-y-3.5">
                <div className="flex items-center gap-2.5">
                  <KeyRound className="w-4.5 h-4.5 text-rose-400" aria-hidden="true" />
                  <h2 className="font-display text-base font-semibold text-white">
                    API Key de AI Horde (opcional)
                  </h2>
                </div>
                <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
                  Se guarda solo en tu navegador (<code className="text-zinc-300">localStorage</code>
                  ). Si la dejas vacía, usamos automáticamente la clave anónima gratuita{' '}
                  <code className="text-zinc-200">0000000000</code>. Con una clave gratuita de{' '}
                  <span className="text-zinc-200">aihorde.net</span> tendrás mayor prioridad en la
                  cola.
                </p>
                <div className="flex flex-col sm:flex-row gap-2.5">
                  <input
                    type="password"
                    autoComplete="off"
                    value={settings.hordeApiKey}
                    onChange={(e) => {
                      onUpdateSettings({ ...settings, hordeApiKey: e.target.value });
                      setKeySavedFlash(true);
                      window.setTimeout(() => setKeySavedFlash(false), 1600);
                    }}
                    placeholder="0000000000 (anónima gratuita)"
                    className="flex-1 rounded-xl bg-black/50 border border-white/[0.1] focus:border-rose-500/60 px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-500 font-mono"
                  />
                  {settings.hordeApiKey && (
                    <button
                      type="button"
                      onClick={() => onUpdateSettings({ ...settings, hordeApiKey: '' })}
                      className="min-h-[42px] px-4 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.09] text-xs font-medium text-zinc-200 cursor-pointer"
                    >
                      Usar anónima
                    </button>
                  )}
                </div>
                {keySavedFlash && (
                  <p className="text-xs text-emerald-400 inline-flex items-center gap-1.5">
                    <Check className="w-3.5 h-3.5" /> Guardado automáticamente
                  </p>
                )}
              </div>

              {/* Playback & Audio Defaults */}
              <div className="studio-glass rounded-2xl p-5 space-y-5">
                <div className="flex items-center gap-2.5">
                  <Music className="w-4.5 h-4.5 text-rose-400" aria-hidden="true" />
                  <h2 className="font-display text-base font-semibold text-white">
                    Preferencias predeterminadas
                  </h2>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <label className="space-y-1.5 block">
                    <span className="text-xs font-medium text-zinc-300">
                      Formato de video inicial
                    </span>
                    <select
                      value={settings.defaultAspectRatio}
                      onChange={(e) => {
                        const ratio = e.target.value === '9:16' ? '9:16' : '16:9';
                        onUpdateSettings({ ...settings, defaultAspectRatio: ratio });
                        onAspectRatioChange(ratio);
                      }}
                      className="w-full rounded-xl bg-black/55 border border-white/[0.1] px-3 py-2.5 text-sm text-white"
                    >
                      <option value="16:9">Horizontal 16:9 (YouTube / PC)</option>
                      <option value="9:16">Vertical 9:16 (Shorts / TikTok)</option>
                    </select>
                  </label>

                  <label className="space-y-1.5 block">
                    <span className="text-xs font-medium text-zinc-300">
                      Música ambiental (Web Audio)
                    </span>
                    <select
                      value={settings.defaultMusicMood}
                      onChange={(e) =>
                        onUpdateSettings({
                          ...settings,
                          defaultMusicMood: e.target.value as StudioSettings['defaultMusicMood'],
                        })
                      }
                      className="w-full rounded-xl bg-black/55 border border-white/[0.1] px-3 py-2.5 text-sm text-white"
                    >
                      {MUSIC_MOOD_OPTIONS.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <label className="space-y-2 block">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-zinc-300">
                      Volumen inicial de música ambiental
                    </span>
                    <span className="font-mono text-zinc-400 tabular-nums">
                      {Math.round(settings.defaultMusicVolume * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={settings.defaultMusicVolume}
                    onChange={(e) =>
                      onUpdateSettings({
                        ...settings,
                        defaultMusicVolume: Number(e.target.value),
                      })
                    }
                    className="w-full accent-rose-500"
                  />
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                  <label className="space-y-1.5 block">
                    <span className="text-xs font-medium text-zinc-300 inline-flex items-center gap-1.5">
                      <Subtitles className="w-3.5 h-3.5" aria-hidden="true" />
                      Estilo de subtítulos
                    </span>
                    <select
                      value={settings.defaultSubtitleStyle}
                      onChange={(e) =>
                        onUpdateSettings({
                          ...settings,
                          defaultSubtitleStyle:
                            e.target.value === 'outline' ? 'outline' : 'glass',
                        })
                      }
                      className="w-full rounded-xl bg-black/55 border border-white/[0.1] px-3 py-2.5 text-sm text-white"
                    >
                      <option value="glass">Fondo translúcido moderno</option>
                      <option value="outline">Borde negro clásico YouTube</option>
                    </select>
                  </label>

                  <label className="flex items-center justify-between gap-3 rounded-xl bg-black/35 border border-white/[0.08] px-3.5 py-2.5 cursor-pointer self-end min-h-[44px]">
                    <span className="text-xs font-medium text-zinc-200">
                      Tono de voz documental grave (0.91)
                    </span>
                    <input
                      type="checkbox"
                      checked={settings.defaultDeepPitch}
                      onChange={(e) =>
                        onUpdateSettings({
                          ...settings,
                          defaultDeepPitch: e.target.checked,
                        })
                      }
                      className="accent-rose-500 w-4 h-4"
                    />
                  </label>
                </div>
              </div>

              {/* IndexedDB Local Image Cache */}
              <div className="studio-glass rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-white/[0.05] border border-white/[0.08] text-zinc-300 flex items-center justify-center shrink-0">
                    <HardDrive className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <div>
                    <h2 className="font-display text-base font-semibold text-white">
                      Caché local de imágenes (IndexedDB)
                    </h2>
                    <p className="text-xs text-zinc-400 tabular-nums mt-0.5">
                      {cacheStats.count}{' '}
                      {cacheStats.count === 1 ? 'imagen guardada' : 'imágenes guardadas'} ·{' '}
                      {formatBytes(cacheStats.totalBytes)}
                    </p>
                    {cacheClearedMsg && (
                      <p className="text-xs text-emerald-400 mt-1">
                        Caché vaciada correctamente.
                      </p>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={cacheStats.count === 0}
                  onClick={() => void handleClearCache()}
                  className="min-h-[40px] px-4 rounded-xl bg-white/[0.06] hover:bg-rose-950/60 border border-white/[0.1] hover:border-rose-500/40 disabled:opacity-40 text-xs font-medium text-zinc-200 hover:text-rose-200 inline-flex items-center gap-2 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Vaciar caché
                </button>
              </div>
            </motion.section>
          )}
        </AnimatePresence>
      </main>
    </div>
  );
}
