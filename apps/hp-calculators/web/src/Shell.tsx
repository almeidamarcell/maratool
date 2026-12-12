import type { ReactNode } from 'react';
import type { Model } from './keymap';

// On maratool the calculator page is framed inside the site's own tool page,
// which already carries the header, navigation between the two models and
// the footer, so the shell adds nothing around the calculator.
export function Shell({ children }: { model: Model; children: ReactNode }) {
  return <>{children}</>;
}
