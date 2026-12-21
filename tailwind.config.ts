import type { Config } from "tailwindcss"

const config = {
  darkMode: ["class"],
  content: [
    "./pages/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
    "./app/**/*.{ts,tsx}",
    "./src/**/*.{ts,tsx}",
    "*.{js,ts,jsx,tsx,mdx}",
  ],
  prefix: "",
  theme: {
    container: {
      center: true,
      padding: "2rem",
      screens: {
        "2xl": "1400px",
      },
    },
    extend: {
      colors: {
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
        // Admin portal palette. The variables are only defined inside `.admin-theme` (see globals.css).
        admin: {
          workspace: "hsl(var(--admin-workspace) / <alpha-value>)",
          surface: "hsl(var(--admin-surface) / <alpha-value>)",
          sidebar: {
            DEFAULT: "hsl(var(--admin-sidebar) / <alpha-value>)",
            foreground: "hsl(var(--admin-sidebar-foreground) / <alpha-value>)",
            muted: "hsl(var(--admin-sidebar-muted) / <alpha-value>)",
            accent: "hsl(var(--admin-sidebar-accent) / <alpha-value>)",
            active: "hsl(var(--admin-sidebar-active) / <alpha-value>)",
            border: "hsl(var(--admin-sidebar-border) / <alpha-value>)",
            ring: "hsl(var(--admin-sidebar-ring) / <alpha-value>)",
          },
          brand: {
            DEFAULT: "hsl(var(--admin-brand) / <alpha-value>)",
            soft: "hsl(var(--admin-brand-soft) / <alpha-value>)",
          },
          info: {
            DEFAULT: "hsl(var(--admin-info) / <alpha-value>)",
            soft: "hsl(var(--admin-info-soft) / <alpha-value>)",
            foreground: "hsl(var(--admin-info-foreground) / <alpha-value>)",
          },
          success: {
            DEFAULT: "hsl(var(--admin-success) / <alpha-value>)",
            soft: "hsl(var(--admin-success-soft) / <alpha-value>)",
            foreground: "hsl(var(--admin-success-foreground) / <alpha-value>)",
          },
          warning: {
            DEFAULT: "hsl(var(--admin-warning) / <alpha-value>)",
            soft: "hsl(var(--admin-warning-soft) / <alpha-value>)",
            foreground: "hsl(var(--admin-warning-foreground) / <alpha-value>)",
          },
          danger: {
            DEFAULT: "hsl(var(--admin-danger) / <alpha-value>)",
            soft: "hsl(var(--admin-danger-soft) / <alpha-value>)",
            foreground: "hsl(var(--admin-danger-foreground) / <alpha-value>)",
          },
        },
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
      },
      keyframes: {
        "accordion-down": {
          from: { height: "0" },
          to: { height: "var(--radix-accordion-content-height)" },
        },
        "accordion-up": {
          from: { height: "var(--radix-accordion-content-height)" },
          to: { height: "0" },
        },
        fadeIn: {
          from: { opacity: "0", transform: "translateY(10px)" },
          to: { opacity: "1", transform: "translateY(0)" },
        },
        pulse: {
          "0%, 100%": { opacity: "1" },
          "50%": { opacity: "0.7" },
        },
      },
      animation: {
        "accordion-down": "accordion-down 0.2s ease-out",
        "accordion-up": "accordion-up 0.2s ease-out",
        fadeIn: "fadeIn 0.5s ease-out forwards",
        "pulse-slow": "pulse 3s infinite",
      },
    },
  },
  plugins: [require("tailwindcss-animate")],
} satisfies Config

export default config

