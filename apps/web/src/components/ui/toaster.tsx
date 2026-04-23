import { useToasts } from './use-toast';
import { cn } from '@/lib/utils';

export function Toaster() {
  const toasts = useToasts();
  return (
    <div className="fixed bottom-4 right-4 flex flex-col gap-2 z-50">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={cn(
            'rounded-lg border px-4 py-3 shadow-lg text-sm max-w-sm',
            t.variant === 'destructive'
              ? 'bg-destructive text-white border-destructive'
              : 'bg-card text-card-foreground',
          )}
        >
          <p className="font-medium">{t.title}</p>
          {t.description && <p className="text-muted-foreground mt-1">{t.description}</p>}
        </div>
      ))}
    </div>
  );
}
