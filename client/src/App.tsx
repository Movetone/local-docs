import { useEffect, useRef, createContext, useContext, type ReactNode } from "react";
import { Navigate, Route, Routes } from "react-router-dom";

import { OpenDocumentsProvider } from "./context/OpenDocumentsContext";
import { DocumentEditorPage } from "./pages/DocumentEditorPage";
import { EditorialSettingsPage } from "./pages/EditorialSettingsPage";
import { HomePage } from "./pages/HomePage";

const FlushContext = createContext<(flush: () => Promise<void>) => () => void>(() => () => undefined);
export const useRegisterFlush = () => useContext(FlushContext);

function DesktopPersistence({ children }: { children: ReactNode }) {
  const actions = useRef(new Set<() => Promise<void>>());
  const register = useRef((flush: () => Promise<void>) => {
    actions.current.add(flush);
    return () => { actions.current.delete(flush); };
  });

  useEffect(() => {
    const api = window.electronAPI;
    const stop = api?.onFlush(async () => {
      await Promise.all([...actions.current].map((action) => action()));
    });
    api?.ready();
    return stop;
  }, []);

  return <FlushContext.Provider value={register.current}>{children}</FlushContext.Provider>;
}

export function App() {
  return (
    <DesktopPersistence>
    <OpenDocumentsProvider>
      <Routes>
        <Route index element={<HomePage />} />
        <Route path="editorial" element={<EditorialSettingsPage />} />
        <Route path="doc/:id" element={<DocumentEditorPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </OpenDocumentsProvider>
    </DesktopPersistence>
  );
}
