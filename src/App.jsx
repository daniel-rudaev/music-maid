import { useEffect } from 'react';
import { Toaster } from "sonner";
import { AuthProvider, useAuth } from '@/components/auth/AuthContext';
import { createPageUrl } from '@/utils';
import { BrowserRouter as Router, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import Cards from './pages/Cards';
import Home from './pages/Home';
import LoadHistory from './pages/LoadHistory';
import Review from './pages/Review';

const NOT_OPENED = 'Music Maid could not open what this browser keeps for it, so it did not start. Nothing was cleared, and your sign-in is kept. Please close the browser and open this page again.';

const CARDS = createPageUrl('TidyUp');
const DOOR = createPageUrl('LoadHistory');

// Signed out, every address shows Home.
function AnimatedRoutes() {
  const { isAuthenticated } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  return (
    <AnimatePresence mode="wait">
      <motion.div
        key={location.pathname}
        initial={{ opacity: 0, x: 20 }}
        animate={{ opacity: 1, x: 0 }}
        exit={{ opacity: 0, x: -20 }}
        transition={{ duration: 0.2 }}
        className="h-full"
      >
        <Routes location={location}>
          <Route path="/" element={<Home />} />
          {isAuthenticated && <Route path={CARDS} element={<Cards />} />}
          {isAuthenticated && <Route path="/Review" element={<Review />} />}
          {isAuthenticated && <Route path={DOOR} element={<LoadHistory onGoOn={() => navigate(createPageUrl('Home'))} />} />}
          <Route path="*" element={<Home />} />
        </Routes>
      </motion.div>
    </AnimatePresence>
  );
}

// Renders nothing until identity is known and legacy migration has run — no
// account-scoped consumer mounts before then. Keyed by account id so the
// whole tree remounts on an identity change (sign-in, sign-out, A→B switch).
function AppShell() {
  const { user, ready, noRecords } = useAuth();

  // The dark look of the cards, of the screen History and of Settings, set once, whichever opens first. Home and Load history draw their own colors.
  useEffect(() => {
    const storedTheme = localStorage.getItem('app_theme') || 'dark';
    document.documentElement.classList.toggle('dark', storedTheme === 'dark');
  }, []);

  if (noRecords) return <p role="alert" className="min-h-screen bg-black p-6 text-center text-sm text-white">{NOT_OPENED}</p>;
  if (!ready) return null;

  return (
    <Router basename="/music-maid">
      <AnimatedRoutes key={user?.id ?? 'anon'} />
    </Router>
  );
}

function App() {
  return (
    <AuthProvider>
      <AppShell />
      {/* On a phone the notices start where neither page's header has a control, and above the song card. In rem, so the place grows with the text. */}
      <Toaster position="top-center" richColors mobileOffset={{ top: '10rem' }} />
    </AuthProvider>
  );
}

export default App;
