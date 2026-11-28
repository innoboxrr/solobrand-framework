/**
 * The account screens. Each one is a self-contained page for a react-router
 * route; they talk to the server only through `useAuth()`.
 *
 * Never reveal whether an e-mail exists: register, forgot-password and the
 * verification resend always end on the same client-side text, whatever the
 * server answers about the address (2xx, 404 or 409 alike). Only input
 * problems, throttling and transport errors are shown as errors.
 */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { isApiError } from '../api/client.js';
import { useT } from '../i18n/index.js';
import { intendedPath } from '../routing/index.js';
import { useAuth } from './AuthProvider.js';
import { describeFailure, isEmailLike, useSubmit, type FieldErrors } from './forms.js';
import { Alert, Button, Card, Field, Input, type InputProps } from '../kit/index.js';

export interface AuthPaths {
  readonly login?: string;
  readonly register?: string;
  readonly forgotPassword?: string;
  readonly verifyEmail?: string;
}

const PATHS: Required<AuthPaths> = { login: '/login', register: '/register', forgotPassword: '/forgot-password', verifyEmail: '/verify-email' };
const paths = (p?: AuthPaths): Required<AuthPaths> => ({ ...PATHS, ...p });

/** An error from the server that says something about the address, not the input: treated as success. */
const isAboutTheAccount = (e: unknown): boolean => isApiError(e) && (e.code === 'not_found' || e.code === 'conflict');

/** A kit Field + Input pair: label, error (aria-invalid + described-by) and the control. */
function TextField({ label, error, ...rest }: InputProps & { readonly label: ReactNode; readonly error?: string | undefined }): JSX.Element {
  return (
    <Field label={label} error={error}>
      <Input {...rest} />
    </Field>
  );
}

// ── Login ──────────────────────────────────────────────────────────────

export interface LoginPageProps {
  /** Where to go after signing in when the user did not come from a protected page (default `/`). */
  readonly redirectTo?: string;
  readonly paths?: AuthPaths;
}

export function LoginPage({ redirectTo = '/', paths: p }: LoginPageProps): JSX.Element {
  const t = useT();
  const auth = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const { busy, run } = useSubmit();
  const links = paths(p);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fields, setFields] = useState<FieldErrors>({});
  const [form, setForm] = useState<string | null>(null);

  const submit = (e: FormEvent): void => {
    e.preventDefault();
    const local: Record<string, string> = {};
    if (!isEmailLike(email)) local.email = t(email.trim() === '' ? 'validation.required' : 'validation.email');
    if (password === '') local.password = t('validation.required');
    setFields(local);
    setForm(null);
    if (Object.keys(local).length > 0) return;
    void run(async () => {
      try {
        await auth.login(email.trim(), password);
        navigate(intendedPath(location) ?? redirectTo, { replace: true });
      } catch (err) {
        const f = describeFailure(err, t, ['email', 'password']);
        setFields(f.fields);
        setForm(f.form);
        setPassword('');
      }
    });
  };

  return (
    <Card title={t('auth.login.title')}>
      <form onSubmit={submit} noValidate aria-busy={busy || undefined}>
        {form && <Alert tone="danger">{form}</Alert>}
        <TextField label={t('auth.email')} name="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} error={fields.email} required />
        <TextField label={t('auth.password')} name="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} error={fields.password} required />
        <Button type="submit" loading={busy}>
          {busy ? t('auth.login.submitting') : t('auth.login.submit')}
        </Button>
      </form>
      <p>
        <Link to={links.forgotPassword}>{t('auth.login.forgot')}</Link>
      </p>
      <p>
        <Link to={links.register}>{t('auth.login.no_account')}</Link>
      </p>
    </Card>
  );
}

// ── Register ───────────────────────────────────────────────────────────

export interface RegisterPageProps {
  readonly paths?: AuthPaths;
  /** Ask for a name (default true; it is optional either way). */
  readonly withName?: boolean;
}

