import { fieldErrors, loginSchema } from '@neon-arena/shared';
import { useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation } from 'react-router';
import { useAuth } from '../auth/AuthContext';
import { AuthFrame } from '../components/AuthFrame';
import { ErrorNote } from '../components/Feedback';
import { Field } from '../components/Field';
import { ApiError } from '../lib/api';

export default function Login() {
  const { status, login } = useAuth();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? '/dashboard';

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  if (status === 'authed') return <Navigate to={from} replace />;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setFailure(null);
    const parsed = loginSchema.safeParse({ identifier, password });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      await login(parsed.data);
    } catch (cause) {
      setFailure(cause instanceof ApiError ? cause : new ApiError('INTERNAL_ERROR', 'Could not log in. Try again.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthFrame
      title="Log in"
      lead={
        <>
          New here?{' '}
          <Link to="/register" state={location.state} className="link">
            Create an account
          </Link>
        </>
      }
    >

      <form onSubmit={handleSubmit} noValidate className="plate mt-6 space-y-5 p-5 sm:p-7">
        {failure && <ErrorNote error={failure} />}
        <Field
          label="Email or username"
          name="identifier"
          autoComplete="username"
          autoFocus
          value={identifier}
          onChange={(e) => setIdentifier(e.target.value)}
          error={errors.identifier}
        />
        <Field
          label="Password"
          name="password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={errors.password}
        />
        <button type="submit" className="btn btn-primary btn-big w-full" disabled={busy}>
          {busy ? 'Logging in…' : 'Log in'}
        </button>
      </form>
    </AuthFrame>
  );
}
