import { useState } from 'react';
import { Toaster } from "sonner";
import { AuthProvider, useAuth } from '@/components/auth/AuthContext';
import { getRecord, isSaved, setRecord } from '@/components/storage/recordStore';
import { createPageUrl } from '@/utils';
import { BrowserRouter as Router, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import Home from './pages/Home';
import LoadHistory from './pages/LoadHistory';
import Review from './pages/Review';

const NOT_OPENED = 'Music Maid could not open what this browser keeps for it, so it did not start. Nothing was cleared, and your sign-in is kept. Please close the browser and open this page again.';

const DOOR = createPageUrl('LoadHistory');
const OFFERED = 'history_door_offered'; // the account's record that it was offered the door, and went on

// A signed-in account that was not offered the door yet is shown it at every address, until it goes on.
function AnimatedRoutes() {
  const { isAuthenticated } = useAuth();
  const [isOffering, setIsOffering] = useState(() => isAuthenticated && !getRecord(OFFERED));
  const asked = useLocation();
  const location = isOffering ? { ...asked, pathname: DOOR } : asked;
  const navigate = useNavigate();

  // A refused save is said by the record store; the user goes on all the same, and is offered the door at the next start.
  const goOn = async () => {
    if (isOffering) await isSaved(setRecord(OFFERED, true));
    setIsOffering(false);
    navigate(createPageUrl('Home'), { replace: isOffering });
  };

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
          <Route path="/Review" element={<Review />} />
          {isAuthenticated && <Route path={DOOR} element={<LoadHistory onGoOn={goOn} />} />}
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
