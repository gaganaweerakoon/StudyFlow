// FM Abhaya mapping data is from akuruAI/Pandukabhaya. See FmAbhaya-LICENSE.txt.
import profile from './fmAbhaya.json';

function substitutions(values: Record<string, string>) {
  const pattern = new RegExp(Object.keys(values).sort((a, b) => b.length - a.length)
    .map(key => key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'gu');
  return (text: string) => text.replace(pattern, match => values[match]);
}

const reorder = substitutions(profile.rules);
const convert = substitutions({ ...profile.singles, ...profile.combos, '¥': 'දූ' });

export function decodeLegacyFontRun(text: string, rawFont?: string) {
  // Decode by declared font, never by subject, document name, or the user's language.
  const font = rawFont?.replace(/^[A-Z]{6}\+/u, '').replace(/[^a-z]/gi, '').toLowerCase() ?? '';
  if (!/^fm(?:abhaya|ababld|samantha|emanee|bindumathi|derana|malithi)(?:x|bold|italic|bolditalic)*$/.test(font) ||
      /\p{Script=Sinhala}/u.test(text)) return text;
  return convert(reorder(text)).normalize('NFC');
}
