/** Centre-screen "Respawn in N" while the own hero is dead (demo rule until Prep exists). Plain DOM. */
export class RespawnBanner {
  private readonly el = document.createElement('div');
  private shown = '';

  constructor(parent: HTMLElement) {
    Object.assign(this.el.style, {
      position: 'fixed',
      left: '50%',
      top: '38%',
      transform: 'translate(-50%, -50%)',
      padding: '10px 18px',
      font: '700 22px system-ui, sans-serif',
      color: '#fff',
      background: 'rgba(0,0,0,0.55)',
      borderRadius: '8px',
      pointerEvents: 'none',
      display: 'none',
      zIndex: '12',
    });
    this.el.dataset.testid = 'respawn-banner';
    parent.appendChild(this.el);
  }

  /** `seconds` until respawn, or null to hide. */
  update(seconds: number | null): void {
    const text = seconds === null ? '' : `Respawn in ${Math.max(0, Math.ceil(seconds))}`;
    if (text === this.shown) return;
    this.shown = text;
    this.el.textContent = text;
    this.el.style.display = text ? 'block' : 'none';
  }

  dispose(): void {
    this.el.remove();
  }
}
