import assert from 'node:assert/strict';
import test from 'node:test';
import { looks, randomLook, readProfile } from './profile';

test('random avatars are local recipes that exclude all five current slots', () => {
  assert.equal(looks.size, 8 * 12 * 4 * 5);
  const saved: string[] = [];
  for (let i = 0; i < 5; i++) {
    const id = randomLook(saved);
    assert.ok(looks.has(id));
    assert.ok(!saved.includes(id));
    saved.push(id);
  }
  const profile = { name: 'Dot', icon: saved[2], custom: saved.map(id => ({ id })) };
  assert.deepEqual(readProfile(JSON.parse(JSON.stringify(profile))), profile);
});

test('unknown variants and external image links fall back to Classic Pip', () => {
  const result = readProfile({
    name: '   ', icon: 'mix-bad', custom: [
      { id: 'mix-bad' }, { id: 'custom-id', src: 'https://example.org/image.png' },
    ],
  });
  assert.deepEqual(result, { name: 'Pip', icon: 'pip', custom: [] });
});
