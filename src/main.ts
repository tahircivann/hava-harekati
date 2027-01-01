import '@fontsource/sofia-sans-extra-condensed/latin-900.css';
import '@fontsource/sofia-sans-extra-condensed/latin-ext-900.css';
import '@fontsource/sofia-sans/latin-500.css';
import '@fontsource/sofia-sans/latin-ext-500.css';
import '@fontsource/sofia-sans/latin-800.css';
import '@fontsource/sofia-sans/latin-ext-800.css';
import './style.css';
import { peerMatchmaking } from './infrastructure/network/peerNetwork';
import { loadRapier, RapierCollisionWorld } from './infrastructure/physics/RapierCollisionWorld';
import { App } from './presentation/App';
import { h } from './presentation/dom';
import { startGameLoop } from './presentation/GameLoop';
import { currentLanguage, inEveryLanguage, setLanguage, t } from './presentation/language/language';
import { POSTERS } from './presentation/menu/posters';
import { ModelLibrary } from './presentation/rendering/ModelLibrary';
import { loadSettings } from './presentation/settings';

const stage = document.querySelector<HTMLElement>('#game')!;

const settings = loadSettings();
setLanguage(settings.language);
inEveryLanguage(() => (document.documentElement.lang = currentLanguage()));

const start = async (): Promise<void> => {
  const bar = h('i');
  const { field, ink } = POSTERS[settings.aircraft];
  stage.replaceChildren(h('div', { className: 'loading', style: `--field:${field};--ink:${ink}` }, h('p', {}, 'HAVA HAREKATI'), h('div', { className: 'bar' }, bar)));
  const [models] = await Promise.all([
    ModelLibrary.load((fraction) => (bar.style.width = `${fraction * 100}%`)),
    loadRapier(),
    // The letters are measured, and the flight display paints with them. Both parts of each font: ş is in the second one.
    document.fonts.load('900 100px "Sofia Sans Extra Condensed"', 'Aş'),
    document.fonts.load('800 13px "Sofia Sans"', 'Aş'),
  ]);
  const app = new App(stage, models, (terrain) => new RapierCollisionWorld(terrain), peerMatchmaking, settings);
  app.open(new URLSearchParams(location.search).get('join'));
  startGameLoop(
    (seconds) => app.advance(seconds),
    (seconds) => app.draw(seconds),
  );
  if (import.meta.env.DEV) Object.assign(window, { app });
};

start().catch((error: unknown) => {
  console.error(error);
  stage.replaceChildren(
    h(
      'div',
      { className: 'loading' },
      h('p', {}, t('The game could not start')),
      h('small', {}, t('It needs a browser with WebGL 2 and WebAssembly. Update your browser, or turn on hardware acceleration, and reload.')),
    ),
  );
});
