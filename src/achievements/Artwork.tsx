import React, { useState } from 'react';
import { Award, LockKeyhole, Trophy, Package } from 'lucide-react';
import files from './artwork.json';
import { equipment, slot } from './catalogue';

const art: Record<string, { file: string; width: number }[]> = files;
export function Artwork({
  id,
  size,
  locked = false,
  hidden = false,
  overlay = false,
}: {
  id: string;
  size: number;
  locked?: boolean;
  hidden?: boolean;
  overlay?: boolean;
}) {
  const [failure, fail] = useState('');
  const variants = art[id];
  const style: React.CSSProperties = {
    width: size,
    height: id.startsWith('illustration.') ? size / 2 : size,
    objectFit: 'contain',
    flexShrink: 0,
    pointerEvents: 'none',
  };
  if (!variants?.length || failure === id || hidden) {
    if (overlay || id.startsWith('illustration.')) return null;
    const Icon = hidden
      ? LockKeyhole
      : id.startsWith('trophy.')
        ? Trophy
        : id.startsWith('cosmetic.')
          ? Package
          : Award;
    return (
      <span
        style={{ ...style, display: 'grid', placeItems: 'center', color: 'var(--text-secondary)' }}
        aria-hidden
      >
        <Icon size={size * 0.62} strokeWidth={1.35} />
      </span>
    );
  }
  const artwork = (
    <img
      alt=""
      style={style}
      draggable={false}
      decoding="async"
      src={'/achievements/' + variants[0].file}
      srcSet={variants.map((v) => '/achievements/' + v.file + ' ' + v.width + 'w').join(', ')}
      sizes={size + 'px'}
      onError={() => fail(id)}
    />
  );
  if (!locked) return artwork;
  return (
    <span className="ac-locked" aria-hidden="true">
      {artwork}
      <span><LockKeyhole size={size > 80 ? 17 : 11} strokeWidth={2.4} /></span>
    </span>
  );
}

export function PipGear({ items }: { items: string[] }) {
  return (
    <>
      {items
        .filter((id) => Object.hasOwn(equipment, id))
        .map((id) => {
          const cap = slot(id) === 'head',
            neck = slot(id) === 'neck',
            bag = id.endsWith('satchel');
          const size = cap ? 31 : neck ? 32 : bag ? 19 : 13;
          return (
            <span
              key={id}
              aria-hidden
              style={{
                position: 'absolute',
                pointerEvents: 'none',
                zIndex: neck ? 2 : 3,
                left: cap ? 1 : neck ? 1 : bag ? 21 : 22,
                top: cap ? -18 : neck ? 7 : bag ? 13 : 15,
                width: size,
                height: size,
                clipPath: cap ? 'inset(0 0 5px)' : neck ? 'inset(13px 0 0)' : undefined,
              }}
            >
              <Artwork id={id} size={size} overlay />
            </span>
          );
        })}
    </>
  );
}
