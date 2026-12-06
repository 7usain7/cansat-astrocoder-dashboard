interface SparklineProps {
  values: number[];
  color?: string;
}

export function Sparkline({ values, color = '#ff3750' }: SparklineProps) {
  if (values.length < 2) {
    return <svg aria-hidden="true" width="72" height="24" viewBox="0 0 72 24" />;
  }

  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const stepX = 72 / Math.max(1, values.length - 1);

  const points = values
    .map((v, i) => {
      const x = (i * stepX).toFixed(1);
      const y = (21 - ((v - min) / span) * 18).toFixed(1);
      return `${x},${y}`;
    })
    .join(' ');

  return (
    <svg aria-hidden="true" width="72" height="24" viewBox="0 0 72 24">
      <polyline
        fill="none"
        stroke={color}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={points}
      />
    </svg>
  );
}
