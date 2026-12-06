/**
 * Largest-Triangle-Three-Buckets (LTTB) downsampling preserving visual extrema.
 */
export function lttbDecimate<T>(
  data: readonly T[],
  threshold: number,
  getX: (item: T) => number,
  getY: (item: T) => number,
): T[] {
  const len = data.length;
  if (threshold >= len || threshold <= 2) {
    return data.slice();
  }

  const sampled: T[] = [data[0]];
  const every = (len - 2) / (threshold - 2);
  let a = 0;

  for (let i = 0; i < threshold - 2; i += 1) {
    let avgX = 0;
    let avgY = 0;
    const avgRangeStart = Math.floor((i + 1) * every) + 1;
    const avgRangeEnd = Math.min(Math.floor((i + 2) * every) + 1, len);
    const avgRangeLen = Math.max(1, avgRangeEnd - avgRangeStart);

    for (let j = avgRangeStart; j < avgRangeEnd; j += 1) {
      avgX += getX(data[j]);
      avgY += getY(data[j]);
    }
    avgX /= avgRangeLen;
    avgY /= avgRangeLen;

    const rangeOffs = Math.floor(i * every) + 1;
    const rangeTo = Math.min(Math.floor((i + 1) * every) + 1, len - 1);

    const pointAx = getX(data[a]);
    const pointAy = getY(data[a]);

    let maxArea = -1;
    let nextA = rangeOffs;

    for (let j = rangeOffs; j < rangeTo; j += 1) {
      const area =
        Math.abs(
          (pointAx - avgX) * (getY(data[j]) - pointAy) -
            (pointAx - getX(data[j])) * (avgY - pointAy),
        ) * 0.5;
      if (area > maxArea) {
        maxArea = area;
        nextA = j;
      }
    }

    sampled.push(data[nextA]);
    a = nextA;
  }

  sampled.push(data[len - 1]);
  return sampled;
}
