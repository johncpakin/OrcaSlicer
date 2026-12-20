/* Orca v2 style rules (DESIGN.md §3, §3.1). Every visual value comes from design-system/tokens/tokens.json:
   - no literal colours (hex, named, rgb()/hsl()…): use var(--token); color-mix() over tokens is fine
   - font-size / line-height / font-weight / font-family / z-index only from tokens (font-size may also be a
     relative em, e.g. .mono at .95em, or inherit)
   - no !important: precedence comes from cascade layers (styles/index.css)
   The generated tokens.css is the one place literal values live, so it is not linted. */
export default {
  ignoreFiles: ['**/dist/**', '**/node_modules/**'],
  rules: {
    'color-no-hex': true,
    'color-named': 'never',
    'function-disallowed-list': ['rgb', 'rgba', 'hsl', 'hsla', 'hwb', 'lab', 'lch', 'oklab', 'oklch'],
    'declaration-no-important': true,
    'declaration-property-unit-disallowed-list': {
      'font-size': ['px', 'rem', 'pt', 'vw', 'vh'],
      'line-height': ['px', 'rem', 'pt', 'em'],
    },
    'declaration-property-value-allowed-list': {
      'font-size': ['/^var\\(--fs-[0-7]\\)$/', 'inherit', '/^\\.?\\d*\\.?\\d+em$/'],
      'line-height': ['/^var\\(--lh-[a-z0-9-]+\\)$/', 'inherit', 'normal', '0'],
      'font-weight': ['/^var\\(--fw-[a-z]+\\)$/', 'inherit', 'normal'],
      'font-family': ['/^var\\(--font-(ui|display|mono)\\)$/', 'inherit'],
      'z-index': ['/^var\\(--z-[a-z-]+\\)$/', 'auto', '0', '1', '2', '3', '-1'],
      'letter-spacing': ['/^var\\(--ls-[a-z-]+\\)$/', '0', 'normal'],
      'box-shadow': ['/var\\(--/', 'none'],
    },
    'color-no-invalid-hex': true,
    'property-no-unknown': true,
    'unit-no-unknown': true,
    'block-no-empty': true,
    'declaration-block-no-duplicate-properties': [true, { ignore: ['consecutive-duplicates-with-different-values'] }],
    'selector-pseudo-class-no-unknown': true,
    'selector-pseudo-element-no-unknown': true,
    'at-rule-no-unknown': true,
    'no-invalid-double-slash-comments': true,
  },
};
