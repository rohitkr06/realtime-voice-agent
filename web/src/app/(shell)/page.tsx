import { Suspense } from 'react';
import { VoiceExperience } from '@/features/voice/components/VoiceExperience';

export default function Home() {
  return (
    <Suspense fallback={null}>
      <VoiceExperience />
    </Suspense>
  );
}
