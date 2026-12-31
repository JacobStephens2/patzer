import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { humanizeError } from '../lib/errors';

export default function InviteRequestForm() {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const fields = new FormData(e.currentTarget);
    setBusy(true);
    setError('');
    try {
      await api.post('/api/auth/invite-request', {
        name: fields.get('name'),
        email: fields.get('email'),
        message: fields.get('message'),
        website: fields.get('website'),
      });
      setSent(true);
    } catch (err) {
      setError(humanizeError(err, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <p role="status" className="text-sm">{sent && t('inviteRequest.sent')}</p>
      {!sent && (
        <form onSubmit={submit} aria-label={t('inviteRequest.title')} className="space-y-3">
          <div>
            <label htmlFor="invite-request-name" className="label mb-1 block">{t('inviteRequest.name')}</label>
            <input id="invite-request-name" name="name" className="input" autoComplete="name" maxLength={100} required autoFocus />
          </div>
          <div>
            <label htmlFor="invite-request-email" className="label mb-1 block">{t('common.email')}</label>
            <input id="invite-request-email" name="email" className="input" type="email" autoComplete="email" dir="ltr" maxLength={200} required />
          </div>
          <div>
            <label htmlFor="invite-request-message" className="label mb-1 block">
              {t('inviteRequest.message')} {t('common.optional')}
            </label>
            <textarea id="invite-request-message" name="message" className="input" rows={3} maxLength={500} />
          </div>
          <div hidden>
            <input type="text" name="website" autoComplete="off" tabIndex={-1} />
          </div>
          {error && <div role="alert" className="rounded-lg border border-bad/30 bg-bad/10 px-3 py-2 text-sm text-bad">{error}</div>}
          <button type="submit" disabled={busy} className="btn-primary w-full">
            {busy ? t('auth.sending') : t('inviteRequest.send')}
          </button>
        </form>
      )}
    </>
  );
}
