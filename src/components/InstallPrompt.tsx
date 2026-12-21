import { useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export default function InstallPrompt() {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);
  const [dismissed, setDismissed] = useState(
    () => window.localStorage.getItem('trnspttr-install-dismissed') === '1',
  );
  const standalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as { standalone?: boolean }).standalone === true;
  const isIos = /iphone|ipad|ipod/i.test(window.navigator.userAgent);

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setDeferred(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  if (standalone || dismissed) return null;
  if (!deferred && !isIos) return null;

  function dismiss() {
    window.localStorage.setItem('trnspttr-install-dismissed', '1');
    setDismissed(true);
  }

  async function install() {
    if (!deferred) return;
    await deferred.prompt();
    const choice = await deferred.userChoice;
    if (choice.outcome === 'accepted') setDeferred(null);
    else dismiss();
  }

  return (
    <section className="card" aria-label="Install TRNSPTTR">
      <strong>📲 Put TRNSPTTR on your home screen</strong>
      <p className="muted small" style={{ margin: '6px 0' }}>
        {deferred
          ? 'Install it like an app for quick access trackside — no app store needed.'
          : 'Tap the Share button, then “Add to Home Screen”, to install TRNSPTTR like an app.'}
      </p>
      <div className="row">
        {deferred && (
          <button type="button" className="btn btn-primary btn-small" onClick={() => void install()}>
            Install TRNSPTTR
          </button>
        )}
        <button type="button" className="btn btn-ghost btn-small" onClick={dismiss}>
          Not now
        </button>
      </div>
    </section>
  );
}
