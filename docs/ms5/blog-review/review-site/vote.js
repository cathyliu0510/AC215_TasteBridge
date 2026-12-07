(() => {
  const demo = document.getElementById('vote-demo');
  if (!demo) return;
  const votes = { a: null, b: null };
  let last = null;
  const buttons = [...demo.querySelectorAll('[data-voter]')];
  const undo = demo.querySelector('#vote-undo');
  const status = demo.querySelector('#vote-status');
  const next = () => !votes.a ? 'a' : !votes.b ? 'b' : null;
  const label = { yes: 'interested', pass: 'not interested', unsure: 'not sure' };
  function render() {
    const turn = next();
    for (const button of buttons) {
      const { voter, vote } = button.dataset;
      const selected = votes[voter] === vote;
      button.setAttribute('aria-pressed', String(selected));
      button.disabled = !selected && voter !== turn;
    }
    undo.disabled = !last;
    const pass = votes.a === 'pass' || votes.b === 'pass';
    const match = votes.a === 'yes' && votes.b === 'yes';
    if (turn === 'a') status.textContent = votes.b
      ? 'Reader A’s vote is cleared. Reader B’s vote is still selected.'
      : 'Reader A’s turn';
    else if (turn === 'b') status.textContent = `Reader A is ${label[votes.a]}. Reader B’s turn.`;
    else if (pass) status.textContent = 'Both readers voted. With a pass, the app shows the next book.';
    else if (match) status.textContent = 'Two yes votes. You can choose this book together.';
    else status.textContent = 'No one passed, but you don’t have two yes votes. The book stays open.';
    demo.dataset.outcome = turn ? 'open' : pass ? 'pass' : match ? 'match' : 'open';
  }
  const focusTurn = () => {
    const target = buttons.find(button => button.dataset.voter === next() && !button.disabled);
    if (target) target.focus();
    else buttons.find(button => button.getAttribute('aria-pressed') === 'true')?.focus();
  };
  for (const button of buttons) button.addEventListener('click', () => {
    const { voter, vote } = button.dataset;
    const before = votes[voter];
    if (before !== vote && voter !== next()) return;
    last = { voter, before };
    votes[voter] = before === vote ? null : vote;
    render();
    if (before === vote && !button.disabled) button.focus();
    else if (next()) focusTurn();
    else undo.focus();
  });
  undo.addEventListener('click', () => {
    if (!last) return;
    votes[last.voter] = last.before;
    last = null;
    render();
    focusTurn();
  });
  const openFromLink = () => { if (location.hash === '#vote-demo') demo.open = true; };
  window.addEventListener('hashchange', openFromLink);
  for (const link of document.querySelectorAll('a[href="#vote-demo"]')) link.addEventListener('click', () => { demo.open = true; });
  openFromLink();
  render();
})();
