import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: '#FAF9F7',
        surface: '#FFFFFF',
        ink: '#1A1A1F',
        muted: '#666670',
        line: '#E8E5DF',
        brand: {
          DEFAULT: '#E85D2A',
          hover: '#D14E1E',
          soft: '#FFF2ED',
        },
        safe: {
          DEFAULT: '#16803C',
          soft: '#ECFDF3',
        },
        warn: {
          DEFAULT: '#B45309',
          soft: '#FFFBEB',
        },
      },
      fontFamily: {
        sans: ['var(--font-inter)', 'system-ui', '-apple-system', 'sans-serif'],
      },
      boxShadow: {
        card: '0 1px 2px rgba(26, 26, 31, 0.04), 0 4px 16px rgba(26, 26, 31, 0.04)',
      },
    },
  },
  plugins: [],
};

export default config;