export function RegisterPage({ paths: p, withName = true }: RegisterPageProps): JSX.Element {
  const t = useT();
  const auth = useAuth();
  const { busy, run } = useSubmit();
  const links = paths(p);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [fields, setFields] = useState<FieldErrors>({});
  const [form, setForm] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const submit = (e: FormEvent): void => {
    e.preventDefault();
    const local: Record<string, string> = {};
    if (!isEmailLike(email)) local.email = t(email.trim() === '' ? 'validation.required' : 'validation.email');
    if (password === '') local.password = t('validation.required');
    else if (password !== confirmation) local.password_confirmation = t('validation.confirmed');
    setFields(local);
    setForm(null);
    if (Object.keys(local).length > 0) return;
    void run(async () => {
      try {
        const input: { email: string; password: string; name?: string } = { email: email.trim(), password };
        if (withName && name.trim() !== '') input.name = name.trim();
        await auth.register(input);
        setDone(true);
      } catch (err) {
        if (isAboutTheAccount(err)) setDone(true);
        else {
          const f = describeFailure(err, t, ['name', 'email', 'password', 'password_confirmation']);
          setFields(f.fields);
          setForm(f.form);
        }
      } finally {
        setPassword('');
        setConfirmation('');
      }
    });
  };

  if (done) {
    return (
      <Card title={t('auth.register.title')}>
        <Alert tone="success">{t('auth.register.check_email')}</Alert>
        <p>
          <Link to={links.login}>{t('auth.to_login')}</Link>
        </p>
      </Card>
    );
  }

  return (
    <Card title={t('auth.register.title')}>
      <form onSubmit={submit} noValidate aria-busy={busy || undefined}>
        {form && <Alert tone="danger">{form}</Alert>}
        {withName && <TextField label={t('auth.name')} name="name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} error={fields.name} />}
        <TextField label={t('auth.email')} name="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} error={fields.email} required />
        <TextField label={t('auth.password')} name="password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} error={fields.password} required />
        <TextField
          label={t('auth.password_confirmation')}
          name="password_confirmation"
          type="password"
          autoComplete="new-password"
          value={confirmation}
          onChange={(e) => setConfirmation(e.target.value)}
          error={fields.password_confirmation}
          required
        />
        <Button type="submit" loading={busy}>
          {busy ? t('auth.register.submitting') : t('auth.register.submit')}
        </Button>
      </form>
      <p>
        <Link to={links.login}>{t('auth.register.have_account')}</Link>
      </p>
    </Card>
  );
}

// ── Forgot password ────────────────────────────────────────────────────

export function ForgotPasswordPage({ paths: p }: { readonly paths?: AuthPaths }): JSX.Element {
  const t = useT();
  const auth = useAuth();
  const { busy, run } = useSubmit();
  const links = paths(p);
  const [email, setEmail] = useState('');
  const [fields, setFields] = useState<FieldErrors>({});
  const [form, setForm] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  const submit = (e: FormEvent): void => {
    e.preventDefault();
    if (!isEmailLike(email)) {
      setFields({ email: t(email.trim() === '' ? 'validation.required' : 'validation.email') });
      return;
    }
    setFields({});
    setForm(null);
    void run(async () => {
      try {
        await auth.requestPasswordReset(email.trim());
        setSent(true);
      } catch (err) {
        if (isAboutTheAccount(err)) setSent(true);
        else {
          const f = describeFailure(err, t, ['email']);
          setFields(f.fields);
          setForm(f.form);
        }
      }
    });
  };

  return (
    <Card title={t('auth.forgot.title')}>
      {sent ? (
        <Alert tone="success">{t('auth.forgot.sent')}</Alert>
      ) : (
        <form onSubmit={submit} noValidate aria-busy={busy || undefined}>
          <p>{t('auth.forgot.intro')}</p>
          {form && <Alert tone="danger">{form}</Alert>}
          <TextField label={t('auth.email')} name="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} error={fields.email} required />
          <Button type="submit" loading={busy}>
            {busy ? t('auth.forgot.submitting') : t('auth.forgot.submit')}
          </Button>
        </form>
      )}
      <p>
        <Link to={links.login}>{t('auth.forgot.back')}</Link>
      </p>
    </Card>
  );
}

// ── Reset password ─────────────────────────────────────────────────────

/** Reads `?token=` once, then takes it out of the address bar and history. */
function useTokenFromUrl(): string {
  const [params, setParams] = useSearchParams();
  const [token] = useState(() => params.get('token') ?? '');
  useEffect(() => {
    if (params.has('token')) {
      const next = new URLSearchParams(params);
      next.delete('token');
      setParams(next, { replace: true });
    }
  }, []);
  return token;
}

export function ResetPasswordPage({ paths: p }: { readonly paths?: AuthPaths }): JSX.Element {
  const t = useT();
  const auth = useAuth();
  const { busy, run } = useSubmit();
  const links = paths(p);
  const token = useTokenFromUrl();
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [fields, setFields] = useState<FieldErrors>({});
  const [form, setForm] = useState<string | null>(null);
  const [state, setState] = useState<'form' | 'done' | 'invalid'>(token === '' ? 'invalid' : 'form');

  const submit = (e: FormEvent): void => {
    e.preventDefault();
    const local: Record<string, string> = {};
    if (password === '') local.password = t('validation.required');
    else if (password !== confirmation) local.password_confirmation = t('validation.confirmed');
    setFields(local);
    setForm(null);
    if (Object.keys(local).length > 0) return;
    void run(async () => {
      try {
        await auth.resetPassword(token, password);
        setState('done');
      } catch (err) {
        if (isApiError(err) && err.errors?.token) setState('invalid');
        else {
          const f = describeFailure(err, t, ['password', 'password_confirmation']);
          setFields(f.fields);
          setForm(f.form);
        }
      } finally {
        setPassword('');
        setConfirmation('');
      }
    });
  };

  if (state !== 'form') {
    return (
      <Card title={t('auth.reset.title')}>
        {state === 'done' ? <Alert tone="success">{t('auth.reset.ok')}</Alert> : <Alert tone="danger">{t('auth.reset.missing_token')}</Alert>}
        <p>{state === 'done' ? <Link to={links.login}>{t('auth.to_login')}</Link> : <Link to={links.forgotPassword}>{t('auth.reset.request_new')}</Link>}</p>
      </Card>
    );
  }

  return (
    <Card title={t('auth.reset.title')}>
      <form onSubmit={submit} noValidate aria-busy={busy || undefined}>
        {form && <Alert tone="danger">{form}</Alert>}
        <TextField label={t('auth.password')} name="password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} error={fields.password} required />
        <TextField
          label={t('auth.password_confirmation')}
          name="password_confirmation"
          type="password"
          autoComplete="new-password"
          value={confirmation}
          onChange={(e) => setConfirmation(e.target.value)}
          error={fields.password_confirmation}
          required
        />
        <Button type="submit" loading={busy}>
          {busy ? t('auth.reset.submitting') : t('auth.reset.submit')}
        </Button>
      </form>
    </Card>
  );
}

// ── Verify e-mail ──────────────────────────────────────────────────────

export interface VerifyEmailPageProps {
  readonly paths?: AuthPaths;
  /** Where "Continue" goes after verifying (default `/`). */
  readonly redirectTo?: string;
}

export function VerifyEmailPage({ paths: p, redirectTo = '/' }: VerifyEmailPageProps): JSX.Element {
  const t = useT();
  const auth = useAuth();
  const links = paths(p);
  const token = useTokenFromUrl();
  const { busy, run } = useSubmit();
  const [state, setState] = useState<'verifying' | 'ok' | 'invalid' | 'pending'>(token === '' ? 'pending' : 'verifying');
  const [notice, setNotice] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const started = useRef(false);
  const { verifyEmail } = auth;

  useEffect(() => {
    // One POST per token, even under StrictMode's double effects: tokens are single-use.
    if (token === '' || started.current) return;
    started.current = true;
    verifyEmail(token).then(
      () => setState('ok'),
      () => setState('invalid'),
    );
  }, [token, verifyEmail]);

  const resend = (): void => {
    setNotice(null);
    void run(async () => {
      try {
        await auth.resendVerification();
        setNotice({ tone: 'success', text: t('auth.verify.sent') });
      } catch (err) {
        if (isAboutTheAccount(err)) setNotice({ tone: 'success', text: t('auth.verify.sent') });
        else setNotice({ tone: 'danger', text: describeFailure(err, t, []).form ?? t('errors.internal') });
      }
    });
  };

  const signedIn = auth.user !== null;
  const verified = auth.user?.email_verified_at != null;

  return (
    <Card title={t('auth.verify.title')}>
      {state === 'verifying' && <Alert tone="info">{t('auth.verify.verifying')}</Alert>}
      {state === 'ok' && <Alert tone="success">{t('auth.verify.ok')}</Alert>}
      {state === 'invalid' && <Alert tone="danger">{t('auth.verify.invalid')}</Alert>}
      {state === 'pending' && !verified && <Alert tone="info">{t('auth.verify.pending')}</Alert>}
      {state === 'pending' && verified && <Alert tone="success">{t('auth.verify.ok')}</Alert>}
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
      {(state === 'ok' || verified) && (
        <p>
          <Link to={signedIn ? redirectTo : links.login}>{signedIn ? t('auth.verify.continue') : t('auth.to_login')}</Link>
        </p>
      )}
      {(state === 'invalid' || state === 'pending') && !verified && (
        <p>
          {signedIn ? (
            <Button onClick={resend} loading={busy}>
              {busy ? t('auth.verify.resending') : t('auth.verify.resend')}
            </Button>
          ) : (
            <Link to={links.login}>{t('auth.to_login')}</Link>
          )}
        </p>
      )}
    </Card>
  );
}
