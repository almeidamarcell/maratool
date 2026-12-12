import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';
import { reportHeightToParent } from './frame';
import { modelForPath } from './pages';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App model={modelForPath(window.location.pathname)} />
  </StrictMode>,
);

reportHeightToParent();
