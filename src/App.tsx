import { lazy, Suspense, type ReactNode } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { AuthGate } from './components/AuthGate'
import { AuthProvider } from './state/AuthContext'
import { HouseholdGate } from './components/HouseholdGate'
import { ProfileGate } from './components/ProfileGate'
import { AppDataProvider } from './state/AppDataContext'
import { useAppData } from './state/AppDataContext'
import { SlateShell } from './slate/SlateShell'
import type { HouseholdFeature } from './types'

const OverviewPage = lazy(() =>
  import('./slate/OverviewPage').then((module) => ({ default: module.OverviewPage })),
)
const ChoresPage = lazy(() =>
  import('./pages/ChoresPage').then((module) => ({ default: module.ChoresPage })),
)
const MoneyPage = lazy(() =>
  import('./pages/MoneyPage').then((module) => ({ default: module.MoneyPage })),
)
const CalendarPage = lazy(() =>
  import('./pages/CalendarPage').then((module) => ({ default: module.CalendarPage })),
)
const DrivewayPage = lazy(() =>
  import('./pages/DrivewayPage').then((module) => ({ default: module.DrivewayPage })),
)
const SettingsPage = lazy(() =>
  import('./slate/SettingsPage').then((module) => ({ default: module.SettingsPage })),
)
function FeatureRoute({
  feature,
  children,
}: {
  feature: HouseholdFeature | HouseholdFeature[]
  children: ReactNode
}) {
  const { data } = useAppData()
  const candidates = Array.isArray(feature) ? feature : [feature]
  return candidates.some((item) => data.household.enabledFeatures.includes(item))
    ? children
    : <Navigate to="/" replace />
}

export default function App() {
  return (
    <AuthProvider><AuthGate>
      <ProfileGate>
        <AppDataProvider>
          <HouseholdGate>
          <Suspense fallback={<div className={"route-loading min-h-dvh grid place-items-center text-(--muted)"}>Opening your house…</div>}>
            <Routes>
              <Route element={<SlateShell />}>
                <Route index element={<OverviewPage />} />
                <Route path="chores" element={<FeatureRoute feature="chores"><ChoresPage /></FeatureRoute>} />
                <Route path="money" element={<FeatureRoute feature="money"><MoneyPage /></FeatureRoute>} />
                <Route path="calendar" element={<FeatureRoute feature={['calendar', 'courses']}><CalendarPage /></FeatureRoute>} />
                <Route path="driveway" element={<FeatureRoute feature="driveway"><DrivewayPage /></FeatureRoute>} />
                <Route path="settings" element={<SettingsPage />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Route>
            </Routes>
          </Suspense>
          </HouseholdGate>
        </AppDataProvider>
      </ProfileGate>
    </AuthGate></AuthProvider>
  )
}
