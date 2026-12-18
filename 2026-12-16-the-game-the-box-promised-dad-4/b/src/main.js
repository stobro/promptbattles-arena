// Entry point: one canvas, one interface root, one game.

import { Game } from './game.js';

const NOTICE = 'The game could not be started. Please reload the page, or try another browser.';

// The page may already have said something more precise; that stays.
function report(text, error) {
  if (error) console.error(error);
  const notice = document.getElementById('notice');
  if (notice && notice.hidden && typeof window.showNotice === 'function') window.showNotice(text);
}

const canvas = document.getElementById('game');

canvas.addEventListener('webglcontextlost', (event) => {
  event.preventDefault();
  report('The graphics card has taken a break. Please reload the page.');
});

try {
  new Game(canvas, document.getElementById('ui')).start();
} catch (error) {
  report(NOTICE, error);
}