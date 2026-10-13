// The two calculator pages: where they live and what the header calls them.
import type { Model } from './keymap';

export const BRAND = 'HP Calculators';

export interface PageInfo {
  model: Model;
  path: string;
  /** Label in the header navigation. */
  nav: string;
}

export const PAGES: PageInfo[] = [
  { model: '12c', path: '/hp12c', nav: '12C Financial' },
  { model: '15c', path: '/hp15c', nav: '15C Scientific' },
];

/**
 * The model a URL path shows; `/` (and anything unknown) is the 12C. The page
 * may be served under a base path (`/hp-calculators/hp15c/`), so only the end
 * of the path is matched.
 */
export function modelForPath(pathname: string): Model {
  const path = pathname.replace(/(\.html|\/index\.html|\/)$/, '');
  return PAGES.find((p) => path.endsWith(p.path))?.model ?? '12c';
}
