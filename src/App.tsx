import { BrowserRouter, Routes, Route, Navigate, useLocation, useParams } from 'react-router-dom'
import { AuthProvider } from './contexts/AuthContext'
import { DesktopOperatorProvider } from './contexts/DesktopOperatorContext'
import { ProtectedRoute } from './components/ProtectedRoute'
import { AdminLayout } from './components/AdminLayout'
import { ProfileDrawerProvider } from './components/ProfileDrawer'
import { LoginPage } from './pages/auth/LoginPage'
import { SignUpPage } from './pages/auth/SignUpPage'
import { DashboardPage } from './pages/user/DashboardPage'
import { HomePage } from './pages/user/HomePage'
import { LocatorPage } from './pages/user/LocatorPage'
import { QRPage } from './pages/user/QRPage'
import { AdminPage } from './pages/admin/AdminPage'
import { PivotPage } from './pages/admin/PivotPage'
import { InspectionPage } from './pages/admin/InspectionPage'
import { ManageUsersPage } from './pages/admin/ManageUsersPage'
import { ManageLocatorsPage } from './pages/admin/ManageLocatorsPage'
import { InventoryPage } from './pages/admin/InventoryPage'
import { LogOutputPage } from './pages/admin/LogOutputPage'
import { ValidationPage } from './pages/admin/ValidationPage'
import { BuatLabelPage } from './pages/admin/BuatLabelPage'
import { PrintLogPage } from './pages/admin/PrintLogPage'
import { UpdateDataPage } from './pages/admin/UpdateDataPage'
import { QrTestPage } from './pages/dev/QrTestPage'
import { PrintTestPage } from './pages/dev/PrintTestPage'
import { ConfigNoticePage } from './pages/system/ConfigNoticePage'
import { isApiConfigured } from './lib/http'

function LocalRedirect({ to }: { to: string }) {
  const location = useLocation()
  const params = useParams()
  const target = to.replace(/:([^/]+)/g, (_, key: string) => params[key] ?? '')
  return <Navigate to={`${target}${location.search}`} replace />
}

export default function App() {
  if (
    !isApiConfigured &&
    window.location.pathname !== '/qr-test' &&
    window.location.pathname !== '/print-test'
  ) {
    return <ConfigNoticePage />
  }

  return (
    <BrowserRouter>
      <AuthProvider>
        <DesktopOperatorProvider>
          <ProfileDrawerProvider>
          <Routes>
            {/* Public Login & Registration */}
            <Route path="/login" element={<LoginPage />} />
            <Route path="/signup" element={<SignUpPage />} />
            <Route path="/masuk" element={<LocalRedirect to="/login" />} />
            <Route path="/daftar" element={<LocalRedirect to="/signup" />} />
            <Route path="/qr-test" element={<QrTestPage />} />
            <Route path="/print-test" element={<PrintTestPage />} />

            {/* Main Staff Dashboard: 4 Tabs (Transactions, Scan OUT, Pivot, Profile) */}
            <Route
              path="/"
              element={
                <ProtectedRoute staffOnly>
                  <DashboardPage />
                </ProtectedRoute>
              }
            />

            {/* Locator List (opened when choosing IN or MOVE) */}
            <Route
              path="/locators"
              element={
                <ProtectedRoute blockStaff>
                  <HomePage />
                </ProtectedRoute>
              }
            />

            {/* Locator Detail / Rack Scanner */}
            <Route
              path="/locators/:id/qr"
              element={
                <ProtectedRoute blockDesktop blockStaff>
                  <QRPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/locators/:id"
              element={
                <ProtectedRoute staffOnly blockStaff>
                  <LocatorPage />
                </ProtectedRoute>
              }
            />
            <Route path="/lokator/:id/qr" element={<LocalRedirect to="/locators/:id/qr" />} />
            <Route path="/lokator/:id" element={<LocalRedirect to="/locators/:id" />} />

            {/* Admin Routes (shared persistent sidebar layout) */}
            <Route
              element={
                <ProtectedRoute requireAdminArea>
                  <AdminLayout />
                </ProtectedRoute>
              }
            >
              <Route
                path="/admin"
                element={
                  <ProtectedRoute superAdminOnly>
                    <AdminPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/admin/pivot"
                element={
                  <ProtectedRoute adminOnly>
                    <PivotPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/admin/inventory"
                element={
                  <ProtectedRoute adminOnly>
                    <InventoryPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/admin/log"
                element={
                  <ProtectedRoute adminOnly>
                    <LogOutputPage />
                  </ProtectedRoute>
                }
              />
              <Route path="/admin/log-output" element={<LocalRedirect to="/admin/log" />} />
              <Route
                path="/admin/validation"
                element={
                  <ProtectedRoute adminOnly blockSuperAdmin>
                    <ValidationPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/admin/labels"
                element={
                  <ProtectedRoute blockSuperAdmin>
                    <BuatLabelPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/admin/print-log"
                element={
                  <ProtectedRoute blockSuperAdmin>
                    <PrintLogPage />
                  </ProtectedRoute>
                }
              />
              <Route path="/admin/buat-label" element={<LocalRedirect to="/admin/labels" />} />
              <Route
                path="/admin/inspection"
                element={
                  <ProtectedRoute adminOnly>
                    <InspectionPage />
                  </ProtectedRoute>
                }
              />
              <Route path="/admin/md" element={<LocalRedirect to="/admin/inspection" />} />
              <Route
                path="/admin/locators"
                element={
                  <ProtectedRoute superAdminOnly>
                    <ManageLocatorsPage />
                  </ProtectedRoute>
                }
              />
              <Route path="/admin/lokator" element={<LocalRedirect to="/admin/locators" />} />
              <Route
                path="/admin/users"
                element={
                  <ProtectedRoute superAdminOnly>
                    <ManageUsersPage />
                  </ProtectedRoute>
                }
              />
              <Route path="/admin/pengguna" element={<LocalRedirect to="/admin/users" />} />
              <Route path="/admin/update-data" element={<UpdateDataPage />} />
            </Route>

            {/* Fallback */}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </ProfileDrawerProvider>
        </DesktopOperatorProvider>
      </AuthProvider>
    </BrowserRouter>
  )
}
