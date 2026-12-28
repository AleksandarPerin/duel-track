import { useState } from 'react';
import { resendConfirmation } from '../api/emailLinks';
import { emailErrorMessage } from '../api/errorMessages';

export function ResendConfirmation({ email }: { email: string }) {
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState<string | null>(null);

  async function send() {
    setState('sending');
    setError(null);
    try {
      await resendConfirmation(email);
      setState('sent');
    } catch (err) {
      setError(emailErrorMessage(err));
      setState('idle');
    }
  }

  return (
    <>
      <button type="button" onClick={send} disabled={state === 'sending'}>
        {state === 'sending' ? 'Sending…' : 'Send the email again'}
      </button>
      <p role="status">{state === 'sent' && 'Sent. It can take a minute to arrive. Check your spam folder too.'}</p>
      {error && <p role="alert">{error}</p>}
    </>
  );
}
