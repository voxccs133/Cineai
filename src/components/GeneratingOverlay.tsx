import { Check, Loader2, Play, Square, X } from 'lucide-react';
import { motion } from 'motion/react';
import { getStylePreset } from '../data/presets';
import type { AspectRatioFormat, VisualStyleId } from '../types/story';

export type SceneGenState =
  | 'pending'
  | 'queued'
  | 'processing'
  | 'loaded'
  | 'error';

interface GeneratingOverlayProps {
  stage: 'script' | 'images';
  styleId: VisualStyleId;
  aspectRatio: AspectRatioFormat;
  projectTitle?: string;
  loadedCount: number;
  totalScenes: number;
  failedCount: number;
  sceneStateMap: Record<number, SceneGenState>;
  statusDetail?: string;
  streamingThreshold?: number;
  onSkipWait?: () => void;
  onCancel: () => void;
}

export function GeneratingOverlay({
  stage,
  styleId,
  aspectRatio,
  projectTitle,
  loadedCount,
  totalScenes,
  failedCount,
  sceneStateMap,
  statusDetail,
  streamingThreshold = 2,
  onSkipWait,
  onCancel,
}: GeneratingOverlayProps) {
  const style = getStylePreset(styleId);
  const completed = loadedCount + failedCount;
  const targetStart = Math.min(streamingThreshold, Math.max(1, totalScenes));
  const resLabel = aspectRatio === '9:16' ? '576×1024 · 9:16' : '1024×576 · 16:9';

  const percent =
    stage === 'script'
      ? 14
      : totalScenes > 0
        ? Math.min(100, Math.round((completed / totalScenes) * 100))
        : 15;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      role="dialog"
      aria-modal="true"
      aria-label="Generando película"
      className="fixed inset-0 z-50 bg-[#07080b]/95 backdrop-blur-xl flex items-center justify-center p-5 sm:p-6 overflow-y-auto"
    >
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <img
          src={style.imageUrl}
          alt=""
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover opacity-15 scale-105 blur-md"
        />
        <div className="absolute inset-0 bg-[#07080b]/85" />
      </div>

      <button
        type="button"
        onClick={onCancel}
        aria-label="Cancelar"
        className="absolute top-5 right-5 min-w-[44px] min-h-[44px] rounded-xl bg-white/[0.06] border border-white/[0.12] text-zinc-300 hover:text-white hover:bg-white/[0.12] flex items-center justify-center transition-colors cursor-pointer"
      >
        <X className="w-5 h-5" />
      </button>

      <motion.div
        initial={{ opacity: 0, y: 14, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.25 }}
        className="relative studio-glass rounded-3xl p-6 sm:p-9 max-w-xl w-full text-center my-auto"
      >
        <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-rose-600/15 border border-rose-500/35 text-rose-400 mb-6 shadow-lg shadow-rose-950/40">
          <Loader2 className="w-7 h-7 animate-spin" aria-hidden="true" />
        </div>

        <p className="text-xs font-medium text-zinc-400 tabular-nums mb-2">
          {style.name}
          {totalScenes > 0 ? ` · ${totalScenes} escenas · ${resLabel}` : ` · ${resLabel}`}
        </p>

        <h2 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight">
          {stage === 'script'
            ? 'Analizando tu guion con Gemini Flash'
            : `Generando imágenes con IA: ${loadedCount} de ${totalScenes} listas...`}
        </h2>

        {stage === 'images' && projectTitle && (
          <p className="text-sm font-medium text-zinc-200 mt-2">{projectTitle}</p>
        )}

        <p className="text-sm text-zinc-400 mt-2.5 leading-relaxed">
          {stage === 'script'
            ? 'Extrayendo cada línea exacta de Narrador:, dividiendo en escenas de 12 a 15 segundos y redactando prompts seguros en inglés.'
            : statusDetail ||
              `Reproducción inteligente: iniciaremos automáticamente al completar las primeras ${targetStart} escenas mientras el resto se genera en segundo plano.`}
        </p>

        {/* Progress Bar + Real-time Cancel button */}
        <div className="mt-7 w-full">
          <div className="flex items-center justify-between text-xs text-zinc-300 tabular-nums mb-2">
            <span>
              {stage === 'script'
                ? 'Paso 1 de 2 · Procesando guion'
                : `Inicio rápido: ${Math.min(completed, targetStart)}/${targetStart} · Total: ${loadedCount}/${totalScenes}${
                    failedCount > 0 ? ` (${failedCount} respaldo)` : ''
                  }`}
            </span>
            <span className="font-semibold">{percent}%</span>
          </div>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
            <div className="flex-1 h-3 bg-white/[0.08] rounded-full overflow-hidden">
              <div
                style={{ width: `${percent}%` }}
                className="h-full bg-gradient-to-r from-rose-600 to-rose-400 transition-[width] duration-300 ease-out"
              />
            </div>
            <button
              type="button"
              onClick={onCancel}
              className="min-h-[38px] px-3.5 rounded-xl bg-red-600 hover:bg-red-500 active:bg-red-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 shadow-lg shadow-red-950/50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Square className="w-3 h-3 fill-current" aria-hidden="true" />
              <span>Cancelar generación</span>
            </button>
          </div>
        </div>

        {/* Scene-by-scene generation grid */}
        {stage === 'images' && totalScenes > 0 && (
          <>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-1.5 max-h-32 overflow-y-auto px-1">
              {Array.from({ length: totalScenes }, (_, idx) => {
                const st = sceneStateMap[idx] ?? 'pending';
                return (
                  <span
                    key={idx}
                    title={`Escena ${idx + 1}: ${
                      st === 'loaded'
                        ? 'Lista'
                        : st === 'processing'
                          ? 'Renderizando'
                          : st === 'queued'
                            ? 'En cola'
                            : st === 'error'
                              ? 'Respaldo'
                              : 'Pendiente'
                    }`}
                    className={`w-8 h-8 rounded-lg text-[11px] font-semibold tabular-nums inline-flex items-center justify-center border transition-colors ${
                      st === 'loaded'
                        ? 'bg-zinc-100 text-zinc-950 border-zinc-100'
                        : st === 'processing'
                          ? 'bg-rose-600/25 text-rose-200 border-rose-500'
                          : st === 'queued'
                            ? 'bg-zinc-800 text-zinc-200 border-zinc-600'
                            : st === 'error'
                              ? 'bg-amber-950/70 text-amber-300 border-amber-700/60'
                              : 'bg-black/40 text-zinc-500 border-white/[0.08]'
                    }`}
                  >
                    {st === 'loaded' ? (
                      <Check className="w-3.5 h-3.5 stroke-[2.5]" aria-hidden="true" />
                    ) : st === 'processing' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      idx + 1
                    )}
                  </span>
                );
              })}
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11px] text-zinc-400">
              <span>Blanco: lista</span>
              <span aria-hidden="true">·</span>
              <span>Rojo: generando</span>
              <span aria-hidden="true">·</span>
              <span>Gris claro: en cola</span>
            </div>
          </>
        )}

        {/* Allow early launch once scene 1 is ready */}
        {stage === 'images' && loadedCount >= 1 && onSkipWait && (
          <div className="mt-6">
            <button
              type="button"
              onClick={onSkipWait}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.14] text-xs sm:text-sm font-medium text-white inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
              Reproducir ahora ({loadedCount}{' '}
              {loadedCount === 1 ? 'escena lista' : 'escenas listas'})
            </button>
          </div>
        )}
      </motion.div>
    </motion.div>
  );
}
