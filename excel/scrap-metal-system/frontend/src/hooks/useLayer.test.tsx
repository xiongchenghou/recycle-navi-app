// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { layerTokens, resetLayerStack, topLayer } from '../utils/layerStack';
import { useLayer } from './useLayer';

function Layer({ token, open }: { token: string; open: boolean }) {
  useLayer(token, open);
  return null;
}

beforeEach(() => resetLayerStack());
afterEach(cleanup);

describe('useLayer', () => {
  it('開いている間だけ帳簿に載る', () => {
    const view = render(<Layer token="a" open={false} />);
    expect(layerTokens()).toEqual([]);

    view.rerender(<Layer token="a" open />);
    expect(layerTokens()).toEqual(['a']);

    view.rerender(<Layer token="a" open={false} />);
    expect(layerTokens()).toEqual([]);
  });

  it('外れる（アンマウント）ときに置き去りにしない', () => {
    const view = render(<Layer token="a" open />);
    expect(topLayer()).toBe('a');
    view.unmount();
    expect(layerTokens()).toEqual([]);
  });

  it('後から開いたほうが最前面になる', () => {
    const view = render(
      <>
        <Layer token="奥" open />
        <Layer token="手前" open={false} />
      </>,
    );
    expect(topLayer()).toBe('奥');

    view.rerender(
      <>
        <Layer token="奥" open />
        <Layer token="手前" open />
      </>,
    );
    expect(topLayer()).toBe('手前');
  });
});
