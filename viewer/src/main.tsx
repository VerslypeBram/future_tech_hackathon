import { createRoot } from 'react-dom/client';
import App from './App';
import { applyTheme } from './ui/theme';
import './ui/fonts.css';
import './index.css';

applyTheme();

// No StrictMode: its dev double-mount makes drei <Html> labels log unmount
// warnings and opens the hub/mock connection twice.
createRoot(document.getElementById('root')!).render(<App />);
