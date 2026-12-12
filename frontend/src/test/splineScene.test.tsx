import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const load = vi.hoisted(() => ({ imported: false, fail: false }));
vi.mock('@splinetool/react-spline', () => {
  load.imported = true;
  return {
    default: () => {
      if (load.fail) throw new Error('THREE.WebGLRenderer: Error creating WebGL context.');
      return <canvas data-testid="scene" />;
    },
  };
});

import { SplineScene } from '../components/SplineScene/SplineScene';

const webgl = (on: boolean) =>
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => (on ? { getExtension: () => null } : null)) as never);

describe('3D scene', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    load.fail = false;
    load.imported = false;
  });

  it('is left out, without loading the 3D code, when the browser has no WebGL', () => {
    webgl(false);
    const { container } = render(<div><SplineScene scene="x.splinecode" /><p>Dashboard</p></div>);
    expect(container.querySelector('canvas')).toBeNull();
    expect(screen.getByText('Dashboard')).toBeTruthy();
    expect(load.imported).toBe(false);
  });

  it('shows the scene when the browser can draw it', async () => {
    webgl(true);
    render(<SplineScene scene="x.splinecode" />);
    expect(await screen.findByTestId('scene')).toBeTruthy();
  });

  it('keeps a failing scene to itself, so the page stays', async () => {
    webgl(true);
    load.fail = true;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    render(<div><SplineScene scene="x.splinecode" /><p>Dashboard</p></div>);
    await vi.waitFor(() => expect(screen.queryByRole('status', { name: 'Loading 3D scene' })).toBeNull());
    expect(screen.getByText('Dashboard')).toBeTruthy();
    expect(screen.queryByTestId('scene')).toBeNull();
  });
});
