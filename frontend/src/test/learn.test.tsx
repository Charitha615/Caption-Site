import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

const api = vi.hoisted(() => ({ list: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn() }));
vi.mock('../services/tutorialService', async (original) => ({ ...(await original<object>()), tutorialService: api }));

import { LearnPage } from '../pages/Learn/LearnPage';
import { useAuthStore } from '../stores/authStore';

const video = (over = {}) => ({ uuid: 'v1', title: 'Make captions', description: null, category: 'captions', youtube_id: 'dQw4w9WgXcQ', sort_order: 1, is_published: true, ...over });
const open = (role: string, path = '/learn') => {
  useAuthStore.setState({ user: { role } } as never);
  return render(<MemoryRouter initialEntries={[path]}><LearnPage /></MemoryRouter>);
};

describe('Learn page', () => {
  beforeEach(() => Object.values(api).forEach((m) => m.mockReset()));

  it('groups videos by tool and plays one, with a link to that tool', async () => {
    api.list.mockResolvedValue([video(), video({ uuid: 'v2', title: 'Cut a clip', category: 'video-editor' })]);
    open('user');
    expect(await screen.findByRole('heading', { name: 'Captions' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add video' })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Video editor' }));
    expect(screen.queryByRole('button', { name: 'Watch: Make captions' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Watch: Cut a clip' }));
    expect(screen.getByTitle('Cut a clip')).toHaveAttribute('src', expect.stringContaining('youtube-nocookie.com/embed/dQw4w9WgXcQ'));
    expect(screen.getByRole('link', { name: /Try it now/ })).toHaveAttribute('href', '/video-editor');
  });

  it('opens the video named in the link', async () => {
    api.list.mockResolvedValue([video()]);
    open('user', '/learn?video=v1');
    expect(await screen.findByTitle('Make captions')).toBeInTheDocument();
  });

  it('lets an admin add a video by its YouTube link, and shows what is wrong', async () => {
    api.list.mockResolvedValue([]);
    api.create.mockRejectedValueOnce(new Error('nope')).mockResolvedValueOnce(undefined);
    open('admin');
    await userEvent.click(await screen.findByRole('button', { name: 'Add video' }));
    await userEvent.type(screen.getByLabelText('YouTube link'), 'https://youtu.be/dQw4w9WgXcQ');
    await userEvent.type(screen.getByLabelText('Title'), 'Hello');
    const submit = () => userEvent.click(screen.getAllByRole('button', { name: 'Add video' }).at(-1)!);
    await submit();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    await submit();
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(2));
    expect(api.create).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Hello', category: 'start', is_published: true, sort_order: 1 }));
  });
});
