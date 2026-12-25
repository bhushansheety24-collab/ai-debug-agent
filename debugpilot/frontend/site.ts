import type { HtmlTagDescriptor, Plugin } from 'vite'

const DESCRIPTION =
  'DebugPilot finds the cause of an error, writes a fix and tests it. Nothing reaches GitHub until you approve it.'
const TITLE = 'DebugPilot: paste the error, approve the fix'

/**
 * What search engines and link previews read. `address` is where the page is served,
 * such as https://debug.example.com. Without it, everything that needs a full address
 * is left out, because a wrong one is worse than none.
 */
export function site(address: string | undefined): Plugin {
  const origin = address ? new URL(address).origin : undefined
  const meta = (name: string, content: string): HtmlTagDescriptor => ({
    tag: 'meta',
    attrs: { [name.startsWith('og:') ? 'property' : 'name']: name, content },
    injectTo: 'head',
  })
  return {
    name: 'site',
    transformIndexHtml(_html, { path }) {
      if (path !== '/index.html') return []
      const tags = [
        meta('description', DESCRIPTION),
        meta('og:type', 'website'),
        meta('og:site_name', 'DebugPilot'),
        meta('og:title', TITLE),
        meta('og:description', DESCRIPTION),
        meta('twitter:card', 'summary_large_image'),
        {
          tag: 'script',
          attrs: { type: 'application/ld+json' },
          children: JSON.stringify({
            '@context': 'https://schema.org',
            '@type': 'WebApplication',
            name: 'DebugPilot',
            description: DESCRIPTION,
            applicationCategory: 'DeveloperApplication',
            operatingSystem: 'Any',
            url: origin && `${origin}/`,
          }),
          injectTo: 'head',
        } satisfies HtmlTagDescriptor,
      ]
      if (origin) {
        tags.push(
          {
            tag: 'link',
            attrs: { rel: 'canonical', href: `${origin}/` },
            injectTo: 'head',
          },
          meta('og:url', `${origin}/`),
          meta('og:image', `${origin}/share.png`),
          meta('og:image:width', '1200'),
          meta('og:image:height', '630'),
          meta('og:image:alt', TITLE),
        )
      }
      return tags
    },
    generateBundle() {
      const robots = ['User-agent: *', 'Disallow: /api/']
      if (origin) {
        robots.push('', `Sitemap: ${origin}/sitemap.xml`)
        this.emitFile({
          type: 'asset',
          fileName: 'sitemap.xml',
          // Everything else needs an account.
          source: `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${origin}/</loc></url>
</urlset>
`,
        })
      }
      this.emitFile({
        type: 'asset',
        fileName: 'robots.txt',
        source: `${robots.join('\n')}\n`,
      })
    },
  }
}
