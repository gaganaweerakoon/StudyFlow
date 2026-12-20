import { useId } from 'react';
import { looks, type PipProfile } from './profile';

const shapes: Record<string, [string, string]> = {
  cloud: ['#e8eafa', 'M20 29C22 10 38 4 51 13C68 6 84 19 82 36C96 46 91 67 76 71C71 91 54 95 40 85C20 91 7 76 14 58C2 47 6 33 20 29Z'],
  scholar: ['#ffda36', 'M32 18Q48 -3 63 18L90 67Q97 89 74 87Q49 81 21 87Q-2 87 8 64Z'],
  heart: ['#dc51cf', 'M48 28C25 -2 -7 23 10 54L32 82Q48 98 65 80L86 51C102 19 66 1 48 28Z'],
  sunny: ['#ff7245', 'M36 12Q47 0 61 13Q79 8 80 27Q98 33 88 48Q98 63 79 70Q79 88 60 84Q47 99 34 84Q15 88 15 69Q-3 61 7 46Q-3 30 16 25Q18 8 36 12Z'],
  frog: ['#c6e955', 'M13 37Q14 8 28 9Q37 9 41 20H55Q61 7 70 9Q86 10 83 38C106 70 82 86 48 86C14 86 -9 70 13 37Z'],
  music: ['#ef8294', 'M30 22C19 -3 73 -4 64 22C102 40 88 90 48 91C7 91 -5 40 30 22Z'],
  artist: ['#418aff', 'M17 28L50 15Q74 9 82 34L86 60Q83 77 67 85L40 91Q25 90 15 75L7 56Q5 43 17 28Z'],
  star: ['#faed76', 'M48 16L83 44Q92 51 82 61L57 87Q48 96 39 87L12 60Q5 50 15 41Z'],
};

export function Portrait({ profile }: { profile: PipProfile }) {
  const key = useId();
  const look = looks.get(profile.icon);
  const id = look?.shape ?? profile.icon;
  const custom = profile.custom.find(row => row.id === id);
  if (custom?.src) return <img alt="" draggable={false} src={custom.src} style={{ width: '100%', height: '100%', borderRadius: '30%' }} />;
  const [base, path] = shapes[id] ?? shapes.cloud;
  const color = look?.color ?? base;
  const glasses = !look && (id === 'heart' || id === 'star');
  const specs = look ? look.detail === 'specs' : id === 'scholar';
  const bow = look ? look.detail === 'bow' : id === 'frog' || id === 'scholar';
  const beret = look ? look.detail === 'beret' : id === 'artist';
  const headphones = look ? look.detail === 'headphones' : id === 'music';
  const sleepy = look ? look.expression === 'sleepy' : id === 'music' || id === 'scholar';
  const y = look ? 45 : id === 'frog' ? 26 : id === 'scholar' ? 37 : id === 'cloud' ? 44 : 45;
  const gap = look ? 13 : id === 'frog' ? 20 : id === 'cloud' ? 9 : 13;
  return (
    <svg aria-hidden="true" viewBox="0 0 96 96" width="100%" height="100%">
      <defs>
        <radialGradient id={key} cx=".43" cy=".36" r=".62">
          <stop stopColor="white" stopOpacity=".24" />
          <stop offset=".68" stopColor="white" stopOpacity="0" />
          <stop offset="1" stopColor="#252444" stopOpacity=".26" />
        </radialGradient>
      </defs>
      <path d={path} fill={color} />
      <path d={path} fill={`url(#${key})`} />
      <g fill="#181922" stroke="#181922" strokeWidth="3" strokeLinecap="round">
        {[-1, 1].map(side => (
          <g key={side} transform={`translate(${48 + side * gap} ${y}) rotate(-7)`}>
            {!look && id === 'frog' && <circle r="10" fill="white" stroke="none" />}
            {look?.detail === 'blush' && <ellipse cy="11" cx={side * 4} rx="7" ry="3" fill="#ee6175" opacity=".63" stroke="none" />}
            {look?.expression === 'happy' ? <path d="M-5 2Q0 -7 5 2" fill="none" /> :
              sleepy || (look?.expression === 'wink' && side > 0) ? <path d="M-6 0Q0 6 6 0" fill="none" /> :
              <ellipse rx={glasses ? 12 : 4.3} ry={glasses ? 11 : 6.3} stroke="none" />}
            {specs && <circle r="11" fill="none" />}
          </g>
        ))}
        {specs && <path d={`M46 ${y}h4`} />}
        {look && <path d="M43 59Q48 65 53 59" fill="none" />}
        {glasses && <path d="M20 41H76" />}
        {!look && id === 'sunny' && <g fill="none"><circle cx="61" cy="45" r="11" /><path d="M69 53Q73 68 84 65" /></g>}
        {bow && <path d="M32 73L64 86V73L32 86Z" strokeLinejoin="round" />}
        {beret && <ellipse cx="40" cy="19" rx="32" ry="10" transform="rotate(-16 40 19)" />}
        {headphones && <><path d="M7 56C2 4 94 4 89 56" fill="none" /><rect x="3" y="41" rx="5" width="10" height="24" /><rect x="83" y="41" rx="5" width="10" height="24" /></>}
        {id === 'star' && !beret && !headphones && <circle cx="48" cy="14" r="11" fill={color} stroke="none" />}
      </g>
    </svg>
  );
}
