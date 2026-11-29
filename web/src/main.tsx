import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { SessionProvider } from './lib/session';
import { ErrorToaster } from './components/ErrorPopups';
import { installGlobalErrorHandlers } from './lib/report';
import './index.css';

installGlobalErrorHandlers();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <SessionProvider>
        <App />
        <ErrorToaster />
      </SessionProvider>
    </BrowserRouter>
  </StrictMode>,
);
