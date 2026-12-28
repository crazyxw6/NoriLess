import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';
import { TrayMenu } from './components/TrayMenu';

const isTrayMenu =
  typeof window !== 'undefined' && window.__NORILESS_WINDOW__ === 'tray-menu';

createRoot(document.getElementById('root')!).render(
  <StrictMode>{isTrayMenu ? <TrayMenu /> : <App />}</StrictMode>,
);
