export function smoothPath(points, tension = 0.5, height = Infinity) {
  if (points.length < 2) return '';

  // Keep the Bézier controls inside the plot even where usage drops sharply to zero.
  const clampY = (y) => Math.max(0, Math.min(height, y));
  let path = `M ${points[0].x} ${points[0].y}`;
  for (let index = 0; index < points.length - 1; index++) {
    const before = points[index - 1] || points[index];
    const start = points[index];
    const end = points[index + 1];
    const after = points[index + 2] || end;
    const firstX = start.x + (end.x - before.x) * tension / 3;
    const firstY = clampY(start.y + (end.y - before.y) * tension / 3);
    const secondX = end.x - (after.x - start.x) * tension / 3;
    const secondY = clampY(end.y - (after.y - start.y) * tension / 3);
    path += ` C ${firstX} ${firstY}, ${secondX} ${secondY}, ${end.x} ${end.y}`;
  }
  return path;
}
