import { fieldErrors, registerSchema } from '@neon-arena/shared';
import { useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation } from 'react-router';
import { useAuth } from '../auth/AuthContext';
import { AuthFrame } from '../components/AuthFrame';
import { ErrorNote } from '../components/Feedback';
import { Field } from '../components/Field';
import { ApiError } from '../lib/api';

export default function Register() {
  const { status, register } = useAuth();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? '/dashboard';

  const [form, setForm] = useState({ username: '', email: '', password: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  if (status === 'authed') return <Navigate to={from} replace />;

  function update(field: keyof typeof form, value: string) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setFailure(null);
    const parsed = registerSchema.safeParse(form);
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      await register(parsed.data);
    } catch (cause) {
      const error =
        cause instanceof ApiError ? cause : new ApiError('INTERNAL_ERROR', 'Could not create the account. Try again.');
      // The server can reject a field too (username taken): show that under the field, not only at the top.
      if (error.details.length > 0) {
        setErrors(Object.fromEntries(error.details.map((d) => [d.path, d.message])));
      }
      setFailure(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthFrame
      title="Create your account"
      lead={
        <>
          Already have one?{' '}
          <Link to="/login" state={location.state} className="link">
            Log in
          </Link>
        </>
      }
    >

      <form onSubmit={handleSubmit} noValidate className="plate mt-6 space-y-5 p-5 sm:p-7">
        {failure && <ErrorNote error={failure} />}
        <Field
          label="Username"
          name="username"
          autoComplete="username"
          autoFocus
          value={form.username}
          onChange={(e) => update('username', e.target.value)}
          error={errors.username}
          hint="3 to 20 letters, numbers or underscores. Other players see this."
        />
        <Field
          label="Email"
          name="email"
          type="email"
          autoComplete="email"
          value={form.email}
          onChange={(e) => update('email', e.target.value)}
          error={errors.email}
        />
        <Field
          label="Password"
          name="password"
          type="password"
          autoComplete="new-password"
          value={form.password}
          onChange={(e) => update('password', e.target.value)}
          error={errors.password}
          hint="At least 10 characters."
        />
        <button type="submit" className="btn btn-primary btn-big w-full" disabled={busy}>
          {busy ? 'Creating account…' : 'Create account'}
        </button>
      </form>
    </AuthFrame>
  );
}
