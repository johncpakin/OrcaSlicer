/* orca/no-inline-style — the owner's rule: every look lives in the design system, never in inline CSS.
   A `style` prop is an error, with one exception: style={cssVars({ '--name': value })}, which can only set
   CSS custom properties (a swatch colour, a progress width, an anchored menu position). The stylesheet
   decides what those variables do. See src/lib/cssVars.ts. */
export default {
  meta: {
    type: 'problem',
    docs: { description: 'Forbid inline style props except style={cssVars({...})}' },
    messages: {
      inline: 'No inline styles: put the look in design-system/styles. For a dynamic value pass a CSS variable with style={cssVars({ "--name": value })}.',
    },
    schema: [],
  },
  create(context) {
    return {
      JSXAttribute(node) {
        if (node.name.type !== 'JSXIdentifier' || node.name.name !== 'style') return;
        const v = node.value;
        const ok = v && v.type === 'JSXExpressionContainer' && v.expression.type === 'CallExpression' &&
          v.expression.callee.type === 'Identifier' && v.expression.callee.name === 'cssVars';
        if (!ok) context.report({ node, messageId: 'inline' });
      },
    };
  },
};
