import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { fixSelectionRefs, restoreAutosave, startAutosave } from './store/store';
import './styles.css';

restoreAutosave();
fixSelectionRefs();
startAutosave();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
