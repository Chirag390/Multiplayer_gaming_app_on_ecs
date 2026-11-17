import { Navigate, Outlet, useLocation } from 'react-router';
import { Loading } from '../components/Feedback';
import { useAuth } from './AuthContext';

/** Route guard. Guests are sent to the login screen and returned to where they were going afterwards. */
export function RequireAuth() {
  const { status } = useAuth();
  const location = useLocation();

  if (status === 'loading') return <Loading label="Checking your session" />;
  if (status === 'guest') {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }
  return <Outlet />;
}
