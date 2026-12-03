import { Suspense } from 'react';

import { OfficeView } from '@/components/office-view';

/** The office is the home page (S4); every dashboard feature sits in its bottom bar. */
export default function HomePage() {
  return (
    <Suspense>
      <OfficeView />
    </Suspense>
  );
}
