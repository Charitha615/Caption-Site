import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { EDITOR_PATH, useEditorTasks } from '../../features/videoEditor/tasks';
import './EditorTasksPill.css';

/** On other pages, shows the video editor jobs still running (downloads, subtitles…), with a way back. */
export const EditorTasksPill: React.FC = () => {
  const { pathname } = useLocation();
  const labels = useEditorTasks((s) => s.running);
  const running = Object.values(labels);
  if (running.length === 0 || pathname === EDITOR_PATH) return null;
  const text = running.length === 1 ? `${running[0]}…` : `${running.length} video editor jobs running…`;
  return (
    <Link to={EDITOR_PATH} className="editor-tasks-pill" role="status" title={`${running.join(', ')}. Open the video editor.`}>
      <Loader2 size={15} className="editor-tasks-spin" aria-hidden="true" />
      <span>{text}</span>
      <strong>Open editor</strong>
    </Link>
  );
};
