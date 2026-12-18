import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { enableTheme } from '../shared/bridge';
import '../shared/ui.css';
import { VeilApp } from './VeilApp';

void enableTheme();
const root = document.getElementById('root');
if (root !== null) {
  createRoot(root).render(
    <StrictMode>
      <VeilApp />
    </StrictMode>,
  );
}
