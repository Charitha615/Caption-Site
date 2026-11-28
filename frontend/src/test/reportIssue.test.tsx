import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

const support = vi.hoisted(() => ({ report: vi.fn() }));
vi.mock('../services/supportService', () => ({ supportService: support }));

import { ReportIssueDialog } from '../features/support/ReportIssueDialog';
import { ShortcutsDialog } from '../features/editor/components/EditorDialogs';
import { useUIStore } from '../stores/editor/uiStore';

const renderDialog = () => render(
  <MemoryRouter>
    <ReportIssueDialog isOpen onClose={() => undefined} source="caption-studio" projectUuid="p-1" className="ed-dialog" />
  </MemoryRouter>,
);

describe('Report a problem', () => {
  beforeEach(() => support.report.mockReset());

  it('sends what went wrong with the attached picture and the browser details', async () => {
    support.report.mockResolvedValue({ uuid: 'i-1' });
    const user = userEvent.setup();
    const { container } = renderDialog();

    await user.type(screen.getByLabelText('What went wrong?'), 'Shortcuts dialog is white on white');
    const shot = new File([new Uint8Array(1000)], 'shot.png', { type: 'image/png' });
    await user.upload(container.ownerDocument.querySelector('input[type=file]') as HTMLInputElement, shot);
    expect(screen.getByText(/shot\.png/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Send report' }));

    expect(support.report).toHaveBeenCalledOnce();
    const [issue] = support.report.mock.calls[0]!;
    expect(issue).toMatchObject({ source: 'caption-studio', description: 'Shortcuts dialog is white on white', attachment: shot });
    expect(issue.context.project).toBe('p-1');
    expect(issue.context.screen).toMatch(/^\d+x\d+$/);
    expect(await screen.findByText(/your report was sent/i)).toBeInTheDocument();
  });

  it('asks for a description and refuses files that are too big', async () => {
    const user = userEvent.setup();
    const { container } = renderDialog();

    await user.click(screen.getByRole('button', { name: 'Send report' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/what went wrong/i);

    const huge = new File([new Uint8Array(1)], 'long.webm', { type: 'video/webm' });
    Object.defineProperty(huge, 'size', { value: 60 * 1024 * 1024 });
    await user.upload(container.ownerDocument.querySelector('input[type=file]') as HTMLInputElement, huge);
    expect(screen.getByRole('alert')).toHaveTextContent(/under/);
    expect(support.report).not.toHaveBeenCalled();
  });

  it('shows the editor dialogs in the editor’s dark theme (readable text)', () => {
    useUIStore.getState().setShortcutsOpen(true);
    render(<ShortcutsDialog />);
    expect(screen.getByRole('dialog')).toHaveClass('ed-dialog');
    useUIStore.getState().setShortcutsOpen(false);
  });
});
