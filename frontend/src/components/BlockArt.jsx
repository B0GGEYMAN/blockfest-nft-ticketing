import { memo } from 'react';

// Every event gets its own pattern of city blocks, drawn from its number.
const SCHEMES = [
  ['#1b1464', '#ffc81f', '#ff5f8f', '#ffffff'],
  ['#d81e5b', '#ffc81f', '#1b1464', '#ffd9e6'],
  ['#0a6c74', '#ffc81f', '#ffffff', '#ff5f8f'],
  ['#3d5afe', '#ffffff', '#1b1464', '#ffc81f'],
];

const SHAPES = [
  () => <path d="M0 0h10v10H0z" />,
  () => <path d="M0 0h10A10 10 0 0 1 0 10z" />,
  () => <path d="M0 0l10 10H0z" />,
  () => <circle cx="5" cy="5" r="5" />,
  () => <path d="M0 10V5a5 5 0 0 1 10 0v5z" />,
  () => <path d="M0 0h10v3H0zM0 6h10v3H0z" />,
];

/** Small deterministic generator (mulberry32), so an event always looks the same. */
function generator(seed) {
  let state = seed;
  return (limit) => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % limit;
  };
}

function BlockArt({ seed, columns = 5, rows = 5, muted = false }) {
  const number = Number(BigInt(seed) % 100_003n);
  const next = generator(number * 7919 + 17);
  const [ground, ...inks] = SCHEMES[number % SCHEMES.length];
  const tiles = Array.from({ length: columns * rows }, (_, i) => {
    const shape = SHAPES[next(SHAPES.length)];
    const turn = next(4) * 90;
    const ink = inks[next(inks.length)];
    if (next(6) === 0) return null;
    return (
      <g key={i} fill={ink} transform={`translate(${(i % columns) * 10} ${Math.floor(i / columns) * 10}) rotate(${turn} 5 5)`}>
        {shape()}
      </g>
    );
  });
  return (
    <svg className={`block-art${muted ? ' muted' : ''}`} viewBox={`0 0 ${columns * 10} ${rows * 10}`} preserveAspectRatio="xMidYMin slice" aria-hidden="true">
      <path d={`M0 0h${columns * 10}v${rows * 10}H0z`} fill={ground} />
      {tiles}
    </svg>
  );
}

export default memo(BlockArt);
