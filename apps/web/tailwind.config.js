/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        paper: '#F4F4EE',
        sheet: '#FFFFFF',
        ink: '#10262D',
        teal: '#0A5E52',
        'teal-dark': '#07473E',
        'teal-soft': '#E5F2EE',
        muted: '#425A61',
        rule: '#D4DFDA',
        'amber-bg': '#FEF2D8',
        'amber-text': '#8A4B08',
        'amber-border': '#E8C988',
        'red-bg': '#FCEBE7',
        'red-text': '#A22F22',
        'red-border': '#E6B8B0',
        'green-bg': '#E5F2EE',
        'green-border': '#B5D6CB'
      },
      fontFamily: {
        sans: ['"IBM Plex Sans"', 'system-ui', 'sans-serif'],
        serif: ['"Source Serif 4"', 'Georgia', 'serif'],
        mono: ['"IBM Plex Mono"', 'ui-monospace', 'monospace']
      },
      maxWidth: { public: '1240px' },
      borderRadius: { DEFAULT: '7px', md: '9px', lg: '12px' },
      boxShadow: {
        sheet: '0 1px 2px rgba(16,38,45,0.04), 0 8px 24px -18px rgba(16,38,45,0.12)',
        elevated: '0 4px 14px -4px rgba(16,38,45,0.08), 0 18px 40px -24px rgba(16,38,45,0.18)'
      }
    }
  },
  plugins: []
};
