import { useLayoutEffect, useRef, useState } from 'react';
import { fitReadoutFontSize } from '../readoutFit.mjs';

// Fit the actual displayed string, including a trailing decimal point or truck separators.
// This is presentation only: the caller retains its raw draft and its existing formatter.
export function WeightReadout({ text, unit, empty }) {
  const frame = useRef(null), measure = useRef(null), unitLabel = useRef(null);
  const [fontSize, setFontSize] = useState(96);
  useLayoutEffect(() => {
    let disposed = false;
    const update = () => {
      if (disposed) return;
      const width = frame.current.clientWidth, height = frame.current.clientHeight;
      if (!width || !height) return;
      // DOM measurement retains tabular digits, font fallback and shaping exactly.
      const numberWidthAt100 = measure.current.getBoundingClientRect().width;
      if (!numberWidthAt100) return;
      setFontSize(fitReadoutFontSize({ width: width - 4, height: height - 4,
        numberWidthAt100, unitWidth: unitLabel.current.getBoundingClientRect().width }));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(frame.current);
    document.fonts?.ready.then(update);
    return () => { disposed = true; observer.disconnect(); };
  }, [text, unit]);
  return <span className="c-entry-figure" ref={frame}>
    <span className="c-num" data-empty={empty ? '' : undefined} style={{ fontSize }}>{text}</span>
    <span className="c-num c-entry-measure" ref={measure} aria-hidden="true" style={{ fontSize: 100 }}>{text}</span>
    <span ref={unitLabel}>{unit}</span>
  </span>;
}
