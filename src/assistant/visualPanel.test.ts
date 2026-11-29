import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildVisualArtifactId,
  extractConversationVisuals,
  extractMessageVisuals,
  readVisualWindowAutoOpen,
  writeVisualWindowAutoOpen,
} from './visualPanel';

const SAMPLE_INTERACTIVE_JSON = JSON.stringify(
  {
    title: 'Velocity–Time Graph & Displacement',
    subtitle: 'Uniform acceleration from rest',
    controls: [
      { id: 'v', type: 'slider', label: 'Final velocity', min: 0, max: 20, step: 1, default: 10, unit: 'm/s' },
    ],
    readouts: [{ label: 'Displacement', expr: '0.5 * v * 4', unit: 'm' }],
    visual: {
      type: 'plot',
      xLabel: 'Time (s)',
      yLabel: 'Velocity (m/s)',
      xMin: 0,
      xMax: 10,
      yMin: 0,
      yMax: 20,
      curves: [{ expr: 'v * x / 4', label: 'v(t)' }],
    },
  },
  null,
  2,
);

const SAMPLE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><title>Simple Circuit</title><rect width="200" height="100" fill="#fff"/></svg>`;

test('extractMessageVisuals extracts interactive specs and SVG diagrams with deterministic IDs', () => {
  const markdown = [
    'Here is your graph:',
    '```pip-interactive',
    SAMPLE_INTERACTIVE_JSON,
    '```',
    '',
    'And a diagram:',
    '```svg',
    SAMPLE_SVG,
    '```',
  ].join('\n');

  const visuals = extractMessageVisuals('msg-1', markdown);
  assert.equal(visuals.length, 2);

  assert.equal(visuals[0].kind, 'interactive');
  assert.equal(visuals[0].title, 'Velocity–Time Graph & Displacement');
  assert.equal(visuals[0].id, buildVisualArtifactId('msg-1', 'interactive', SAMPLE_INTERACTIVE_JSON));
  assert.ok(visuals[0].spec);

  assert.equal(visuals[1].kind, 'svg');
  assert.equal(visuals[1].title, 'Simple Circuit');
  assert.equal(visuals[1].id, buildVisualArtifactId('msg-1', 'svg', SAMPLE_SVG));
  assert.ok(visuals[1].svgMarkup);
});

test('extractConversationVisuals skips user messages, streaming messages, and malformed blocks', () => {
  const messages = [
    {
      id: 'u1',
      role: 'user',
      state: 'complete',
      text: `\`\`\`pip-interactive\n${SAMPLE_INTERACTIVE_JSON}\n\`\`\``,
    },
    {
      id: 'a1',
      role: 'assistant',
      state: 'streaming',
      text: `\`\`\`pip-interactive\n${SAMPLE_INTERACTIVE_JSON}\n\`\`\``,
    },
    {
      id: 'a2',
      role: 'assistant',
      state: 'complete',
      text: '```pip-interactive\n{ not valid json }\n```\n\n```svg\n<svg><script>alert(1)</script></svg>\n```',
    },
    {
      id: 'a3',
      role: 'assistant',
      state: 'complete',
      text: `\`\`\`interactive\n${SAMPLE_INTERACTIVE_JSON}\n\`\`\``,
    },
  ];

  const visuals = extractConversationVisuals(messages);
  assert.equal(visuals.length, 1);
  assert.equal(visuals[0].messageId, 'a3');
  assert.equal(visuals[0].kind, 'interactive');
});

test('readVisualWindowAutoOpen and writeVisualWindowAutoOpen fall back safely without browser storage', () => {
  assert.equal(readVisualWindowAutoOpen(), false);
  assert.doesNotThrow(() => writeVisualWindowAutoOpen(true));
});
