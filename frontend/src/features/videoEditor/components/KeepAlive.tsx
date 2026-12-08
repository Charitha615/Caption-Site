import { useState, type ReactNode } from 'react';

/**
 * Mounts its children the first time it is shown, then keeps them mounted and only hides them.
 * Side panels and AI tools run long jobs (link downloads, subtitles, voice-overs) whose state and
 * abort controllers live in the component: unmounting on a tab switch would cancel them.
 */
export function KeepAlive({ active, children }: { active: boolean; children: ReactNode }) {
  const [opened, setOpened] = useState(active);
  if (active && !opened) setOpened(true);
  if (!opened) return null;
  return (
    <div className="ve-keep" hidden={!active} style={{ display: active ? 'contents' : 'none' }}>
      {children}
    </div>
  );
}
