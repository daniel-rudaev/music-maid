// The worker that reads a picked backup file, so that the page answers meanwhile. It is given { file, together } and hands over
// the plays, so many together, as { plays }, and last the rest as { backup }, null for a file it cannot read. After each group it
// waits until the page asks for more, by a message that says how many. It checks nothing.

const isAsked = () => new Promise((goOn) => { self.onmessage = goOn; });

self.onmessage = async ({ data: { file, together } }) => {
  try {
    const backup = await new Response(file).json();
    const plays = backup?.plays;
    if (Array.isArray(plays)) {
      for (let at = 0; at < plays.length;) {
        self.postMessage({ plays: plays.slice(at, at += together) });
        ({ data: together } = await isAsked());
      }
      backup.plays = [];
    }
    self.postMessage({ backup });
  } catch {
    self.postMessage({ backup: null }); // the error is let go: it holds a piece of the text
  }
};
