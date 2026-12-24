const chatMarkdown = globalThis.markdownit({ html: false, breaks: true }).disable('image');

// Markdown table alignment must use our stylesheet, not CSP-blocked inline styles.
for (const type of ['th_open', 'td_open']) {
  chatMarkdown.renderer.rules[type] = (tokens, index, options, _env, renderer) => {
    const token = tokens[index];
    const styleIndex = token.attrIndex('style');
    if (styleIndex >= 0) {
      const alignment = token.attrs[styleIndex][1].replace('text-align:', '');
      token.attrs.splice(styleIndex, 1);
      if (['left', 'center', 'right'].includes(alignment))
        token.attrJoin('class', `align-${alignment}`);
    }
    return renderer.renderToken(tokens, index, options);
  };
}

// Model and user content are untrusted: keep HTML and image loading disabled.
globalThis.renderMarkdown = (source) => {
  return chatMarkdown.render(source);
};
