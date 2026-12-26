import { useAuth } from '@/components/auth/AuthContext';

// The way into the platform's sign-in. onPress: told of the press, before the page is left.
export default function SpotifyAuth({ onPress }) {
  const { login } = useAuth();

  return (
    <button type="button" onClick={() => { onPress(); login(); }}
      className="w-full rounded-xl bg-maid-green px-5 py-3 font-semibold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-maid-green">
      Connect to Spotify
    </button>
  );
}
