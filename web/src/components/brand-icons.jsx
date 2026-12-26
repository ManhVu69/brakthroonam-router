import React, { useId } from 'react';

/*
 * Provider logos shared by the provider, drawer and quota views.
 * Brand marks keep their official colours, the one place hex values are allowed outside
 * tokens.css (DESIGN.md "no hardcoded hex" covers UI colour, not third-party logos).
 */
const BRAND = {
  googleBlue: '#4285F4',
  googleGreen: '#34A853',
  googleYellow: '#FBBC05',
  googleRed: '#EA4335',
  geminiPurple: '#9B72CB',
  geminiRose: '#D96570',
  geminiGold: '#F4B400',
  openai: '#10b981',
  claude: '#D97757'
};

const CLAUDE_RAYS = 'M12 2.5v5.2m0 8.6v5.2M2.5 12h5.2m8.6 0h5.2M5.28 5.28l3.68 3.68m6.08 6.08l3.68 3.68M5.28 18.72l3.68-3.68m6.08-6.08l3.68-3.68';
const OPENAI_ROSETTE = 'M22.282 9.821a5.985 5.985 0 0 0-.516-4.91 6.046 6.046 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a5.985 5.985 0 0 0-3.998 2.9 6.046 6.046 0 0 0 .743 7.097 5.98 5.98 0 0 0 .51 4.911 6.051 6.051 0 0 0 6.515 2.9A5.985 5.985 0 0 0 13.26 24a6.056 6.056 0 0 0 5.772-4.206 5.99 5.99 0 0 0 3.997-2.9 6.056 6.056 0 0 0-.747-7.073zM13.26 22.43a4.476 4.476 0 0 1-2.876-1.04l.141-.08 4.779-2.758a.795.795 0 0 0 .392-.681v-6.737l2.02 1.168a.071.071 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.493zm-9.66-4.22a4.47 4.47 0 0 1-.534-3.037l.142.085 4.783 2.759a.771.771 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062l-4.832 2.79a4.5 4.5 0 0 1-6.15-1.622zm-1.89-9.52a4.484 4.484 0 0 1 2.34-1.996v5.665a.792.792 0 0 0 .39.681l5.84 3.37-2.02 1.168a.082.082 0 0 1-.071 0l-4.83-2.79a4.508 4.508 0 0 1-1.65-6.098zm15.908 3.73-5.84-3.37 2.02-1.168a.082.082 0 0 1 .071 0l4.83 2.79a4.5 4.5 0 0 1 1.65 6.098 4.494 4.494 0 0 1-2.34 2v-5.669a.783.783 0 0 0-.391-.681zm2.01-3.69a4.47 4.47 0 0 1 .533 3.037l-.142-.085-4.783-2.759a.771.771 0 0 0-.78 0l-5.843 3.369v-2.332a.08.08 0 0 1 .033-.062l4.832-2.79a4.5 4.5 0 0 1 6.15 1.632zM8.307 8.328l2.02-1.168a.076.076 0 0 1 .077 0l4.832 2.79a4.495 4.495 0 0 1 1.65 6.098 4.48 4.48 0 0 1-2.34 2v-5.665a.792.792 0 0 0-.39-.681zm.996 3.12 2.697-1.558 2.698 1.558v3.114l-2.698 1.558-2.697-1.558z';

const iconStyle = { flexShrink: 0, display: 'inline-block' };

export function GoogleGLogo({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" style={iconStyle} aria-hidden="true">
      <path fill={BRAND.googleBlue} d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
      <path fill={BRAND.googleGreen} d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
      <path fill={BRAND.googleYellow} d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z" />
      <path fill={BRAND.googleRed} d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z" />
    </svg>
  );
}

export function GeminiIcon({ size = 20 }) {
  // Unique per instance: several logos on one page must not share a gradient id
  const gradientId = `gemini-gradient-${useId().replace(/:/g, '')}`;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" style={iconStyle} aria-hidden="true">
      <path
        d="M12 24C12 17.3726 6.62742 12 0 12C6.62742 12 12 6.62742 12 0C12 6.62742 17.3726 12 24 12C17.3726 12 12 17.3726 12 24Z"
        fill={`url(#${gradientId})`}
      />
      <defs>
        <radialGradient id={gradientId} cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(3 3) rotate(45) scale(26)">
          <stop offset="0%" stopColor={BRAND.googleBlue} />
          <stop offset="40%" stopColor={BRAND.geminiPurple} />
          <stop offset="70%" stopColor={BRAND.geminiRose} />
          <stop offset="100%" stopColor={BRAND.geminiGold} />
        </radialGradient>
      </defs>
    </svg>
  );
}

export function OpenAIIcon({ size = 20, color = BRAND.openai }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={color} style={iconStyle} aria-hidden="true">
      <path d={OPENAI_ROSETTE} />
    </svg>
  );
}

export function ClaudeIcon({ size = 20, color = BRAND.claude }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" style={iconStyle} aria-hidden="true">
      <circle cx="12" cy="12" r="3.2" fill={color} />
      <path d={CLAUDE_RAYS} stroke={color} strokeWidth="2.8" strokeLinecap="round" />
    </svg>
  );
}

export function AntigravityIcon({ size = 20 }) {
  return (
    <img
      src="/brand/antigravity-icon.png"
      width={size}
      height={size}
      alt="Antigravity Logo"
      style={{ width: `${size}px`, height: `${size}px`, objectFit: 'contain', flexShrink: 0, borderRadius: '5px' }}
    />
  );
}
