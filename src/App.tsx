import {BrowserRouter, Route, Routes} from 'react-router-dom';
import {AccountsProvider} from './contexts/AccountsContext.tsx';
import {SettingsProvider} from './contexts/SettingsContext.tsx';
import {PrivacyPolicyPage, TermsOfServicePage} from './pages/LegalPages.tsx';
import {MailboxWorkspace} from './pages/MailboxWorkspace.tsx';

export default function App() {
  return (
    <BrowserRouter>
      <SettingsProvider>
        <AccountsProvider>
          <Routes>
            <Route path="/" element={<MailboxWorkspace />} />
            <Route path="/settings" element={<MailboxWorkspace />} />
            <Route path="/privacy" element={<PrivacyPolicyPage />} />
            <Route path="/terms" element={<TermsOfServicePage />} />
            <Route path="*" element={<MailboxWorkspace />} />
          </Routes>
        </AccountsProvider>
      </SettingsProvider>
    </BrowserRouter>
  );
}
