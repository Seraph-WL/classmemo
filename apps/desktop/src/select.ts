import './select.css';

// A base-select picker dispatches key events through its containing document,
// including from inside a ShadowRoot. Escape belongs to the open picker first.
if (CSS.supports('selector(select:open)')) {
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && event.composedPath().some(node => node instanceof HTMLSelectElement && node.matches(':open'))) {
      event.stopPropagation();
    }
  }, true);
}
