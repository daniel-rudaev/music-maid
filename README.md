# Music Maid

Music Maid is a Spotify-only app that keeps a music collection tidy: one Home starts a playlist or collection tidy-up, a swipeable card is the main way (keep, sweep, or set aside), and optional contextual Rules save repeated work. Removal reach stays narrow to one playlist unless the user asks for the full collection cascade.

## Application

React 18 + Vite, Tailwind CSS + shadcn/ui components, Spotify Web API + Web Playback SDK. All data stays in the browser, the records in its own database (IndexedDB) and the sign-in in its `localStorage`: no server and no analytics; text typed into the feedback box is sent out only when the user sends it.

```bash
npm install
npm run dev       # local dev server
npm run build     # production build
npm run preview   # preview a production build locally
```

A Spotify app (with a matching redirect URI) is required in the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard) to authenticate.
