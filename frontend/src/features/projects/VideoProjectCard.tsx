import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Clapperboard, Clock, ExternalLink, Hourglass, MoreVertical, Trash2 } from 'lucide-react';
import { Badge } from '../../components/Badge/Badge';
import { Dropdown } from '../../components/Dropdown/Dropdown';
import { formatDate, formatDuration, formatTimeAgo } from '../../utils/formatters';
import { videoProjectLink } from '../videoEditor/paths';
import type { OnlineProject } from '../videoEditor/projects/videoProjectService';
import './ProjectCard.css';

export interface VideoProjectCardProps {
  project: OnlineProject;
  onDelete?: (project: OnlineProject) => void;
}

/** A video editor project saved to the account (its edit only; media stays on the device). */
export const VideoProjectCard: React.FC<VideoProjectCardProps> = ({ project, onDelete }) => {
  const navigate = useNavigate();
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const link = videoProjectLink(project.uuid);

  const actionItems = [
    { key: 'open', label: 'Open in video editor', icon: <ExternalLink size={15} />, onClick: () => navigate(link) },
    { key: 'delete', label: 'Delete project', icon: <Trash2 size={15} />, danger: true, onClick: () => onDelete?.(project) },
  ];

  return (
    <article
      className={`project-card ${isMenuOpen ? 'has-dropdown-open' : ''}`}
      onClick={() => !isMenuOpen && navigate(link)}
    >
      <div className="project-thumbnail-wrapper">
        <div className="project-thumbnail-fallback">
          <Clapperboard size={36} aria-hidden="true" />
        </div>
        {project.thumb && <img src={project.thumb} alt="" className="project-thumbnail-img" loading="lazy" />}

        <div className="project-status-top">
          <Badge variant="purple">Video editor</Badge>
        </div>

        {project.duration > 0 && (
          <div className="project-duration-badge">
            <Clock size={12} aria-hidden="true" />
            <span><span className="sr-only">Duration </span>{formatDuration(project.duration)}</span>
          </div>
        )}
      </div>

      <div className="project-content">
        <div className="project-title-row">
          <h3 className="project-title" title={project.name}>
            <Link to={link} className="project-title-link" onClick={(e) => e.stopPropagation()}>
              {project.name}
            </Link>
          </h3>
          <div onClick={(e) => e.stopPropagation()}>
            <Dropdown
              items={actionItems}
              align="right"
              label={`Actions for ${project.name}`}
              triggerClassName="project-actions-btn"
              trigger={<MoreVertical size={16} aria-hidden="true" />}
              onOpenChange={setIsMenuOpen}
            />
          </div>
        </div>

        <div className="project-meta-row">
          <span>
            {project.aspect} · {project.clip_count} {project.clip_count === 1 ? 'clip' : 'clips'}
          </span>
          <span className="project-meta-end">
            {project.days_left != null && (
              <span
                className="project-expiry"
                title={`Deleted${project.deletes_at ? ` on ${formatDate(project.deletes_at)}` : ''} unless you open or edit it. Any use restarts the count.`}
              >
                <Badge variant={project.days_left <= 2 ? 'red' : project.days_left <= 7 ? 'amber' : 'gray'}>
                  <Hourglass size={11} aria-hidden="true" />
                  {project.days_left === 0 ? 'Deleted today' : `${project.days_left} day${project.days_left === 1 ? '' : 's'} left`}
                </Badge>
              </span>
            )}
            {project.updated_at && <span title={`Last edited ${formatDate(project.updated_at)}`}>{formatTimeAgo(project.updated_at)}</span>}
          </span>
        </div>
      </div>
    </article>
  );
};
