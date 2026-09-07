// Derives BreadcrumbList JSON-LD from the same `breadcrumbs` array a page
// already hands to ToolShell for the visible trail.
//
// 82 tool pages rendered the trail but passed no `breadcrumbSchema` to
// Base.astro, so Google saw the crumbs as ordinary links and kept showing the
// raw URL in the SERP instead of the Home › Image › Animated path. Building
// the schema from the crumbs means the two can no longer drift: the pages that
// hand-wrote both had to keep them in sync by eye.
//
// Base.astro appends the trailing slash on each `item`, so plain paths are fine
// here.

export interface Crumb {
  label: string
  href?: string
}

export function toBreadcrumbSchema(crumbs: Crumb[], canonical?: string) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: crumbs.map((crumb, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: crumb.label,
      // The last crumb is the current page and carries no href — fall back to
      // the canonical so the final ListItem still resolves.
      item: crumb.href
        ? `https://maratool.com${crumb.href}`
        : (canonical ?? 'https://maratool.com'),
    })),
  }
}

// Blog posts all sit at the same depth, so their trail is always
// Home › Blog › <headline>. 104 posts shipped with no BreadcrumbList at all,
// which is why this is a helper and not another hand-written literal.
export function blogBreadcrumbSchema(name: string, canonical: string) {
  return toBreadcrumbSchema(
    [
      { label: 'Home', href: '/' },
      { label: 'Blog', href: '/blog' },
      { label: name },
    ],
    canonical,
  )
}
