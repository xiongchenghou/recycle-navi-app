import { useLayoutEffect, useState, type RefObject } from 'react';

/** Keep ordinary names compact; grow only when the actual input text needs room. */
export function useCustomerNameWidth(inputRef: RefObject<HTMLInputElement | null>, name: string) {
  const [width, setWidth] = useState(400);
  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    let active = true;
    const measure = () => {
      if (!active) return;
      const style = getComputedStyle(input);
      const context = document.createElement('canvas').getContext('2d');
      if (!context) return;
      context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const spacing = Number.parseFloat(style.letterSpacing) || 0;
      const textWidth = context.measureText(name).width + Math.max(0, [...name].length - 1) * spacing;
      const inset = (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0);
      // Leave room for the caret/clear button without making short names fill the whole form.
      setWidth(Math.max(400, Math.min(800, Math.ceil(textWidth + inset + 20))));
    };
    measure();
    void document.fonts?.ready.then(measure);
    window.addEventListener('resize', measure);
    return () => { active = false; window.removeEventListener('resize', measure); };
  }, [inputRef, name]);
  return width;
}
