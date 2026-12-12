import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './editor.css';
import { EditorApp } from './EditorApp';
import { idFromSearch } from './channel';
import { modelFromEditorPath } from './model';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <EditorApp model={modelFromEditorPath(window.location.pathname)} id={idFromSearch(window.location.search)} />
  </StrictMode>,
);
