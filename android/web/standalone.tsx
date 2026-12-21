import { createRoot } from 'react-dom/client';
import { PhoneApp } from '../../src/mobile/standalone/PhoneApp';
import '../../src/index.css';

createRoot(document.getElementById('root')!).render(<PhoneApp />);
