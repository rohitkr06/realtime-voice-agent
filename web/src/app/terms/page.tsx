import type { Metadata } from 'next';
import { Contact, LegalPage } from '@/features/marketing/LegalPage';
import { APP_NAME } from '@/lib/env';

export const metadata: Metadata = { title: `Terms — ${APP_NAME}` };

export default function TermsPage() {
  return (
    <LegalPage title="Terms" updated="29 December 2026">
      <h2>This is a beta</h2>
      <p>
        {APP_NAME} is offered as it is, without a guarantee that it will always be available or
        that agents will always answer correctly. Features and limits can change. Don&apos;t use it
        for emergencies, or where a wrong answer could cause harm.
      </p>

      <h2>Your account</h2>
      <p>
        You must be 18 or older. Keep your password private. You are responsible for what happens
        in your account.
      </p>

      <h2>Your agents and calls</h2>
      <ul>
        <li>You are responsible for what your agents say and do.</li>
        <li>
          Follow the law where you and your callers are, including the rules on recording calls and
          on telling people they are talking to an AI.
        </li>
        <li>Only upload content you have the right to use.</li>
      </ul>

      <h2>Not allowed</h2>
      <ul>
        <li>Fraud, spam, harassment, or pretending to be a real person or organisation.</li>
        <li>Collecting passwords, one-time codes or card numbers.</li>
        <li>Trying to break into, overload or get around the limits of the service.</li>
      </ul>
      <p>We can suspend an account that does any of this.</p>

      <h2>Cost</h2>
      <p>
        The free minutes cost nothing. If you connect your own provider keys, those providers bill
        you directly under their terms.
      </p>

      <h2>Leaving</h2>
      <p>
        You can stop at any time. To delete your account, or to ask about these terms, contact{' '}
        <Contact />.
      </p>
    </LegalPage>
  );
}
