import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';

// No StrictMode: its dev double-mount makes drei <Html> labels log unmount
// warnings and opens the hub/mock connection twice.
createRoot(document.getElementById('root')!).render(<App />);
