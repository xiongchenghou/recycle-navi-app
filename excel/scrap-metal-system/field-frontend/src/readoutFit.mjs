// Display geometry only; never parses or changes the entered value.
export function fitReadoutFontSize({ width, height, numberWidthAt100, unitWidth }) {
  return Math.max(0.01, Math.min(176, (width - unitWidth - 12) * 100 / numberWidthAt100, height / 1.15));
}
