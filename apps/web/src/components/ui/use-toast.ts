import { useState, useCallback, useEffect } from 'react';

export interface Toast {
  id: string;
  title: string;
  description?: string;
  variant?: 'default' | 'destructive';
}

let toastListeners: ((toasts: Toast[]) => void)[] = [];
let toasts: Toast[] = [];

function notifyListeners(): void {
  for (const listener of toastListeners) {
    listener([...toasts]);
  }
}

export function toast(options: Omit<Toast, 'id'>): void {
  const id = Math.random().toString(36).slice(2);
  toasts = [...toasts, { id, ...options }];
  notifyListeners();
  setTimeout(() => {
    toasts = toasts.filter((t) => t.id !== id);
    notifyListeners();
  }, 4000);
}

export function useToasts(): Toast[] {
  const [list, setList] = useState<Toast[]>([...toasts]);
  const listener = useCallback((updated: Toast[]) => setList(updated), []);

  useEffect(() => {
    toastListeners = [...toastListeners, listener];
    return () => {
      toastListeners = toastListeners.filter((l) => l !== listener);
    };
  }, [listener]);

  return list;
}
