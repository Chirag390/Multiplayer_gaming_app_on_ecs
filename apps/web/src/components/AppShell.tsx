import type { ReactNode } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router';
import { useAuth } from '../auth/AuthContext';
import { config } from '../lib/config';
import { TankBadge, Wordmark } from './Bits';

function navClass({ isActive }: { isActive: boolean }) {
  return `relative px-1 py-2 font-medium transition-colors ${
    isActive ? 'text-ink after:absolute after:inset-x-0 after:-bottom-[13px] after:h-0.5 after:bg-ion' : 'text-mute hover:text-ink'
  }`;
}

/** Top bar and page frame for every screen except the landing page and the arena. */
export function AppShell() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  async function handleLogout() {
    await logout();
    navigate('/');
  }

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-30 border-b border-seam bg-night/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-8 px-4">
          <Wordmark to={user ? '/dashboard' : '/'} className="text-2xl" />
          <nav aria-label="Main" className="hidden items-center gap-6 md:flex">
            {user && (
              <NavLink to="/dashboard" className={navClass}>
                Hangar
              </NavLink>
            )}
            <NavLink to="/practice" className={navClass}>
              Practice
            </NavLink>
            <NavLink to="/leaderboard" className={navClass}>
              Leaderboard
            </NavLink>
            {user && (
              <NavLink to="/matches" className={navClass}>
                Match history
              </NavLink>
            )}
          </nav>
          <div className="ml-auto flex items-center gap-3">
            {user ? (
              <>
                <NavLink
                  to="/profile"
                  className="flex items-center gap-2.5 rounded-sm px-1 py-1 text-mute hover:text-ink"
                  aria-label={`Your profile, ${user.displayName}`}
                >
                  <TankBadge color={user.avatarColor} size={30} />
                  <span className="hidden font-medium text-ink sm:inline">{user.displayName}</span>
                </NavLink>
                <button type="button" className="btn btn-steel hidden min-h-10 px-4 text-base md:inline-flex" onClick={handleLogout}>
                  Log out
                </button>
              </>
            ) : (
              <>
                <NavLink to="/login" className="px-2 py-2 font-medium text-mute hover:text-ink">
                  Log in
                </NavLink>
                <NavLink to="/register" className="btn btn-primary min-h-10 px-5 text-base">
                  Sign up
                </NavLink>
              </>
            )}
          </div>
        </div>
      </header>

      <main className={`mx-auto w-full max-w-6xl flex-1 px-4 pt-8 md:pb-16 ${config.useMockApi ? 'pb-10' : 'pb-28'}`}>
        <Outlet />
      </main>

      {config.useMockApi && <PreviewNotice aboveNav />}
      <MobileNav signedIn={!!user} />
    </div>
  );
}

/** On phones the main places sit under the thumb, like any game app. */
function MobileNav({ signedIn }: { signedIn: boolean }) {
  const tab = ({ isActive }: { isActive: boolean }) =>
    `flex flex-1 flex-col items-center gap-0.5 pt-2 pb-1.5 text-[0.7rem] font-medium ${isActive ? 'text-ion' : 'text-mute'}`;
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-30 border-t border-seam bg-night/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden"
    >
      <div className="flex">
        {signedIn && (
          <NavLink to="/dashboard" className={tab}>
            <Icon d="M3 11l9-7 9 7v9a1 1 0 01-1 1h-5v-6H9v6H4a1 1 0 01-1-1z" />
            Hangar
          </NavLink>
        )}
        <NavLink to="/practice" className={tab}>
          <Icon d="M12 2v4M12 18v4M2 12h4M18 12h4M12 8a4 4 0 100 8 4 4 0 000-8z" />
          Practice
        </NavLink>
        <NavLink to="/leaderboard" className={tab}>
          <Icon d="M8 21V11M16 21V7M12 21V3M4 21h16" />
          Ranks
        </NavLink>
        {signedIn ? (
          <>
            <NavLink to="/matches" className={tab}>
              <Icon d="M12 7v5l3 2M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              History
            </NavLink>
            <NavLink to="/profile" className={tab}>
              <Icon d="M12 12a4 4 0 100-8 4 4 0 000 8zM4 21a8 8 0 0116 0" />
              Profile
            </NavLink>
          </>
        ) : (
          <NavLink to="/login" className={tab}>
            <Icon d="M9 4H5a1 1 0 00-1 1v14a1 1 0 001 1h4M14 17l5-5-5-5M19 12H8" />
            Log in
          </NavLink>
        )}
      </div>
    </nav>
  );
}

function Icon({ d }: { d: string }): ReactNode {
  return (
    <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  );
}

/** Honest label for the offline preview: there is no server, so nothing here leaves this browser. */
export function PreviewNotice({ aboveNav = false }: { aboveNav?: boolean }) {
  return (
    <footer className={`border-t border-seam px-4 py-3 text-center text-sm text-mute ${aboveNav ? 'pb-24 md:pb-3' : ''}`}>
      Offline preview. Accounts and matches are saved in this browser only, and opponents are bots.
    </footer>
  );
}
