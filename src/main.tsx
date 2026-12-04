import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import App from './App';
import { AlertProvider } from './componentes/AlertProvider';
import { AvisoVersion } from './componentes/AvisoVersion';
import { ErrorBoundary } from './componentes/ErrorBoundary';
import { TirarParaActualizar } from './componentes/TirarParaActualizar';
import { AuthProvider } from './contexto/AuthContext';
import { capturarAtribucion } from './lib/medicionRegistro';
import { iniciarTema } from './lib/temaNavegador';
import './estilos.css';

// Tema elegido (Claro / Auto / Oscuro): ya lo puso public/tema-inicial.js; acá queda escuchando
iniciarTema();
// Si se entra con utm_* o gclid (por ejemplo, directo a /registro desde un enlace), se guarda el primer contacto.
capturarAtribucion();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <AlertProvider>
        <AuthProvider>
          {/* En la app de demostración la base es /demo/ (vite --base); en la de clientes, / */}
          <BrowserRouter basename={import.meta.env.BASE_URL}>
            <App />
            <AvisoVersion />
            {/* Tirar para actualizar (D6). El contenido se desplaza dentro de .desplazable (no el documento): el gesto del navegador no anda, va el propio en cualquier pantalla táctil. */}
            <TirarParaActualizar tambienEnNavegador />
          </BrowserRouter>
        </AuthProvider>
      </AlertProvider>
    </ErrorBoundary>
  </StrictMode>,
);
