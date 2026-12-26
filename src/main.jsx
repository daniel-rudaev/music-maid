import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

// The unknown-address page (public/404.html) sends the browser here with the address of a screen packed behind "?/".
// This puts that address back before the router reads it. An address outside the app is left packed, and Home shows.
const packed = window.location.search.match(/^\?\/([^&]*)&?(.*)$/);
if (packed) {
  const base = import.meta.env.BASE_URL;
  const [path, query] = packed.slice(1).map((part) => part.replaceAll('~and~', '&'));
  const address = new URL(base + path + (query && `?${query}`) + window.location.hash, window.location.origin);
  if (address.pathname.startsWith(base) && !address.pathname.startsWith(`${base}/`)) {
    try {
      window.history.replaceState(null, '', address);
    } catch {
      // The browser refused to change the address: the app starts all the same, on Home.
    }
  }
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <App />
);
