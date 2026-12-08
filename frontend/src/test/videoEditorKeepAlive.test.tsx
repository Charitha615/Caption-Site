import { describe, expect, it } from 'vitest';
import { useEffect, useState } from 'react';
import { render, screen } from '@testing-library/react';
import { KeepAlive } from '../features/videoEditor/components/KeepAlive';

let unmounted = 0;
function Task() {
  const [count] = useState(() => Math.random());
  useEffect(() => () => { unmounted += 1; }, []);
  return <p data-testid="task">{count}</p>;
}

describe('KeepAlive', () => {
  it('mounts on first show and keeps a running task mounted while hidden', () => {
    unmounted = 0;
    const { rerender } = render(<KeepAlive active={false}><Task /></KeepAlive>);
    expect(screen.queryByTestId('task')).toBeNull();

    rerender(<KeepAlive active><Task /></KeepAlive>);
    const first = screen.getByTestId('task').textContent;

    rerender(<KeepAlive active={false}><Task /></KeepAlive>);
    expect(screen.getByTestId('task')).not.toBeVisible();
    expect(unmounted).toBe(0);

    rerender(<KeepAlive active><Task /></KeepAlive>);
    expect(screen.getByTestId('task')).toBeVisible();
    expect(screen.getByTestId('task').textContent).toBe(first);
  });
});
