import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Captions, Scissors, ChevronRight } from 'lucide-react';
import { Modal } from '../../components/Modal/Modal';
import { VIDEO_EDITOR_PATH } from '../videoEditor/paths';
import './NewProjectDialog.css';

export interface NewProjectDialogProps {
  isOpen: boolean;
  onClose: () => void;
}

interface Choice {
  title: string;
  description: string;
  to: string;
  theme: 'captions' | 'editor';
  icon: React.ReactNode;
}

const CHOICES: Choice[] = [
  {
    title: 'Create captions for your video',
    description: 'Upload a video and get accurately timed Sinhala or English captions.',
    to: '/projects/create',
    theme: 'captions',
    icon: <Captions size={22} aria-hidden="true" />,
  },
  {
    title: 'Video editor',
    description: 'Trim, add music and text, and style your video in the studio editor.',
    to: VIDEO_EDITOR_PATH,
    theme: 'editor',
    icon: <Scissors size={22} aria-hidden="true" />,
  },
];

/** Asks whether the new project is a caption job or a video edit, then routes to the right flow. */
export const NewProjectDialog: React.FC<NewProjectDialogProps> = ({ isOpen, onClose }) => {
  const navigate = useNavigate();

  const pick = (to: string) => {
    onClose();
    navigate(to);
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="What would you like to create?" size="md">
      <div className="new-project-choices">
        {CHOICES.map((choice) => (
          <button
            key={choice.to}
            type="button"
            className={`new-project-choice is-${choice.theme}`}
            onClick={() => pick(choice.to)}
          >
            <span className="new-project-choice-icon" aria-hidden="true">{choice.icon}</span>
            <span className="new-project-choice-text">
              <span className="new-project-choice-title">{choice.title}</span>
              <span className="new-project-choice-desc">{choice.description}</span>
            </span>
            <ChevronRight className="new-project-choice-arrow" size={18} aria-hidden="true" />
          </button>
        ))}
      </div>
    </Modal>
  );
};
