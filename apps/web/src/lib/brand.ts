/**
 * Single configurable brand module: product name, event label, logo references,
 * support links and demo disclosure used across the web app.
 */
export const BRAND = {
  name: 'PilotDocket',
  workingName: 'PilotDocket',
  eventName: 'Hack-A-Throne 2027',
  problemCode: 'PS12',
  problemTitle: 'Put a startup solution to the test',
  tagline: 'Publish a public challenge, agree on a measurable trial and see what the evidence supports.',
  domain: 'pilotdocket.example',
  logo: {
    mark: '/brand/pilotdocket-mark.svg',
    horizontal: '/brand/pilotdocket-horizontal.svg',
    reverse: '/brand/pilotdocket-reverse.svg',
    mono: '/brand/pilotdocket-mono.svg',
    favicon: '/brand/svg/favicon.svg',
    manifest: '/manifest.webmanifest',
    preview: '/brand/preview.html'
  },
  support: {
    help: '/help',
    resources: '/resources',
    about: '/about',
    privacy: '/privacy',
    terms: '/terms',
    accessibility: '/accessibility',
    email: 'support@pilotdocket.example'
  },
  disclosure: {
    short: 'Independent prototype · Sample data · No real payments or signatures',
    long: 'Independent prototype for Hack-A-Throne 2027 (PS12). All scenarios, organisations and people are fictional. No real payments, signatures, government certification or registry checks.',
    disclaimer: 'PilotDocket is not a government system and is not endorsed by any department. Documents, acknowledgements and settlements are prototype records.'
  }
} as const;

export type BrandConfig = typeof BRAND;
