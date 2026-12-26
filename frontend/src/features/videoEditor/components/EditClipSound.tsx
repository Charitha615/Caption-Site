import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AudioLines, Loader2 } from 'lucide-react';
import { useAuthStore } from '../../../stores/authStore';
import { useToastStore } from '../../../stores/toastStore';
import { AUDIO_EDITOR_PATH, handOffToAudio } from '../../handoff/audioHandoff';
import { autosaveSupported } from '../autosave';
import { takeClipSound } from '../clipSound';

/** Sends the clip's sound to the Audio Editor, which can put the result back on this clip. */
export function EditClipSound({ clipId }: { clipId: string }) {
  const navigate = useNavigate();
  const available = useAuthStore((s) => s.user?.audio_tools?.available);
  const addToast = useToastStore((s) => s.addToast);
  const [busy, setBusy] = useState(false);
  // Leaving the page closes the video, so it must be saved in this browser to come back to.
  if (!available || !autosaveSupported()) return null;
  const open = async () => {
    setBusy(true);
    try {
      handOffToAudio(await takeClipSound(clipId));
      navigate(AUDIO_EDITOR_PATH);
    } catch (err) {
      addToast({ type: 'error', message: err instanceof Error ? err.message : 'Could not read this clip’s sound.' });
      setBusy(false);
    }
  };
  return (
    <button type="button" className="ve-secondary-btn" disabled={busy} onClick={() => void open()} title="Clean the voice, change it, add music and more, then put it back on this clip">
      {busy ? <Loader2 size={14} className="ve-spin" aria-hidden="true" /> : <AudioLines size={14} aria-hidden="true" />} Edit in Audio Editor
    </button>
  );
}
