import { h } from '../dom';
import { t } from '../language/language';
import { headline, iconButton, redraw, shout } from './parts';

/** A page that opens over whatever is on the screen, which goes on changing below it. */
export class Drawer {
  readonly root = h('dialog', { className: 'drawer' });

  /** `name` chooses the layout. Opening another page replaces the one before. */
  open(name: string, title: string, ...content: (Node | null)[]): void {
    this.root.dataset.page = name;
    redraw(this.root, h('header', {}, headline('h2', shout(title)), iconButton('close', t('Close'), () => this.close())), ...content);
    if (!this.root.open) this.root.showModal();
  }

  close(): void {
    if (this.root.open) this.root.close();
  }
}
