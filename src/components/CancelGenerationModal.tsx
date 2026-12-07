import { AlertTriangle, Save, Trash2 } from 'lucide-react';
import { motion } from 'motion/react';

interface CancelGenerationModalProps {
  projectTitle?: string;
  loadedCount: number;
  totalScenes: number;
  hasProject: boolean;
  onDiscard: () => void;
  onSavePartial: () => void;
}

export function CancelGenerationModal({
  projectTitle,
  loadedCount,
  totalScenes,
  hasProject,
  onDiscard,
  onSavePartial,
}: CancelGenerationModalProps) {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      role="dialog"
      aria-modal="true"
      aria-label="Generación cancelada"
      className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-md flex items-center justify-center p-4"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.2 }}
        className="studio-glass rounded-2xl max-w-md w-full p-5 sm:p-6 space-y-5 border border-rose-500/30"
      >
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-rose-600/20 border border-rose-500/40 text-rose-400 flex items-center justify-center shrink-0">
            <AlertTriangle className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 className="font-display text-lg font-bold text-white">
              Generación detenida
            </h2>
            <p className="text-xs sm:text-sm text-zinc-300 mt-1 leading-relaxed">
              Se detuvo el proceso en segundo plano y se cancelaron las peticiones activas.
              {hasProject && totalScenes > 0 ? (
                <>
                  {' '}
                  Llevabas{' '}
                  <span className="font-semibold text-white tabular-nums">
                    {loadedCount} de {totalScenes}
                  </span>{' '}
                  {loadedCount === 1 ? 'escena lista' : 'escenas listas'}
                  {projectTitle ? ` en "${projectTitle}".` : '.'}
                </>
              ) : null}
            </p>
          </div>
        </div>

        <div className="space-y-2.5">
          {hasProject && (
            <button
              type="button"
              onClick={onSavePartial}
              className="w-full min-h-[46px] px-4 rounded-xl bg-white hover:bg-zinc-200 text-zinc-950 text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <Save className="w-4 h-4" aria-hidden="true" />
              <span>
                Guardar progreso parcial
                {totalScenes > 0 ? ` (${loadedCount}/${totalScenes})` : ''}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={onDiscard}
            className="w-full min-h-[46px] px-4 rounded-xl bg-rose-600/20 hover:bg-rose-600 border border-rose-500/50 text-rose-100 hover:text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <Trash2 className="w-4 h-4" aria-hidden="true" />
            <span>Descartar y borrar</span>
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
}
