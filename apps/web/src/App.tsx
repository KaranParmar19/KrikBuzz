import { useEffect, useState } from 'react';
import { BrowserRouter, Link, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Header } from './components/Header';
import { MatchListPage } from './pages/MatchListPage';
import { MatchCentrePage } from './pages/MatchCentrePage';
import { AuthPage } from './pages/AuthPage';
import { AdminPage } from './pages/AdminPage';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

const THEME_KEY = 'kb_theme';

function getInitialTheme(): 'dark' | 'light' {
  try {
    const saved = window.localStorage.getItem(THEME_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    // Ignore storage error.
  }
  if (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) {
    return 'light';
  }
  return 'dark';
}

function NotFoundPage() {
  useEffect(() => {
    document.title = 'Page not found | Krikbuzz Live';
  }, []);
  return (
    <main id="main-content" style={{ maxWidth: 540, margin: '48px auto', padding: '0 16px' }}>
      <section className="panel">
        <h1 style={{ fontSize: '2rem', marginBottom: 8 }}>Page not found</h1>
        <p style={{ marginBottom: 16, color: 'var(--muted)' }}>
          That route does not exist on Krikbuzz Live.
        </p>
        <Link to="/" className="btn btn-primary">
          Back to live matches
        </Link>
      </section>
    </main>
  );
}

function Shell() {
  const [theme, setTheme] = useState<'dark' | 'light'>(getInitialTheme);
  const location = useLocation();

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#0E1512' : '#F6F3EA');
    try {
      window.localStorage.setItem(THEME_KEY, theme);
    } catch {
      // Ignore storage error.
    }
  }, [theme]);

  const matchRoute = /^\/m\/([^/]+)/.exec(location.pathname);
  const matchId = matchRoute?.[1];

  return (
    <>
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>
      <Header
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        matchId={matchId}
      />
      <Routes>
        <Route path="/" element={<MatchListPage />} />
        <Route path="/m/:id" element={<MatchCentrePage />} />
        <Route path="/login" element={<AuthPage mode="login" />} />
        <Route path="/signup" element={<AuthPage mode="signup" />} />
        <Route path="/admin" element={<AdminPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
      <footer
        style={{
          maxWidth: 1200,
          margin: '32px auto 24px',
          padding: '0 16px',
          color: 'var(--muted)',
          fontSize: '0.85rem',
        }}
      >
        Krikbuzz Live · Demo match uses fictional teams (Monsoon XI vs Heatwave XI).
      </footer>
    </>
  );
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Shell />
      </BrowserRouter>
    </QueryClientProvider>
  );
}
