/** Smallest touch target (CLAUDE.md mobile rules). */
export const MIN_TOUCH_PX = 44;

/** A dev-tool button: ≥ 44 px, labelled for screen readers, dark translucent. Shared by every debug control. */
export function debugButton(label: string, title: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.textContent = label;
  b.title = title;
  b.setAttribute('aria-label', title);
  Object.assign(b.style, {
    minWidth: `${MIN_TOUCH_PX}px`,
    minHeight: `${MIN_TOUCH_PX}px`,
    font: '600 16px ui-monospace, Menlo, Consolas, monospace',
    color: '#fff',
    background: 'rgba(0,0,0,0.55)',
    border: '1px solid rgba(255,255,255,0.35)',
    borderRadius: '8px',
    touchAction: 'manipulation',
  });
  b.addEventListener('click', onClick);
  return b;
}
