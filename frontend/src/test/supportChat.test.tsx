import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

const svc = vi.hoisted(() => ({ chat: vi.fn() }));
vi.mock('../services/supportService', async (original) => ({ ...(await original<object>()), supportService: svc }));

import { SupportChat } from '../features/support/SupportChat';

const show = (path = '/') => render(<MemoryRouter initialEntries={[path]}><SupportChat /></MemoryRouter>);
const open = () => userEvent.click(screen.getByRole('button', { name: 'Open support chat' }));

describe('Support chat', () => {
  beforeEach(() => {
    svc.chat.mockReset();
    sessionStorage.clear();
  });

  it('says it is an AI, answers with links, and keeps the conversation', async () => {
    svc.chat.mockResolvedValueOnce('Meka balanna: /billing').mockResolvedValueOnce('Hari!');
    const view = show();
    await open();
    expect(screen.getByText('AI assistant')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Talk to a person' })).toHaveAttribute('href', 'https://wa.me/94755173298');

    await userEvent.type(screen.getByLabelText('Your message'), 'Pro ganne kohomada?{Enter}');
    expect(await screen.findByRole('link', { name: '/billing' })).toHaveAttribute('href', '/billing');

    await userEvent.type(screen.getByLabelText('Your message'), 'Thanks{Enter}');
    expect(await screen.findByText('Hari!')).toBeInTheDocument();
    expect(svc.chat.mock.calls[1][0]).toEqual([
      { role: 'user', text: 'Pro ganne kohomada?' },
      { role: 'assistant', text: 'Meka balanna: /billing' },
      { role: 'user', text: 'Thanks' },
    ]);

    view.unmount();
    show();
    await open();
    expect(screen.getByText('Hari!')).toBeInTheDocument();
  });

  it('offers a retry and WhatsApp when there is no answer', async () => {
    svc.chat.mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce('Back again');
    show();
    await open();
    await userEvent.type(screen.getByLabelText('Your message'), 'Hello{Enter}');
    expect(await screen.findByRole('link', { name: 'WhatsApp us' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Back again')).toBeInTheDocument();
    expect(screen.getAllByText('Hello')).toHaveLength(1);
  });

  it('stays out of the full-screen editors', () => {
    show('/projects/abc/editor');
    expect(screen.queryByRole('button', { name: 'Open support chat' })).not.toBeInTheDocument();
  });
});
