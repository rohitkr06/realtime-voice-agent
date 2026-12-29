import type { Metadata } from 'next';
import { Contact, LegalPage } from '@/features/marketing/LegalPage';
import { APP_NAME } from '@/lib/env';

export const metadata: Metadata = { title: `Privacy — ${APP_NAME}` };

/* Keep this true to the code: update it when the data stored or the providers used change. */
export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy" updated="29 December 2026">
      <h2>What we store</h2>
      <ul>
        <li>Your account: email address and a one-way hash of your password.</li>
        <li>Your agents: prompts, settings, and the documents and web pages you add to them.</li>
        <li>Provider keys you connect, encrypted.</li>
        <li>
          Calls: transcript, summary, timing, cost and, for phone calls, the caller&apos;s number.
          Audio is recorded unless the agent&apos;s owner turns off &ldquo;Record calls&rdquo;.
        </li>
      </ul>

      <h2>Who can see it</h2>
      <p>
        Agents and calls are visible to the account that owns the agent, and to the people who run{' '}
        {APP_NAME} when they need to fix a problem. We don&apos;t sell data or show ads.
      </p>

      <h2>Services that process it</h2>
      <p>
        To run a call, audio and text pass through the providers chosen for that agent. These can
        be:
      </p>
      <ul>
        <li>Call audio: LiveKit, and Twilio for phone calls.</li>
        <li>Speech to text: Deepgram or PyAI.</li>
        <li>Language models: OpenAI, Anthropic, Groq or OpenRouter.</li>
        <li>Voices: Cartesia, ElevenLabs, OpenAI, PyAI, Rumik or Sarvam.</li>
        <li>Web search, if the agent uses it: Tavily or Brave.</li>
        <li>Storage: MongoDB Atlas and our hosting provider.</li>
        <li>Password reset emails: Resend.</li>
      </ul>
      <p>
        An agent&apos;s owner can also connect their own tools and webhooks, which receive details
        from the call. Each service handles data under its own privacy policy.
      </p>

      <h2>If you called an agent</h2>
      <p>
        The business whose number you called decides what its agent asks and what happens with the
        answers. Contact that business first. You can also contact us.
      </p>

      <h2>Keeping and deleting data</h2>
      <p>
        We keep data until you ask us to delete it. To get a copy, correct it, or delete your
        account and calls, contact <Contact />.
      </p>

      <h2>Cookies</h2>
      <p>One cookie keeps you logged in. We don&apos;t use tracking cookies.</p>
    </LegalPage>
  );
}
