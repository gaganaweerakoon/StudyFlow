export const faces = {
  cloud: 'Cloud', scholar: 'Scholar', heart: 'Heart', sunny: 'Sunny',
  frog: 'Frog', music: 'Music', artist: 'Artist', star: 'Star', pip: 'Classic Pip',
};

export type PipProfile = {
  name: string;
  icon: string;
  custom: { id: string; src?: string }[];
};

// Stable keys let generated portraits survive restarts without storing image data.
const palette = {
  mint: '#78edbe', peach: '#ffae83', lavender: '#b9a1ff', lemon: '#ffe46e',
  sky: '#79ceff', rose: '#ff92bc', pearl: '#eef0ff', lime: '#b8ef75',
  melon: '#fb8569', turquoise: '#53dfdf', orchid: '#e699f1', honey: '#ffbe48',
};
const expressions = ['bright', 'sleepy', 'wink', 'happy'] as const;
const details = ['blush', 'specs', 'bow', 'beret', 'headphones'] as const;
type Look = { shape: string; color: string; expression: typeof expressions[number]; detail: typeof details[number] };

export const looks = new Map<string, Look>();
for (const shape of Object.keys(faces).filter(id => id !== 'pip')) {
  for (const [name, color] of Object.entries(palette)) {
    for (const expression of expressions) {
      for (const detail of details) {
        looks.set(`mix-${shape}-${name}-${expression}-${detail}`, { shape, color, expression, detail });
      }
    }
  }
}

export function randomLook(excluded: string[]) {
  const choices = Array.from(looks.keys()).filter(key => !excluded.includes(key));
  return choices[Math.floor(Math.random() * choices.length)];
}

export const cleanName = (value: string) =>
  value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, 24) || 'Pip';

// A chat can render the same portrait many times. Validate saved images once per profile.
const profiles = new WeakMap<PipProfile, PipProfile>();
export function readProfile(raw?: PipProfile): PipProfile {
  if (!raw || typeof raw !== 'object') return { name: 'Pip', icon: 'pip', custom: [] };
  const saved = profiles.get(raw);
  if (saved) return saved;
  const custom = Array.isArray(raw?.custom) ? raw.custom.slice(0, 5).filter(item =>
    typeof item?.id === 'string' && (looks.has(item.id) || (
    /^custom-[\w-]{1,40}$/.test(item.id) &&
    typeof item.src === 'string' && item.src.length <= 90000 &&
    /^data:image\/(webp|png);base64,[a-zA-Z0-9+/=]+$/.test(item.src)))) : [];
  const icon = raw?.icon;
  const result = {
    name: typeof raw?.name === 'string' ? cleanName(raw.name) : 'Pip',
    icon: typeof icon === 'string' && (Object.hasOwn(faces, icon) || custom.some(row => row.id === icon))
      ? icon : 'pip',
    custom,
  };
  profiles.set(raw, result);
  return result;
}
