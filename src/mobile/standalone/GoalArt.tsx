import { useId } from 'react';

// Illustrate the current stage without tying the artwork to a particular subject.
export function GoalArt({ ratio }: { ratio: number }) {
  const id = useId();
  const fill = 'url(#' + id + ')';
  return (
    <svg className="goal-art" viewBox="0 0 120 96" fill="none" aria-hidden="true"
      stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2=".8" y2="1">
          <stop stopColor="currentColor" stopOpacity=".46" />
          <stop offset="1" stopColor="currentColor" />
        </linearGradient>
      </defs>
      <circle cx="66" cy="50" r="44" strokeOpacity=".19" />
      <circle cx="66" cy="50" r="37" fill="currentColor" opacity=".08" />
      <path d="M22 24h8m-4-4v8m71-6h5m-2.5-2.5v5M99 67h9m-4.5-4.5v9" />
      <circle cx="37" cy="12" r="1.8" />
      <ellipse cx="65" cy="83" rx="36" ry="3" stroke="none" fill="currentColor" opacity=".16" />
      {ratio === 1 ? (
        <>
          <path d="M45 28H31q0 21 21 22m35-22h14q0 21-21 22" strokeWidth="4" />
          <path d="M61 54h10v15H61zM43 21h46c-2 26-11 39-23 39S45 47 43 21z" fill="white" />
          <path d="M48 25h37Q82 56 66 56T48 25Z" fill={fill} stroke="none" />
          <rect x="39" y="17" width="54" height="7" rx="3.5" fill="white" />
          <path d="m66 28 3 7 8 1-6 6 1 7-6-4-7 4 2-7-6-6 8-1Z" fill="white" />
          <path d="M54 67h24l6 12H48z" fill={fill} />
          <rect x="44" y="76" width="44" height="6" rx="2" fill="white" />
        </>
      ) : ratio >= .5 ? (
        <>
          <circle cx="88" cy="39" r="14" fill="currentColor" opacity=".25" />
          <path d="M9 79 36 43l27 36zM59 79l29-29 23 29Z" fill={fill} opacity=".46" />
          <path d="M65 34V10m1 1q7-4 14 0t12 0v14q-6 4-12 0t-14 0Z" fill={fill} />
          <path d="M28 81 65 31l33 50z" fill="white" />
          <path d="m28 81 22-30 8 6 7-8 9 8 5-5 19 29z" fill={fill} />
          <path d="M49 80c4-9 30-8 20-13s-8-4-4-10" stroke="white" strokeWidth="2.5" strokeDasharray="3 4" />
        </>
      ) : ratio > 0 ? (
        <g transform="rotate(36 62 47)">
          <path d="M48 43Q33 50 34 72l16-8m25-21q15 7 14 29l-16-8" fill={fill} />
          <path d="M50 62Q40 25 62 7q21 18 11 55z" fill="white" />
          <path d="M50 24Q54 13 62 7q7 6 11 17Z" fill={fill} />
          <circle cx="62" cy="39" r="8" fill={fill} />
          <path d="M58 39q0-4 4-4" stroke="white" />
          <rect x="49" y="62" width="25" height="6" rx="2" fill={fill} />
          <path d="M62 89q-16-19 0-18t0 18Z" fill={fill} />
        </g>
      ) : (
        <>
          <path d="M5 65c30 29 46-9 26-7S29 89 55 65" strokeDasharray="3 4" />
          <path d="m25 38 76-20-22 50-21-14-12 12-1-20Z" fill="white" />
          <path d="M45 46 101 18 53 52l-7 14Z" fill={fill} />
          <path d="M53 52 101 18 79 68z" fill={fill} />
        </>
      )}
    </svg>
  );
}
