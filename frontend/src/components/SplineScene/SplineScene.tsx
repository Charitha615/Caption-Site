import React, { Component, Suspense, lazy, useState, type ReactNode } from 'react';
import './SplineScene.css';

// The Spline runtime is large — load it only when a scene is actually rendered.
const Spline = lazy(() => import('@splinetool/react-spline'));

export interface SplineSceneProps {
  scene: string;
  className?: string;
}

/**
 * Whether this browser can draw 3D (WebGL). It can't when hardware acceleration is off, the graphics
 * driver is blocked, or in some locked-down or remote-desktop setups.
 */
export function canUseWebGl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl') ?? canvas.getContext('experimental-webgl');
    if (!gl) return false;
    // Free the test context straight away (browsers allow only a few at once).
    (gl as WebGLRenderingContext).getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    return false;
  }
}

/**
 * Keeps a failed scene to itself. Spline throws its load errors (no WebGL, lost graphics context, scene
 * not reachable) into React; without this, the app's full-screen error page would replace the page.
 */
class SceneBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.warn('3D scene could not be shown; the page carries on without it.', error);
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/** A decorative 3D scene: shown when the browser can draw it, otherwise left out quietly. */
export const SplineScene: React.FC<SplineSceneProps> = ({ scene, className }) => {
  const [supported] = useState(canUseWebGl);
  if (!supported) return null;
  return (
    <SceneBoundary>
      <Suspense
        fallback={
          <div className="spline-scene-fallback" role="status" aria-label="Loading 3D scene">
            <span className="spline-scene-loader" />
          </div>
        }
      >
        <Spline scene={scene} className={className} />
      </Suspense>
    </SceneBoundary>
  );
};
