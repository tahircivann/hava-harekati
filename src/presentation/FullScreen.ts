import { h } from './dom';
import { inEveryLanguage, t } from './language/language';
import { icon } from './menu/parts';

type LockableOrientation = ScreenOrientation & { lock?: (to: string) => Promise<void> };

/** The button for full screen, and what the player last chose. */
export class FullScreen {
  /** Browsers without full screen, such as Safari on an iPhone, do not get the button. */
  readonly button = h('button', { type: 'button', className: 'tool', id: 'full-screen', hidden: !document.fullscreenEnabled }, icon('full'));
  /** Null until the player has used the button. */
  private wanted: boolean | null = null;

  constructor() {
    this.button.addEventListener('click', () => {
      this.wanted = !this.active;
      if (this.wanted) void this.enter();
      else void document.exitFullscreen().catch(() => {});
    });
    document.addEventListener('fullscreenchange', () => this.label());
    inEveryLanguage(() => this.label());
  }

  /**
   * Call on a click or a tap that starts or continues a flight. Escape opens the menu but also ends
   * full screen, so this brings it back. Phones always want it unless the player said no.
   */
  resume(onPhone: boolean): void {
    if (!this.active && (this.wanted ?? onPhone)) void this.enter();
  }

  private get active(): boolean {
    return document.fullscreenElement !== null;
  }

  private async enter(): Promise<void> {
    try {
      await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
      await (screen.orientation as LockableOrientation).lock?.('landscape');
    } catch {
      // The game works in a normal window as well.
    }
  }

  private label(): void {
    const text = t(this.active ? 'Leave full screen' : 'Full screen');
    this.button.classList.toggle('active', this.active);
    this.button.ariaLabel = text;
    this.button.title = text;
  }
}
