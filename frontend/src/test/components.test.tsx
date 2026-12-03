import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { ConfirmDialog } from '../components/ConfirmDialog/ConfirmDialog';
import { Progress } from '../components/Progress/Progress';
import { Dropdown } from '../components/Dropdown/Dropdown';
import { ProjectCard } from '../features/projects/ProjectCard';
import type { Project } from '../types/project';
import { validateVideoFile } from '../utils/video';

describe('ConfirmDialog', () => {
  const Harness = ({ onConfirm }: { onConfirm: () => void }) => {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button onClick={() => setOpen(true)}>Delete</button>
        <ConfirmDialog isOpen={open} title="Delete project?" message="Gone for good." tone="danger" confirmLabel="Delete project" onConfirm={onConfirm} onCancel={() => setOpen(false)} />
      </>
    );
  };

  it('is a labelled modal dialog that focuses Cancel and closes on Escape, restoring focus', async () => {
    const onConfirm = vi.fn();
    render(<Harness onConfirm={onConfirm} />);
    const opener = screen.getByRole('button', { name: 'Delete' });
    await userEvent.click(opener);

    const dialog = screen.getByRole('dialog', { name: 'Delete project?' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();

    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('keeps Tab focus inside the dialog and confirms', async () => {
    const onConfirm = vi.fn();
    render(<Harness onConfirm={onConfirm} />);
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));

    await userEvent.tab();
    await userEvent.tab();
    await userEvent.tab();
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);

    await userEvent.click(screen.getByRole('button', { name: 'Delete project' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});

describe('Progress', () => {
  it('exposes value and text to assistive technology', () => {
    render(<Progress label="Uploading clip.mp4" value={42.4} detail="42% · 3 MB/s" />);
    const bar = screen.getByRole('progressbar', { name: 'Uploading clip.mp4' });
    expect(bar).toHaveAttribute('aria-valuenow', '42');
    expect(bar).toHaveAttribute('aria-valuetext', '42% · 3 MB/s');
  });
});

describe('Dropdown', () => {
  it('opens from the keyboard and runs the chosen item', async () => {
    const onClick = vi.fn();
    render(<Dropdown label="Project actions" trigger={<span>⋮</span>} items={[{ key: 'a', label: 'Open editor', onClick }, { key: 'b', label: 'Delete project' }]} />);

    const trigger = screen.getByRole('button', { name: 'Project actions' });
    trigger.focus();
    await userEvent.keyboard('{Enter}');
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(await screen.findByRole('menuitem', { name: 'Open editor' })).toHaveFocus();

    await userEvent.keyboard('{Enter}');
    expect(onClick).toHaveBeenCalled();
    expect(trigger).toHaveFocus();
  });
});

describe('ProjectCard', () => {
  const mockProject: Project = {
    id: 1,
    uuid: 'test-uuid-123',
    name: 'Sinhala Car Review',
    status: 'ready',
    duration: 120,
    language: 'si',
    created_at: '2026-11-22T10:00:00Z',
    updated_at: '2026-11-22T10:00:00Z',
  };

  it('renders card and displays all 3 action items when 3 dots menu is opened', async () => {
    const onDelete = vi.fn();
    const { container } = render(
      <MemoryRouter>
        <ProjectCard project={mockProject} onDelete={onDelete} />
      </MemoryRouter>
    );

    const card = container.querySelector('.project-card');
    expect(card).toBeInTheDocument();
    expect(card).not.toHaveClass('has-dropdown-open');

    // Click 3 dots button
    const actionsBtn = screen.getByRole('button', { name: `Actions for ${mockProject.name}` });
    await userEvent.click(actionsBtn);

    // Card should have has-dropdown-open class for z-index elevating
    expect(card).toHaveClass('has-dropdown-open');

    // All 3 items should be visible and rendered
    const openEditor = await screen.findByRole('menuitem', { name: 'Open editor' });
    const projectDetails = screen.getByRole('menuitem', { name: 'Project details' });
    const deleteProject = screen.getByRole('menuitem', { name: 'Delete project' });

    expect(openEditor).toBeInTheDocument();
    expect(projectDetails).toBeInTheDocument();
    expect(deleteProject).toBeInTheDocument();

    // Clicking delete item triggers onDelete callback
    await userEvent.click(deleteProject);
    expect(onDelete).toHaveBeenCalledWith(mockProject);
  });

  it('shows how many days are left before an unused project is deleted', () => {
    const { rerender } = render(
      <MemoryRouter>
        <ProjectCard project={{ ...mockProject, days_left: 27, deletes_at: '2026-12-30T10:00:00Z' }} />
      </MemoryRouter>
    );
    expect(screen.getByText('27 days left')).toBeInTheDocument();

    rerender(
      <MemoryRouter>
        <ProjectCard project={{ ...mockProject, days_left: 1 }} />
      </MemoryRouter>
    );
    expect(screen.getByText('1 day left').closest('.badge')).toHaveClass('badge-red');
  });
});

describe('Dropdown inside a clipping container', () => {
  it('renders the whole menu outside the card so overflow:hidden cannot cut it off', async () => {
    const onDelete = vi.fn();
    const onCard = vi.fn();
    render(
      <div data-testid="card" style={{ overflow: 'hidden', height: 40 }} onClick={onCard}>
        <Dropdown
          label="Actions for Trip"
          trigger={<span>⋮</span>}
          items={[{ key: 'open', label: 'Open editor' }, { key: 'details', label: 'Project details' }, { key: 'del', label: 'Delete project', danger: true, onClick: onDelete }]}
        />
      </div>,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Actions for Trip' }));
    const menu = screen.getByRole('menu', { name: 'Actions for Trip' });

    expect(screen.getByTestId('card').contains(menu)).toBe(false);
    expect(menu.parentElement).toBe(document.body);
    expect(menu.className).toContain('dropdown-menu-floating');
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Open editor', 'Project details', 'Delete project']);

    await userEvent.click(screen.getByRole('menuitem', { name: 'Delete project' }));
    expect(onDelete).toHaveBeenCalled();
    expect(onCard).not.toHaveBeenCalled(); // clicking the menu never also opens the card
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });
});

describe('validateVideoFile', () => {
  const file = (name: string, size: number) => new File([new Uint8Array(size)], name);

  it('accepts supported videos within the plan limit', () => {
    expect(validateVideoFile(file('vlog.MP4', 10), 500)).toBeNull();
  });

  it('rejects other formats, empty files and oversized files', () => {
    expect(validateVideoFile(file('notes.pdf', 10), 500)).toMatch(/Unsupported format/);
    expect(validateVideoFile(file('empty.mp4', 0), 500)).toMatch(/empty/);
    expect(validateVideoFile(file('big.mp4', 2 * 1024 * 1024), 1)).toMatch(/up to 1 MB/);
  });
});
