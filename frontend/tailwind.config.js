/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        // Single accent. 500 is the brand gold; lighter shades for hover/text on dark.
        gold: {
          300: '#EBD58A',
          400: '#E2C35A',
          500: '#D4AF37',
          600: '#B8952A',
          700: '#8F7320',
        },
        // Solid dark surfaces (instead of translucent "glass")
        surface: {
          DEFAULT: '#141418',
          2: '#1C1C22',
          3: '#26262E',
        },
      },
      fontFamily: {
        // Serif is only for the "Echomood" wordmark; everything else is Inter.
        serif: ['"Playfair Display"', 'serif'],
        sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
      },
      animation: {
        'spin-slow': 'spin 4s linear infinite',
        'fade-in': 'fade-in 200ms ease-out both',
        'eq-1': 'eq 1s ease-in-out infinite alternate',
        'eq-2': 'eq 1.2s ease-in-out infinite alternate-reverse',
        'eq-3': 'eq 0.8s ease-in-out infinite alternate',
      },
      keyframes: {
        'fade-in': {
          '0%': { opacity: '0', transform: 'translateY(4px)' },
          '100%': { opacity: '1', transform: 'none' },
        },
        eq: {
          '0%': { height: '20%' },
          '100%': { height: '100%' },
        }
      }
    },
  },
  plugins: [],
}