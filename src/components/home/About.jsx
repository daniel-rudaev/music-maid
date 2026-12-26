import { version } from '../../../package.json';

// Everything the sign-in asks the platform for, by the platform's own names, and what the app uses each for.
const ASKED = [
  ['user-library-read', 'See your liked songs: they become the cards.'],
  ['user-library-modify', 'Change your liked songs: to take out a song you remove, and put it back if you ask.'],
  ['playlist-read-private', 'See your playlists, private ones too: to show which of them hold a song.'],
  ['playlist-modify-public playlist-modify-private', 'Change your playlists, public and private: to add a song to one, or take it out.'],
  ['streaming', 'Play music: to play a song on its card, if you have the paid plan.'],
  ['user-modify-playback-state', 'Control what is playing: to start and pause that song.'],
  ['user-read-playback-state', 'See what is playing: not used today.'],
  ['user-read-private', 'See your account and its plan: the player needs it.'],
  ['user-read-email', 'See your email address: the player needs it, and Settings shows it.']
];

// A few words about the app, closed until it is pressed.
export default function About() {
  return (
    <details>
      <summary className="w-fit cursor-pointer font-semibold text-maid-green focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-maid-green">About Music Maid</summary>
      <div className="space-y-4 pt-4">
        <p>Music Maid helps you tidy the songs you liked on Spotify. You make every call: no song leaves unless you remove it on its card.</p>
        <p>A song you remove is held in your playlist “Recently deleted”. While that playlist still holds it, you can put it back from the screen History. Its like date does not come back.</p>
        <p>To connect, Music Maid asks Spotify to let it:</p>
        <ul role="list" className="list-disc space-y-1 pl-6">
          {ASKED.map(([permissions, use]) => <li key={permissions} data-permissions={permissions}>{use}</li>)}
        </ul>
        <p>You approve this at Spotify, on Spotify’s own page. Music Maid never sees your password.</p>
        <p>Your data stays on this phone or computer, kept for each account apart. Apart from what Music Maid asks and changes at Spotify, two things leave it, each only by your own act: a backup file you save, and what you type into the feedback box and send.</p>
        <p className="text-label text-maid-muted">Music Maid v{version}</p>
      </div>
    </details>
  );
}
