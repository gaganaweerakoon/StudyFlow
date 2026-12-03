// Keep the same Unicode detection and font fallback, but never fetch a font
// stylesheet from the network in the disposable mounted-Notes acceptance.
export * from '../../src/notes/unicodeFonts';
export { detectUnicodeScripts as ensureUnicodeFontsForText } from '../../src/notes/unicodeFonts';
