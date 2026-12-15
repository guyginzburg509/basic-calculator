import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { createApiClient } from './api/client.js';
import { createLogger } from './logger.js';
import './styles.css';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App
      client={createApiClient({ baseUrl: import.meta.env.VITE_API_URL ?? '' })}
      logger={createLogger({ level: import.meta.env.VITE_LOG_LEVEL ?? (import.meta.env.DEV ? 'debug' : 'warn') })}
    />
  </StrictMode>,
);
