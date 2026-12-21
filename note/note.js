'use strict';

// Both audiences and all examples remain readable in the unenhanced HTML.
(() => {
  const panels = Array.from(document.querySelectorAll('.feature'));
  const links = Array.from(document.querySelectorAll('.audience a'));
  function activateAudience() {
    const id = location.hash === '#partner' ? 'partner' : 'customer';
    for (const panel of panels) {
      if (panel instanceof HTMLElement) panel.hidden = panel.id !== id;
    }
    for (const link of links) {
      if (link.getAttribute('href') === '#' + id) link.setAttribute('aria-current','location');
      else link.removeAttribute('aria-current');
    }
  }
  activateAudience();
  window.addEventListener('hashchange', () => {
    // Jumping to an article or manual must not reset the selected example.
    if (!location.hash || ['#partner','#customer'].includes(location.hash)) {
      activateAudience();
      document.querySelector('.lead-area')?.scrollIntoView({block:'start'});
    }
  });

  for (const demo of document.querySelectorAll('[data-demo]')) {
    const modes = demo.querySelector('.modes');
    if (!(modes instanceof HTMLElement)) continue;
    const buttons = Array.from(modes.querySelectorAll('button[data-show]'));
    function show(chosen) {
      for (const button of buttons) {
        const panel = document.getElementById(button.getAttribute('data-show') || '');
        if (panel && demo.contains(panel)) {
          panel.hidden = chosen !== button;
          button.setAttribute('aria-pressed',String(!panel.hidden));
          button.setAttribute('aria-controls',panel.id);
        }
      }
    }
    for (const button of buttons) button.addEventListener('click', () => show(button));
    show(buttons[0]);
    modes.hidden = false;
  }
})();
