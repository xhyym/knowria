import 'tdesign-react/es/_util/react-19-adapter';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { ConfigProvider } from 'tdesign-react';
import zhConfig from 'tdesign-react/es/locale/zh_CN';
import 'tdesign-react/es/style/index.css';
import App from './App';
import { ErrorInspectorPanel } from './components/ui/ErrorInspectorPanel';
import { ConfirmDialogHost } from './components/ui/ConfirmDialogHost';
import { GlobalErrorBoundary } from './components/ui/GlobalErrorBoundary';
import { GlobalPreviewProvider } from './components/preview/GlobalPreviewProvider';
import { installGlobalErrorCapture } from './lib/error-reporter';
import './styles/index.css';

installGlobalErrorCapture();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ConfigProvider globalConfig={zhConfig}>
      <GlobalErrorBoundary>
        <GlobalPreviewProvider>
          <App />
        </GlobalPreviewProvider>
      </GlobalErrorBoundary>
      <ErrorInspectorPanel />
      <ConfirmDialogHost />
    </ConfigProvider>
  </React.StrictMode>,
);
