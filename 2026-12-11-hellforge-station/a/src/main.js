import { Game } from './game.js';
import { installTourPolish } from './director/tourpolish.js';
import { installRenderPolish } from './render/renderpolish.js';

const container = document.getElementById('game-container');
const hudRoot = document.getElementById('hud');
let game = null;
let fatalElement = null;

function reportFatal(error) {
  console.error('Hellforge Station initialization failed', error);
  if (fatalElement) fatalElement.remove();
  fatalElement = document.createElement('div');
  fatalElement.className = 'hud-fatal-error';
  fatalElement.setAttribute('role', 'alert');
  const message = error?.message || String(error);
  fatalElement.textContent = `HELLFORGE RENDER FAULT // ${message}`;
  document.body.appendChild(fatalElement);
}

async function boot() {
  try {
    game = new Game(container, hudRoot);
    window.__HELLFORGE__ = {
      get game() {
        return game;
      },
      diagnostics() {
        return game?.getDiagnostics() || { initialized: false };
      },
      toggleDirector() {
        game?.toggleDirector();
      },
      restart() {
        game?.restart();
      }
    };

    await game.init();
    installRenderPolish(game);
    installTourPolish(game.director);
    game.start();

    window.addEventListener('resize', () => game?.resize(), { passive: true });
    window.addEventListener('orientationchange', () => game?.resize(), { passive: true });
    window.addEventListener('hellforge-error', event => reportFatal(event.detail));

    document.addEventListener('visibilitychange', () => {
      if (!game) return;
      if (document.hidden) {
        game.audio?.suspend();
      } else {
        game.resize();
        game.time.lastNow = null;
      }
    });

    window.addEventListener('beforeunload', () => {
      game?.dispose();
    }, { once: true });
  } catch (error) {
    reportFatal(error);
    if (game?.canvas && game?.renderer && game?.scene && game?.camera) {
      try {
        game.renderer.render(game.scene, game.camera);
      } catch (renderError) {
        console.error('Fallback render failed', renderError);
      }
    }
  }
}

boot();