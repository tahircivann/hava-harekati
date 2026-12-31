import '@fontsource/saira-stencil-one/latin-400.css';
import '@fontsource/saira-stencil-one/latin-ext-400.css';
import '@fontsource/saira-semi-condensed/latin-400.css';
import '@fontsource/saira-semi-condensed/latin-ext-400.css';
import '@fontsource/saira-semi-condensed/latin-600.css';
import '@fontsource/saira-semi-condensed/latin-ext-600.css';
import './style.css';
import { peerMatchmaking } from './infrastructure/network/peerNetwork';
import { loadRapier, RapierCollisionWorld } from './infrastructure/physics/RapierCollisionWorld';
import { App } from './presentation/App';
import { h } from './presentation/dom';
import { startGameLoop } from './presentation/GameLoop';
import { currentLanguage, inEveryLanguage, setLanguage, t } from './presentation/language/language';
import { ModelLibrary } from './presentation/rendering/ModelLibrary';
import { loadSettings } from './presentation/settings';

const stage = document.querySelector<HTMLElement>('#game')!;

const settings = loadSettings();
setLanguage(settings.language);
inEveryLanguage(() => (document.documentElement.lang = currentLanguage()));

const start = async (): Promise<void> => {
  const bar = h('i');
  stage.replaceChildren(h('div', { className: 'loading' }, h('p', {}, 'Hava Harekatı'), h('div', { className: 'bar' }, bar)));
  const [models] = await Promise.all([
    ModelLibrary.load((fraction) => (bar.style.width = `${fraction * 100}%`)),
    loadRapier(),
    document.fonts.load('600 13px "Saira Semi Condensed"'),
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
