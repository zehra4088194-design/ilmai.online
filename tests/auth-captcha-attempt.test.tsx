import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
const mocks = vi.hoisted(() => ({
  values: [] as unknown[], setters: [] as ReturnType<typeof vi.fn>[], cursor: 0,
  login: vi.fn(), signup: vi.fn(), google: vi.fn(), replace: vi.fn(), refresh: vi.fn(), assign: vi.fn(),
}));
vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return { ...actual,
    useState: (initial: unknown) => {
      const i = mocks.cursor++;
      return [i < mocks.values.length ? mocks.values[i] : initial, mocks.setters[i] ??= vi.fn()];
    },
    useRef: (initial: unknown) => ({ current: initial }),
  };
});
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: mocks.replace, refresh: mocks.refresh }),
  useSearchParams: () => new URLSearchParams('next=%2Fsettings'),
}));
vi.mock('next/link', () => ({ default: 'a' }));
vi.mock('framer-motion', () => ({ motion: { div: 'div' }, useReducedMotion: () => true }));
vi.mock('@/components/ui/Logo', () => ({ Logo: () => null }));
vi.mock('@/components/SignupConfirmation', () => ({ SignupConfirmation: () => null }));
vi.mock('@/components/TurnstileCaptcha', () => ({ TurnstileCaptcha: () => null, isTurnstileEnabled: true }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ auth: { signInWithPassword: mocks.login, signUp: mocks.signup, signInWithOAuth: mocks.google } }) }));
import { AuthForm } from '../src/components/AuthForm';
import { finishCaptchaAttempt } from '../src/lib/captcha-attempt';

type Node = ReactElement<{ children?: unknown; onSubmit?: (event: { preventDefault(): void }) => Promise<void>; onClick?: () => Promise<void> }>;
function find(node: unknown, predicate: (e: Node) => boolean): Node | undefined {
  if (Array.isArray(node)) {
    for (const child of node) { const match = find(child, predicate); if (match) return match; }
  } else if (node && typeof node === 'object' && 'props' in node) {
    const e = node as Node;
    if (predicate(e)) return e;
    return find(e.props.children, predicate);
  }
  return undefined;
}
const form = (mode: 'login'|'signup' = 'login') => AuthForm({ mode });
const submit = async (node: unknown) => find(node, e => e.type === 'form')!.props.onSubmit!({ preventDefault() {} });
const google = async (node: unknown) => find(node, e => e.type === 'button' && !!e.props.onClick)!.props.onClick!();
const cleared = () => expect(mocks.setters[6]).toHaveBeenCalledWith('');
const noReset = () => expect(mocks.setters[7]).not.toHaveBeenCalled();
beforeEach(() => {
  vi.resetAllMocks();
  mocks.values = ['test@example.test','valid-password','Test User',null,null,null,'one-token',0];
  mocks.setters = [];
  mocks.cursor = 0;
  mocks.login.mockResolvedValue({ error: null });
  mocks.signup.mockResolvedValue({ data: { session: null }, error: null });
  mocks.google.mockResolvedValue({ data: { url: 'https://provider.example.test/oauth' }, error: null });
  vi.stubGlobal('location', { origin: 'https://ilmai.online' });
  vi.stubGlobal('window', { location: { assign: mocks.assign } });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"ok":true}', { status: 200 })));
});
afterEach(() => vi.unstubAllGlobals());

describe('single-use Turnstile auth attempts', () => {
  it('successful password login sends one token, navigates, and never resets the widget', async () => {
    const node = form();
    await submit(node); await submit(node);
    expect(mocks.login).toHaveBeenCalledOnce();
    expect(mocks.login).toHaveBeenCalledWith({ email: 'test@example.test',password:'valid-password',options:{captchaToken:'one-token'} });
    expect(fetch).not.toHaveBeenCalled();
    expect(mocks.replace).toHaveBeenCalledWith('/settings'); cleared(); noReset();
  });
  it('successful signup hands off to email confirmation without another challenge', async () => {
    await submit(form('signup'));
    expect(mocks.signup).toHaveBeenCalledOnce();
    expect(mocks.signup.mock.calls[0][0].options.captchaToken).toBe('one-token');
    expect(mocks.setters[5]).toHaveBeenCalledWith('test@example.test');
    expect(fetch).not.toHaveBeenCalled(); cleared(); noReset();
  });
  it('local invalid signup keeps its unused token and makes no request', async () => {
    mocks.values[2] = '';
    await submit(form('signup'));
    expect(mocks.signup).not.toHaveBeenCalled();
    expect(mocks.setters[6]).not.toHaveBeenCalled(); noReset();
  });
  it('local invalid email keeps unused token', async () => {
    mocks.values[0] = 'invalid';
    await submit(form());
    expect(mocks.login).not.toHaveBeenCalled();
    expect(mocks.setters[6]).not.toHaveBeenCalled(); noReset();
  });
  it('failed actual auth clears the spent token and requests one fresh challenge', async () => {
    mocks.login.mockResolvedValue({ error: new Error('Incorrect credentials') });
    await submit(form());
    expect(mocks.login).toHaveBeenCalledOnce(); cleared();
    expect(mocks.setters[7]).toHaveBeenCalledOnce();
    expect(mocks.replace).not.toHaveBeenCalled();
  });
  it('missing token never invokes auth', async () => {
    mocks.values[6] = '';
    await submit(form());
    expect(mocks.login).not.toHaveBeenCalled(); noReset();
  });
  it('Google does one app Siteverify and no second captcha before OAuth redirect', async () => {
    const node = form();
    await google(node); await google(node);
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledWith('/api/auth/turnstile/verify', expect.objectContaining({body:JSON.stringify({token:'one-token',action:'login'})}));
    expect(mocks.google).toHaveBeenCalledOnce();
    expect(mocks.google.mock.calls[0][0].options).not.toHaveProperty('captchaToken');
    expect(mocks.assign).toHaveBeenCalledOnce(); cleared(); noReset();
  });
  it('Google failed Siteverify blocks OAuth and requires one fresh challenge', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response('{"error":"rejected"}',{status:403}));
    await google(form());
    expect(fetch).toHaveBeenCalledOnce();
    expect(mocks.google).not.toHaveBeenCalled(); cleared();
    expect(mocks.setters[7]).toHaveBeenCalledOnce();
  });
  it.each([[false,false,0,0],[false,true,0,0],[true,true,1,0],[true,false,1,1]])(
    'shared completion handler sent=%s success=%s', (sent,succeeded,clears,resets) => {
      const clear=vi.fn(), reset=vi.fn();
      finishCaptchaAttempt({sent:sent as boolean,succeeded:succeeded as boolean,clear,reset});
      expect(clear).toHaveBeenCalledTimes(clears as number);
      expect(reset).toHaveBeenCalledTimes(resets as number);
    }
  );
});
