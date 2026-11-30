import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../styles.css';
import { db } from '../../db/schema';
import { App } from './App';

// dashboard.html#resume (from the form panel's "Open resume") shows the stored resume.pdf.
async function openResume(): Promise<boolean> {
  if (location.hash !== '#resume') return false;
  const f = await db.files.get('resume');
  if (!f?.data) {
    history.replaceState(null, '', '#');
    alert('No resume imported yet (Settings → Import your data).');
    return false;
  }
  location.replace(URL.createObjectURL(new Blob([f.data], { type: f.mimeType || 'application/pdf' })));
  return true;
}

void openResume().then((opened) => {
  if (opened) return;
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});
