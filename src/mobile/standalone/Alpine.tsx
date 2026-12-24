// Original vector landscape. Seeded variation keeps the trees still on clock updates.
import { memo } from 'react';
export const Alpine = memo(function Alpine() {
  let seed = 917;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  function grove(
    left: number,
    right: number,
    base: (x: number) => number,
    height: number,
    color: string,
  ) {
    const trees = [];
    for (let x = left; x < right; x += 1 + random() * height * 0.12) {
      const h = (0.24 + random() * 0.85) * height;
      trees.push(
        <use
          key={x}
          href="#sf-pine"
          transform={`translate(${x} ${base(x)}) scale(${h / 100})`}
        />,
      );
    }
    return <g fill={color}>{trees}</g>;
  }
  return (
    <svg
      className="alpine"
      aria-hidden="true"
      viewBox="0 0 640 230"
      preserveAspectRatio="xMaxYMid slice"
    >
      <defs>
        <linearGradient id="sf-sky" x2=".15" y2="1">
          <stop stopColor="#aabaff" />
          <stop offset=".54" stopColor="#ffddcf" />
          <stop offset="1" stopColor="#f7c39b" />
        </linearGradient>
        <linearGradient id="sf-lake" x2="0" y2="1">
          <stop stopColor="#facfcf" />
          <stop offset="1" stopColor="#848de5" />
        </linearGradient>
        <linearGradient id="sf-fog">
          <stop stopColor="#e5e6ff" />
          <stop offset=".33" stopColor="#e5e6ff" stopOpacity=".97" />
          <stop offset=".72" stopColor="#e5e6ff" stopOpacity="0" />
        </linearGradient>
        <path
          id="sf-pine"
          d="M0 -100L-6 -78 -3 -80 -10 -64 -5 -67 -14 -51 -8 -53 -17 -36 -10 -39 -21 -19 -12 -22 -24 -4 -2 -8 -2 0H2V-8L23 -4 11 -22 20 -19 10 -39 16 -36 7 -53 14 -51 5 -68 10 -65 3 -81 6 -78Z"
        />
      </defs>
      <rect width="640" height="230" fill="url(#sf-sky)" />
      <circle cx="494" cy="85" r="54" fill="#fff4cd" opacity=".26" />
      <circle cx="494" cy="85" r="38" fill="#fff7d6" />
      <path
        fill="#fff6ee"
        opacity=".6"
        d="M350 65Q365 61 376 62Q388 49 408 60L446 65ZM518 53L554 48Q569 35 591 46L640 48V53Z"
      />
      <path
        fill="#a59bda"
        d="M210 112L338 73 356 80 376 75 414 96 438 87 472 108 508 98 532 80 542 83 581 55 605 70 640 50V185H210Z"
      />
      <path
        fill="#777ed0"
        d="M245 134L315 113 377 86 402 104 416 102 453 126 495 135 528 116 540 118 588 87 601 90 640 70V175H245Z"
      />
      <path
        fill="#5965b5"
        d="M304 125L340 104 359 111 378 108 397 120 407 121 447 146 494 161H304ZM473 165Q550 140 565 120L590 115 640 91V168Z"
      />
      <path fill="url(#sf-lake)" d="M250 157H640V230H250Z" />
      {Array.from({ length: 55 }, (_, i) => (
        <rect
          key={i}
          x={494 + (random() - 0.5) * (i + 18) * 2}
          y={158 + i * 1.3}
          width={3 + random() * 21}
          height={0.4 + random()}
          fill="#ffeed6"
          opacity={random() * 0.85}
        />
      ))}
      <path fill="#424e9c" d="M500 168L640 122V170Z" />
      {grove(513, 640, (x) => 170 - (x - 500) * 0.32, 18, '#424e9c')}
      <path fill="#424e9c" d="M245 110L472 177 245 184Z" />
      {grove(270, 450, (x) => 113 + (x - 245) * 0.3, 21, '#424e9c')}
      <path fill="#303a80" d="M640 158L536 201 430 230H640Z" />
      {grove(530, 640, (x) => 209 - (x - 530) * 0.4, 52, '#303a80')}
      {grove(570, 661, (x) => 235 - (x - 565) * 0.28, 105, '#1d255e')}
      <path fill="#1d255e" d="M500 231L640 193V231Z" />
      <path fill="#343d85" d="M210 140L366 191 468 231H210Z" />
      {grove(250, 428, (x) => 163 + (x - 250) * 0.36, 47, '#343d85')}
      {grove(321, 407, (x) => 246, 94, '#232c6c')}
      <rect width="640" height="230" fill="url(#sf-fog)" />
      <path
        d="M396 39q6 0 10 5 2-6 9-8m7 17q4 0 7 3 2-4 6-4m-54 1q4 0 6 3 1-4 5-5"
        fill="none"
        stroke="#414482"
        strokeLinecap="round"
        strokeWidth="1.7"
      />
    </svg>
  );
});
