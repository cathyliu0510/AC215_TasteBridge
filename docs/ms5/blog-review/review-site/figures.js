(() => {
  const captions = {
    bridge: {
      a: 'For the Christie reader, Eco’s novel shares three tags: Mystery, Crime, and Classics.',
      b: 'For the Tolkien reader, the only shared tag is Classics. That might not be enough if what they love is Tolkien’s world.',
      both: 'Eco’s novel shares three tags with the Christie book and one with the Tolkien book.'
    },
    galaxy: {
      a: 'The blue point marks The Tombs of Atuan, the closest book from Reader A’s shelf to this suggestion in the model.',
      b: 'The coral point marks Ship of Magic, the closest book from Reader B’s shelf to this suggestion in the model.',
      pick: 'The Dragonbone Chair came first on this pair’s shortlist. Its gold label shows that rank, not a distance score.'
    }
  };
  for (const figure of document.querySelectorAll('[data-explorer]')) {
    const copy = captions[figure.dataset.explorer];
    const buttons = [...figure.querySelectorAll('[data-view-button]')];
    const readout = figure.querySelector('.explorer-note');
    if (!copy || !readout) continue;
    const show = key => {
      if (!Object.hasOwn(copy, key)) return;
      figure.dataset.view = key;
      for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.viewButton === key));
      if (readout.textContent !== copy[key]) readout.textContent = copy[key];
    };
    for (const button of buttons) button.addEventListener('click', () => show(button.dataset.viewButton));
    show(figure.dataset.view);
  }
})();
