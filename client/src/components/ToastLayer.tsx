import React from 'react';
import { Award, Bell, AlertCircle, Swords } from 'lucide-react';

export interface ToastItem {
  id: string;
  text: string;
  sub?: string;
  kind: 'win' | 'gold' | 'error' | 'duel';
}

export function ToastLayer({ toasts }: { toasts: ToastItem[] }) {
  if (toasts.length === 0) return null;
  return (
    <div className="toast-layer">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>
          {t.kind === 'gold' && <Award size={16} color="#E9C472" />}
          {t.kind === 'win' && <Bell size={16} color="#34D399" />}
          {t.kind === 'duel' && <Swords size={16} color="#E9C472" />}
          {t.kind === 'error' && <AlertCircle size={16} color="#FB7185" />}
          <div>
            <div style={{ fontWeight: 600 }}>{t.text}</div>
            {t.sub && <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>{t.sub}</div>}
          </div>
        </div>
      ))}
    </div>
  );
}
