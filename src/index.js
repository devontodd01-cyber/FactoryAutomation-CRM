import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { AuthGate } from './auth';
const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(<React.StrictMode><AuthGate><App /></AuthGate></React.StrictMode>);
// Service worker: offline shell + phone alerts (push). (2026-11-20)
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}); });
}
