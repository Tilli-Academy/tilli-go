import { useContext, useEffect, useState, type FormEvent } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import api, { API_BASE_URL, getErrorMessage } from '../../services/api';
import { ProjectContext } from '../../App';
import type { AuthResponse } from '../../types';
import { isTokenValid } from './ProtectedRoute';

interface SignInOptions {
  enabled: boolean;
  localEnabled: boolean;
}

const oauthErrors: Record<string, string> = {
  oauth_failed: 'Microsoft sign-in failed. Please try again.',
  no_account: 'Microsoft did not return an account. Please try again.',
  no_email: 'Microsoft did not return an email address for your account.',
  access_denied: 'Microsoft sign-in was canceled or access was denied.',
  wrong_tenant: 'Sign in with your organization’s Microsoft account.',
};

const fieldClass = 'w-full min-h-[44px] rounded-md border border-border-strong px-3 py-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary';

export default function Login() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { refreshProjects } = useContext(ProjectContext);
  const [options, setOptions] = useState<SignInOptions>();
  const [optionsFailed, setOptionsFailed] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const signedIn = isTokenValid(localStorage.getItem('token'));
  const oauthError = params.get('error');
  const message = error ?? (oauthError ? oauthErrors[oauthError] ?? oauthErrors.oauth_failed : null);

  useEffect(() => {
    if (signedIn) return;
    const controller = new AbortController();
    api.get<SignInOptions>('/auth/microsoft/status', { signal: controller.signal })
      .then(({ data }) => setOptions(data))
      .catch(() => { if (!controller.signal.aborted) setOptionsFailed(true); });
    return () => controller.abort();
  }, [signedIn]);

  if (signedIn) return <Navigate to="/change-requests" replace />;

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const { data } = await api.post<AuthResponse>('/auth/login', { email, password });
      localStorage.setItem('token', data.token);
      localStorage.setItem('user', JSON.stringify(data.user));
      await refreshProjects();
      navigate('/change-requests', { replace: true });
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-surface-alt px-4 py-10">
      <section aria-labelledby="login-heading" className="w-full max-w-sm rounded-card border border-border bg-surface p-7 shadow-card sm:p-8">
        <img src={`${process.env.PUBLIC_URL}/greenlight-icon-180.png`} alt="" width={40} height={40} className="mb-5" />
        <h1 id="login-heading" className="text-2xl font-bold text-text-primary">Greenlight</h1>
        <p className="mb-6 mt-1 text-sm text-text-secondary">Sign in to manage changes and cutovers.</p>

        {message && <p role="alert" className="mb-4 rounded-md bg-destructive-light p-3 text-sm text-destructive">{message}</p>}
        {optionsFailed && <p role="alert" className="text-sm text-destructive">Couldn’t load sign-in options. Refresh the page to try again.</p>}
        {!options && !optionsFailed && <p role="status" className="text-sm text-text-secondary">Loading sign-in options…</p>}
        {options && !options.enabled && !options.localEnabled && (
          <p role="status" className="text-sm text-text-secondary">Sign-in is unavailable. Contact your Greenlight administrator.</p>
        )}

        {options?.enabled && (
          <a href={`${API_BASE_URL}/api/auth/microsoft`} className="flex min-h-[44px] items-center justify-center gap-3 rounded-md border border-border-strong px-3 py-2 text-sm font-medium text-text-primary hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-primary">
            <span aria-hidden="true" className="grid grid-cols-2 gap-px">
              <span className="h-2 w-2 bg-[#f25022]" />
              <span className="h-2 w-2 bg-[#7fba00]" />
              <span className="h-2 w-2 bg-[#00a4ef]" />
              <span className="h-2 w-2 bg-[#ffb900]" />
            </span>
            Sign in with Microsoft
          </a>
        )}

        {options?.localEnabled && (
          <form onSubmit={signIn} className={`space-y-4 ${options.enabled ? 'mt-6 border-t border-border pt-5' : ''}`}>
            <div>
              <label htmlFor="login-email" className="mb-1 block text-sm font-medium text-text-primary">Email</label>
              <input id="login-email" type="email" autoComplete="username" required value={email} onChange={(event) => setEmail(event.target.value)} className={fieldClass} />
            </div>
            <div>
              <label htmlFor="login-password" className="mb-1 block text-sm font-medium text-text-primary">Password</label>
              <input id="login-password" type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} className={fieldClass} />
            </div>
            <button type="submit" disabled={loading} className="min-h-[44px] w-full rounded-md bg-primary px-3 py-2 text-sm font-medium text-white hover:bg-primary-hover focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50">
              {loading ? 'Signing in…' : 'Sign in'}
            </button>
          </form>
        )}
      </section>
    </main>
  );
}
