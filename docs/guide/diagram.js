'use strict';

(() => {
  const canvas = document.getElementById('diagram-canvas');
  const image = document.getElementById('technical-diagram');
  const output = document.getElementById('diagram-zoom');
  const controls = document.querySelectorAll('.diagram-toolbar button');
  let scale = 1;
  let fitting = true;
  let loadFailed = false;

  function render(nextScale) {
    if (loadFailed) return;
    scale = Math.max(0.1, Math.min(2, nextScale));
    image.style.width = `${Math.round(2000 * scale)}px`;
    image.style.height = `${Math.round(2100 * scale)}px`;
    output.textContent = `${Math.round(scale * 100)}%`;
    document.getElementById('diagram-out').disabled = scale <= 0.1;
    document.getElementById('diagram-in').disabled = scale >= 2;
  }

  function fit() {
    fitting = true;
    render(canvas.clientWidth / 2000);
  }

  document.getElementById('diagram-fit').addEventListener('click', fit);
  document.getElementById('diagram-native').addEventListener('click', () => { fitting = false; render(1); });
  document.getElementById('diagram-out').addEventListener('click', () => { fitting = false; render(scale - 0.2); });
  document.getElementById('diagram-in').addEventListener('click', () => { fitting = false; render(scale + 0.2); });
  window.addEventListener('resize', () => { if (fitting) fit(); });

  function showLoadError() {
    if (loadFailed) return;
    loadFailed = true;
    document.getElementById('diagram-error').hidden = false;
    controls.forEach(button => { button.disabled = true; });
    console.error('The technical diagram SVG could not load.');
  }

  image.addEventListener('error', showLoadError);
  controls.forEach(button => { button.disabled = false; });
  fit();
  if (image.complete && image.naturalWidth === 0) showLoadError();
})();
