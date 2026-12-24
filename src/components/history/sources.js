import { readPlatformExport } from './platformExport';

// The places a listening history can come from, in the order they are shown. The one list the screen draws.
// link: a page of the service itself. steps: how to get the file there.
// reader: how the app reads this source: the picker's name, the kinds of file it offers, and what reads the picked files.
// A source with no reader can't be read yet.

export const SOURCES = [
  {
    title: 'Spotify streaming history',
    files: 'JSON files, or the ZIP they come in',
    link: { href: 'https://www.spotify.com/account/privacy/', text: 'Open your Spotify privacy page' },
    steps: [
      'Find “Download your data” and ask for “Extended streaming history”.',
      'Wait for Spotify to get it ready. It can take up to 30 days.',
      'Keep the ZIP file you get.'
    ],
    reader: { label: 'Choose your Spotify files', accept: '.json,.zip,application/json,application/zip', read: readPlatformExport }
  },
  {
    title: 'Apple Music play history',
    files: 'A CSV file',
    link: { href: 'https://music.apple.com/', text: 'Open Apple Music' }
  },
  {
    title: 'djay library folder',
    files: 'A folder, not a file'
  }
];
