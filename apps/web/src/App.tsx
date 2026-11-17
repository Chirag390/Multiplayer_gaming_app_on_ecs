import { lazy, Suspense, type ReactNode } from 'react';
import { Route, Routes } from 'react-router';
import { RequireAuth } from './auth/RequireAuth';
import { AppShell } from './components/AppShell';
import { Loading } from './components/Feedback';
import CreateRoom from './pages/CreateRoom';
import Dashboard from './pages/Dashboard';
import JoinRoom from './pages/JoinRoom';
import Landing from './pages/Landing';
import Leaderboard from './pages/Leaderboard';
import Lobby from './pages/Lobby';
import Login from './pages/Login';
import MatchDetailPage from './pages/MatchDetailPage';
import Matches from './pages/Matches';
import NotFound from './pages/NotFound';
import PlayerProfile from './pages/PlayerProfile';
import Practice from './pages/Practice';
import Profile from './pages/Profile';
import Register from './pages/Register';

// The play screens pull in Phaser, by far the largest dependency. Loading them on demand
// keeps it out of the bundle that every visitor downloads for the landing page.
const Arena = lazy(() => import('./pages/Arena'));
const PracticePlay = lazy(() => import('./pages/PracticePlay'));

function FullScreen({ children }: { children: ReactNode }) {
  return (
    <Suspense
      fallback={
        <div className="grid min-h-dvh place-items-center">
          <Loading label="Rolling out the tanks" />
        </div>
      }
    >
      {children}
    </Suspense>
  );
}

export default function App() {
  return (
    <Routes>
      <Route index element={<Landing />} />

      <Route element={<AppShell />}>
        <Route path="login" element={<Login />} />
        <Route path="register" element={<Register />} />
        <Route path="leaderboard" element={<Leaderboard />} />
        <Route path="players/:id" element={<PlayerProfile />} />
        <Route path="practice" element={<Practice />} />

        <Route element={<RequireAuth />}>
          <Route path="dashboard" element={<Dashboard />} />
          <Route path="rooms/new" element={<CreateRoom />} />
          <Route path="rooms/join" element={<JoinRoom />} />
          <Route path="rooms/:code" element={<Lobby />} />
          <Route path="matches" element={<Matches />} />
          <Route path="matches/:id" element={<MatchDetailPage />} />
          <Route path="profile" element={<Profile />} />
        </Route>

        <Route path="*" element={<NotFound />} />
      </Route>

      {/* Full screen, no navigation bar: the arena gets the whole display. */}
      <Route
        path="practice/play"
        element={
          <FullScreen>
            <PracticePlay />
          </FullScreen>
        }
      />
      <Route element={<RequireAuth />}>
        <Route
          path="rooms/:code/play"
          element={
            <FullScreen>
              <Arena />
            </FullScreen>
          }
        />
      </Route>
    </Routes>
  );
}
