/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'monospace'],
      },
      colors: {
        // Brand / Primary
        primary: {
          DEFAULT: '#1A56DB', // blue-600 ish
          50:  '#EBF5FF',
          100: '#C3DDFD',
          200: '#A4CAFE',
          300: '#76A9FA',
          400: '#3F83F8',
          500: '#1C64F2',
          600: '#1A56DB',
          700: '#1E429F',
          800: '#233876',
          900: '#1E3A5F',
        },
        // Surface
        surface: {
          DEFAULT: '#FFFFFF',
          subtle: '#F9FAFB',   // gray-50
          muted:  '#F3F4F6',   // gray-100
        },
        // Text
        ink: {
          DEFAULT: '#111928',  // gray-900
          secondary: '#6B7280', // gray-500
          muted: '#9CA3AF',    // gray-400
        },
        // Status
        success: {
          DEFAULT: '#057A55',
          light: '#DEF7EC',
        },
        danger: {
          DEFAULT: '#E02424',
          light: '#FDE8E8',
        },
        warning: {
          DEFAULT: '#C27803',
          light: '#FDF6B2',
        },
        // Borders
        border: {
          DEFAULT: '#E5E7EB', // gray-200
          strong:  '#D1D5DB', // gray-300
        },
      },
      borderRadius: {
        xl: '0.75rem',
        '2xl': '1rem',
        '3xl': '1.5rem',
      },
      boxShadow: {
        'card': '0 1px 3px 0 rgba(0,0,0,0.08), 0 1px 2px -1px rgba(0,0,0,0.06)',
        'card-hover': '0 4px 6px -1px rgba(0,0,0,0.08), 0 2px 4px -2px rgba(0,0,0,0.06)',
        'fab': '0 4px 14px 0 rgba(26,86,219,0.4)',
        'bottom-sheet': '0 -4px 24px 0 rgba(0,0,0,0.12)',
      },
      animation: {
        'slide-up': 'slideUp 0.26s cubic-bezier(0.22, 1, 0.36, 1)',
        'slide-in-left': 'slideInLeft 0.26s cubic-bezier(0.22, 1, 0.36, 1)',
        'fade-in': 'fadeIn 0.18s ease-out',
        'pop-in': 'popIn 0.22s cubic-bezier(0.22, 1, 0.36, 1)',
        'page-enter': 'pageEnter 0.24s cubic-bezier(0.22, 1, 0.36, 1)',
        'flash-green': 'flashGreen 0.6s ease-out',
      },
      keyframes: {
        slideInLeft: {
          '0%': { transform: 'translateX(-100%)' },
          '100%': { transform: 'translateX(0)' },
        },
        slideUp: {
          '0%': { transform: 'translateY(100%)', opacity: '0' },
          '100%': { transform: 'translateY(0)', opacity: '1' },
        },
        fadeIn: {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
        popIn: {
          '0%': { opacity: '0', transform: 'translate3d(0, 8px, 0) scale(0.985)' },
          '100%': { opacity: '1', transform: 'translate3d(0, 0, 0) scale(1)' },
        },
        pageEnter: {
          '0%': { opacity: '0', transform: 'translate3d(0, 6px, 0)' },
          '100%': { opacity: '1', transform: 'translate3d(0, 0, 0)' },
        },
        flashGreen: {
          '0%':   { backgroundColor: '#DEF7EC' },
          '100%': { backgroundColor: 'transparent' },
        },
      },
    },
  },
  plugins: [],
}
