// Scale fixed-size interface text without zooming geometry or pointer coordinates.
// Relative units (e.g. the note editor's em headings) already inherit their scale.
module.exports = {
  plugins: [{
    postcssPlugin: 'studyflow-text-zoom',
    Declaration: {
      'font-size'(declaration) {
        const size = declaration.value;
        if (/^\d+(?:\.\d+)?px$/.test(size) && parseFloat(size) <= 32) {
          declaration.value = `calc(${size} * var(--ui-text-scale, 1))`;
        }
      },
    },
  }],
};
