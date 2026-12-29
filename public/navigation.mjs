/**
 * Connect the existing ask/player UI to browser history, without storing a
 * wish, text, recording or visitor identity in a history entry.
 */
export function connectBackNavigation({ history, listen, onBack, onForward }) {
  history.replaceState({ ...history.state, allEars: 'ask' }, '');
  listen('popstate', (event) => {
    if (event.state?.allEars === 'player') return onForward();
    return onBack();
  });
  return {
    enteredPlayer() {
      history.pushState({ allEars: 'player' }, '');
    },
    back() {
      if (history.state?.allEars === 'player') return history.back();
      return onBack();
    },
  };
}
