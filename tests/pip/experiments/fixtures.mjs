import { heldOut, pages, languages } from '../evidence/fixtures.mjs';

// Diagnostic pair only. Exponents are deliberately not part of the held score.
export const corpus = [
  ...pages.filter(p => p.text.trim()),
  ...['10⁻³', '10³'].map((value, i) => ({
    id: 'dose' + i, document: 'dose' + i, revision: '1', pdfIndex: 0,
    printed: '1', crop: null, text: 'Dose is ' + value + ' mg.',
  })),
];

export const queries = [
  ...heldOut,
  ...['10⁻³', '10³'].flatMap((value, i) =>
    ['Which dose is', 'මාත්‍රාව කුමක්ද', 'Dose eka mokakda'].map((prefix, j) => ({
      id: 'dose' + i + '-' + languages[j], language: languages[j], split: 'probe',
      family: 'exponents', query: prefix + ' ' + value + ' mg?', required: ['dose' + i],
    }))),
];
