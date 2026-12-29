import { useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'

type AdminNavItem = {
  to: string
  label: string
  icon: string
  end: boolean
  iconClass: string
  activeClass?: string
  hoverClass?: string
}

const ADMIN_NAV_ITEMS: AdminNavItem[] = [
  {
    to: '/admin/pivot',
    label: 'Pivot',
    icon: 'pivot_table_chart',
    end: false,
    iconClass: 'text-sky-600',
    activeClass: 'bg-sky-100 text-sky-800',
    hoverClass: 'hover:bg-sky-50 hover:text-sky-800',
  },
  {
    to: '/admin/inventory',
    label: 'Inventory',
    icon: 'inventory_2',
    end: false,
    iconClass: 'text-teal-600',
    activeClass: 'bg-teal-100 text-teal-800',
    hoverClass: 'hover:bg-teal-50 hover:text-teal-800',
  },
  {
    to: '/admin/log',
    label: 'Log',
    icon: 'receipt_long',
    end: false,
    iconClass: 'text-indigo-600',
    activeClass: 'bg-indigo-100 text-indigo-800',
    hoverClass: 'hover:bg-indigo-50 hover:text-indigo-800',
  },
  {
    to: '/admin/validation',
    label: 'Validation',
    icon: 'fact_check',
    end: false,
    iconClass: 'text-emerald-600',
    activeClass: 'bg-emerald-100 text-emerald-800',
    hoverClass: 'hover:bg-emerald-50 hover:text-emerald-800',
  },
  {
    to: '/admin/labels',
    label: 'Create Labels',
    icon: 'qr_code_2',
    end: false,
    iconClass: 'text-cyan-600',
    activeClass: 'bg-cyan-100 text-cyan-800',
    hoverClass: 'hover:bg-cyan-50 hover:text-cyan-800',
  },
  {
    to: '/admin/inspection',
    label: 'Inspection',
    icon: 'event_busy',
    end: false,
    iconClass: 'text-red-600',
    activeClass: 'bg-red-100 text-red-800',
    hoverClass: 'hover:bg-red-50 hover:text-red-800',
  },
  {
    to: '/admin/update-data',
    label: 'Update Data',
    icon: 'database',
    end: false,
    iconClass: 'text-amber-600',
    activeClass: 'bg-amber-100 text-amber-800',
    hoverClass: 'hover:bg-amber-50 hover:text-amber-800',
  },
]

const SUPER_ADMIN_NAV_ITEMS: AdminNavItem[] = [
  {
    to: '/admin',
    label: 'Monitoring Page',
    icon: 'monitoring',
    end: true,
    iconClass: 'text-blue-700',
    activeClass: 'bg-blue-100 text-blue-800',
    hoverClass: 'hover:bg-blue-50 hover:text-blue-800',
  },
  {
    to: '/admin/pivot',
    label: 'Pivot',
    icon: 'pivot_table_chart',
    end: false,
    iconClass: 'text-sky-600',
    activeClass: 'bg-sky-100 text-sky-800',
    hoverClass: 'hover:bg-sky-50 hover:text-sky-800',
  },
  {
    to: '/admin/inventory',
    label: 'Inventory',
    icon: 'inventory_2',
    end: false,
    iconClass: 'text-teal-600',
    activeClass: 'bg-teal-100 text-teal-800',
    hoverClass: 'hover:bg-teal-50 hover:text-teal-800',
  },
  {
    to: '/admin/log',
    label: 'Log',
    icon: 'receipt_long',
    end: false,
    iconClass: 'text-indigo-600',
    activeClass: 'bg-indigo-100 text-indigo-800',
    hoverClass: 'hover:bg-indigo-50 hover:text-indigo-800',
  },
  {
    to: '/admin/validation',
    label: 'Validation',
    icon: 'fact_check',
    end: false,
    iconClass: 'text-emerald-600',
    activeClass: 'bg-emerald-100 text-emerald-800',
    hoverClass: 'hover:bg-emerald-50 hover:text-emerald-800',
  },
  {
    to: '/admin/labels',
    label: 'Create Labels',
    icon: 'qr_code_2',
    end: false,
    iconClass: 'text-cyan-600',
    activeClass: 'bg-cyan-100 text-cyan-800',
    hoverClass: 'hover:bg-cyan-50 hover:text-cyan-800',
  },
  {
    to: '/admin/inspection',
    label: 'Inspection',
    icon: 'event_busy',
    end: false,
    iconClass: 'text-red-600',
    activeClass: 'bg-red-100 text-red-800',
    hoverClass: 'hover:bg-red-50 hover:text-red-800',
  },
  {
    to: '/admin/locators',
    label: 'Manage Locator',
    icon: 'shelves',
    end: false,
    iconClass: 'text-emerald-600',
    activeClass: 'bg-emerald-100 text-emerald-800',
    hoverClass: 'hover:bg-emerald-50 hover:text-emerald-800',
  },
  {
    to: '/admin/users',
    label: 'Manage Users',
    icon: 'group',
    end: false,
    iconClass: 'text-violet-600',
    activeClass: 'bg-violet-100 text-violet-800',
    hoverClass: 'hover:bg-violet-50 hover:text-violet-800',
  },
  {
    to: '/admin/update-data',
    label: 'Update Data',
    icon: 'database',
    end: false,
    iconClass: 'text-amber-600',
    activeClass: 'bg-amber-100 text-amber-800',
    hoverClass: 'hover:bg-amber-50 hover:text-amber-800',
  },
]

const ADMIN_PC_NAV_ITEMS: AdminNavItem[] = [
  {
    to: '/admin/labels',
    label: 'Create Labels',
    icon: 'qr_code_2',
    end: true,
    iconClass: 'text-cyan-600',
    activeClass: 'bg-cyan-100 text-cyan-800',
    hoverClass: 'hover:bg-cyan-50 hover:text-cyan-800',
  },
  {
    to: '/admin/print-log',
    label: 'Print Log',
    icon: 'receipt_long',
    end: true,
    iconClass: 'text-rose-600',
    activeClass: 'bg-rose-100 text-rose-800',
    hoverClass: 'hover:bg-rose-50 hover:text-rose-800',
  },
  {
    to: '/admin/update-data',
    label: 'Update Data',
    icon: 'database',
    end: false,
    iconClass: 'text-amber-600',
    activeClass: 'bg-amber-100 text-amber-800',
    hoverClass: 'hover:bg-amber-50 hover:text-amber-800',
  },
]

export function AdminLayout() {
  const { user, signOut } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()

  const isAdminPc = !!user?.isAdminPc
  const isSuperAdmin = !!user?.isSuperAdmin
  const navItems = isAdminPc
    ? ADMIN_PC_NAV_ITEMS
    : isSuperAdmin
    ? SUPER_ADMIN_NAV_ITEMS
    : ADMIN_NAV_ITEMS
  const roleLabel = isSuperAdmin ? 'SUPER-ADMIN' : isAdminPc ? 'ADMIN-PC' : 'ADMIN'

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [isAccountDrawerOpen, setIsAccountDrawerOpen] = useState(false)
  const [isLogoutConfirmOpen, setIsLogoutConfirmOpen] = useState(false)

  useEffect(() => {
    setIsAccountDrawerOpen(false)
  }, [location.pathname])

  const userInitial = user?.name ? user.name.charAt(0).toUpperCase() : 'A'

  const handleConfirmLogout = async () => {
    setIsLogoutConfirmOpen(false)
    await signOut()
    navigate('/login')
  }

  return (
    <div className="admin-shell h-screen overflow-hidden bg-[#F8FAFC] flex flex-row">
      {/* ─────────────────────────────────────────────────────────── */}
      {/* LEFT PERSISTENT SIDEBAR                                    */}
      {/* ─────────────────────────────────────────────────────────── */}
      <aside
        className={`${
          sidebarCollapsed ? 'w-16' : 'w-64'
        } shrink-0 bg-white border-r border-slate-200 h-full flex flex-col justify-between z-30 shadow-sm transition-[width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]`}
      >
        {/* Top Brand & Navigation */}
        <div className="flex flex-col min-h-0 flex-1">
          {/* Brand with collapse toggle */}
          <div
            className={`${
              sidebarCollapsed ? 'px-3 py-4 justify-center' : 'px-5 py-4'
            } border-b border-slate-100 flex items-center gap-3 shrink-0`}
          >
            <button
              type="button"
              onClick={() => setSidebarCollapsed((prev) => !prev)}
              aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="w-10 h-10 rounded-xl bg-[#1E3A8A] text-white flex items-center justify-center shrink-0 shadow-sm hover:bg-blue-800 active:scale-95 transition"
            >
              <span className="material-symbols-outlined text-2xl">
                {sidebarCollapsed ? 'dock_to_left' : 'qr_code_scanner'}
              </span>
            </button>
            <div className={sidebarCollapsed ? 'sr-only' : 'min-w-0 flex-1'}>
              <h1 className="font-bold text-sm text-slate-900 tracking-tight truncate">
                WMS
              </h1>
            </div>
          </div>

          {/* Navigation Links */}
          <nav aria-label="Admin Navigation" className="p-3 flex flex-col gap-1.5 overflow-y-auto">
            {navItems.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                title={item.label}
                className={({ isActive }) =>
                  `min-h-[44px] ${
                    sidebarCollapsed ? 'justify-center px-0' : 'px-3.5'
                  } rounded-xl flex items-center gap-3 text-sm font-semibold transition-colors text-left ${
                    isActive
                      ? item.activeClass ?? 'bg-[#DBEAFE] text-[#1E3A8A]'
                      : `text-slate-600 ${item.hoverClass ?? 'hover:bg-slate-100 hover:text-slate-900'}`
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    <span
                      className={`material-symbols-outlined text-xl shrink-0 ${item.iconClass}`}
                      style={isActive ? { fontVariationSettings: "'FILL' 1" } : undefined}
                    >
                      {item.icon}
                    </span>
                    <span className={sidebarCollapsed ? 'sr-only' : ''}>{item.label}</span>
                  </>
                )}
              </NavLink>
            ))}
          </nav>
        </div>

        {/* Bottom-Left Account Drawer + Profile Trigger */}
        <div className="p-3 border-t border-slate-100 flex flex-col gap-2 relative shrink-0">
          {/* Account Drawer Popup */}
          {isAccountDrawerOpen && (
            <div
              id="account-drawer"
              role="region"
              aria-label="Account Info and Sign Out"
              className={`absolute ${
                sidebarCollapsed ? 'bottom-3 left-[4.25rem] w-60' : 'bottom-16 left-3 right-3'
              } bg-white border border-slate-200 rounded-2xl p-4 shadow-xl flex flex-col gap-3.5 z-40 animate-pop-in`}
            >
              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
                <span className="text-xs font-semibold text-slate-500">User Profile</span>
                <button
                  type="button"
                  onClick={() => setIsAccountDrawerOpen(false)}
                  aria-label="Close account panel"
                  className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition"
                >
                  <span className="material-symbols-outlined text-lg">close</span>
                </button>
              </div>

              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-xl bg-[#DBEAFE] text-[#1E3A8A] flex items-center justify-center font-bold text-lg shrink-0">
                  {userInitial}
                </div>
                <div className="min-w-0">
                  <p className="font-bold text-sm text-slate-900 truncate">
                    {user?.name || 'Dani'}
                  </p>
                  <p className="font-mono text-xs text-slate-500 truncate">
                    {user?.nik || 'MG057'}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-700 font-bold text-[11px] uppercase tracking-wide">
                  {roleLabel}
                </span>
                <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold text-[11px]">
                  Approved
                </span>
              </div>

              <div className="pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => {
                    setIsAccountDrawerOpen(false)
                    setIsLogoutConfirmOpen(true)
                  }}
                  className="w-full min-h-[40px] px-3 rounded-xl text-red-600 hover:bg-red-50 font-bold text-sm flex items-center gap-2.5 transition-colors"
                >
                  <span className="material-symbols-outlined text-lg">logout</span>
                  <span>Sign Out</span>
                </button>
              </div>
            </div>
          )}

          {/* Bottom-Left Profile Icon Trigger */}
          <button
            id="profile-trigger-btn"
            type="button"
            onClick={() => setIsAccountDrawerOpen((prev) => !prev)}
            aria-expanded={isAccountDrawerOpen}
            aria-controls="account-drawer"
            title={`${user?.name || 'Dani'} (${user?.nik || 'MG057'})`}
            className={`w-full min-h-[48px] ${
              sidebarCollapsed ? 'p-1 justify-center' : 'p-2 justify-between'
            } rounded-xl bg-slate-50 border border-slate-200 hover:border-blue-500 flex items-center gap-2.5 transition-all text-left`}
          >
            <div className={`flex items-center gap-2.5 ${sidebarCollapsed ? '' : 'min-w-0'}`}>
              <div className="w-9 h-9 rounded-full bg-[#1E3A8A] text-white flex items-center justify-center shrink-0 shadow-sm">
                <span className="material-symbols-outlined text-lg">person</span>
              </div>
              <div className={sidebarCollapsed ? 'sr-only' : 'text-left min-w-0'}>
                <p className="font-bold text-xs text-slate-900 truncate leading-snug">
                  {user?.name || 'Dani'}
                </p>
                <p className="font-mono text-[10px] text-slate-500 truncate leading-none">
                  {user?.nik || 'MG057'} • {roleLabel}
                </p>
              </div>
            </div>
            <span
              className={
                sidebarCollapsed
                  ? 'sr-only'
                  : 'material-symbols-outlined text-lg text-slate-400 shrink-0'
              }
            >
              {isAccountDrawerOpen ? 'expand_less' : 'expand_more'}
            </span>
          </button>
        </div>
      </aside>

      {/* ─────────────────────────────────────────────────────────── */}
      {/* MAIN CONTENT WORKSPACE                                      */}
      {/* ─────────────────────────────────────────────────────────── */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 h-full overflow-hidden">
        <div
          key={location.pathname}
          className="animate-page-enter flex-1 flex flex-col min-w-0 min-h-0 h-full overflow-hidden"
        >
          <Outlet />
        </div>
      </div>

      {/* Logout Confirmation Modal */}
      {isLogoutConfirmOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-6 animate-fade-in">
          <div className="bg-white border border-slate-200 rounded-3xl max-w-md w-full p-6 shadow-2xl flex flex-col gap-4 animate-pop-in">
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-2xl bg-red-100 text-red-600 flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-2xl">warning</span>
              </div>
              <div>
                <h3 className="font-bold text-base text-slate-900">Sign Out?</h3>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                  You will end your Admin session ({user?.name || 'Dani'} •{' '}
                  {user?.nik || 'MG057'}).
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setIsLogoutConfirmOpen(false)}
                className="min-h-[40px] px-5 bg-slate-100 text-slate-700 rounded-xl text-xs font-bold hover:bg-slate-200 transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmLogout()}
                className="min-h-[40px] px-5 bg-red-600 text-white rounded-xl text-xs font-bold hover:bg-red-700 transition shadow-sm"
              >
                Yes, Sign Out
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
