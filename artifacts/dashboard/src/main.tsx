import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { AuthProvider } from './context/AuthContext';
import './index.css';
import App from './App';
import { loadAnalytics, loadBranding } from './lib/branding';
import { applyTheme, readThemePref } from './lib/theme';

// Light/dark theme before the first paint.
applyTheme(readThemePref());

const root = document.getElementById('root')!;
// White-label branding (agency custom domains) is applied before first paint
// when it arrives quickly; otherwise the default renders and updates in place.
void loadBranding().finally(() => {
  loadAnalytics();
  createRoot(root).render(
    <StrictMode>
      <AuthProvider>
        <App />
      </AuthProvider>
    </StrictMode>,
  );
});

// Register the service worker so the dashboard is installable ("Add to Home Screen").
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/dashboard/sw.js', { scope: '/dashboard/' })
      .catch(() => {
        /* installability is best-effort */
      });
  });
}
