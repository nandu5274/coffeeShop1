import { PWA_OWNER_PASSWORD } from './vault';

export type PwaAppRole = 'owner' | 'employee' | 'customer';

const PWA_SESSION_FLAG_KEY = 'ck_pwa_standalone_session';
const PWA_ROLE_SESSION_KEY = 'ck_pwa_selected_role';
const PWA_OWNER_EXPIRES_AT_KEY = 'ck_pwa_owner_expires_at';

export const PWA_OWNER_SESSION_TTL_MS = 60 * 60 * 1000;

export interface OwnerPortalBox {
  title: string;
  subtitle: string;
  path: string;
  queryParams?: Record<string, string>;
  icon: string;
  accent: 'gold' | 'crimson' | 'emerald' | 'azure';
  badge?: string;
  copyable?: boolean;
}

export const OWNER_PRIMARY_BOXES: OwnerPortalBox[] = [
  {
    title: 'Captain',
    subtitle: 'Table ordering & floor service',
    path: '/captain',
    icon: 'bi-person-badge-fill',
    accent: 'azure',
    badge: 'POS'
  },
  {
    title: 'Payment',
    subtitle: 'Counter bills, QR & paid orders',
    path: '/payment',
    icon: 'bi-credit-card-fill',
    accent: 'emerald',
    badge: 'Billing'
  },
  {
    title: 'Admin',
    subtitle: 'Controls, vault, KOT & archive',
    path: '/admin',
    icon: 'bi-shield-lock-fill',
    accent: 'crimson',
    badge: 'Control'
  },
  {
    title: 'Dashboard',
    subtitle: 'Live sales & revenue analytics',
    path: '/dashboard',
    icon: 'bi-graph-up-arrow',
    accent: 'gold',
    badge: 'Analytics'
  },
  {
    title: 'Menu',
    subtitle: 'Digital menu · View & share link',
    path: '/dmenu',
    icon: 'bi-journal-richtext',
    accent: 'emerald',
    badge: 'D-Menu',
    copyable: true
  },
  {
    title: 'Games',
    subtitle: 'Table waiting games & challenges',
    path: '/games',
    icon: 'bi-controller',
    accent: 'gold',
    badge: 'Lounge'
  }
];

export const EMPLOYEE_PORTAL_BOXES: OwnerPortalBox[] = OWNER_PRIMARY_BOXES.filter(
  (box) => box.path === '/captain' || box.path === '/payment'
);

export const OWNER_SECONDARY_BOXES: OwnerPortalBox[] = [
  {
    title: 'Counter Desk',
    subtitle: 'Quick bills & cash desk',
    path: '/counter',
    icon: 'bi-calculator-fill',
    accent: 'gold'
  },
  {
    title: 'Kitchen (KDS)',
    subtitle: 'Live order preparation',
    path: '/kit',
    icon: 'bi-fire',
    accent: 'crimson'
  },
  {
    title: 'Floor Map',
    subtitle: 'Select floor & tables',
    path: '/cap',
    icon: 'bi-grid-3x3-gap-fill',
    accent: 'azure'
  },
  {
    title: 'Stock Control',
    subtitle: 'Inventory & stock-in',
    path: '/stock',
    icon: 'bi-box-seam-fill',
    accent: 'emerald'
  },
  {
    title: 'Menu Catalog',
    subtitle: 'Edit prices & dishes',
    path: '/menu-update',
    icon: 'bi-pencil-square',
    accent: 'gold'
  },
  {
    title: 'Delivery Agent',
    subtitle: 'Rider delivery app',
    path: '/delivery-agent',
    icon: 'bi-bicycle',
    accent: 'emerald'
  },
  {
    title: 'System Health',
    subtitle: 'DB, Redis & status',
    path: '/health',
    icon: 'bi-heart-pulse-fill',
    accent: 'crimson'
  }
];

const APP_DISPLAY_MODE_QUERIES = [
  '(display-mode: standalone)',
  '(display-mode: minimal-ui)',
  '(display-mode: window-controls-overlay)'
];

/**
 * Returns true when running inside an installed desktop (Mac Chrome/Safari Web App),
 * Android WebAPK, or iOS Home Screen app window. Regular browser tabs stay false.
 */
export function isPwaAppMode(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }

  try {
    if (window.sessionStorage.getItem(PWA_SESSION_FLAG_KEY) === '1') {
      return true;
    }

    const params = new URLSearchParams(window.location.search || '');
    const launchedFromManifest = params.get('pwa') === '1';
    const isStandaloneDisplay =
      APP_DISPLAY_MODE_QUERIES.some((query) => Boolean(window.matchMedia?.(query).matches)) ||
      (window.navigator as any)?.standalone === true;
    const isAndroidAppReferrer =
      typeof document !== 'undefined' &&
      String(document.referrer || '').startsWith('android-app://');

    if (launchedFromManifest || isStandaloneDisplay || isAndroidAppReferrer) {
      window.sessionStorage.setItem(PWA_SESSION_FLAG_KEY, '1');
      return true;
    }
  } catch {
    // Ignore storage/matchMedia errors in locked-down webviews
  }

  return false;
}

/**
 * Watches for desktop (Mac Chrome/Edge) in-place tab-to-app window conversion
 * so the role chooser activates immediately right after clicking Install.
 */
export function watchPwaAppActivation(onActivated: () => void): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }

  const cleanups: Array<() => void> = [];
  const handleCheck = () => {
    if (isPwaAppMode()) {
      onActivated();
    }
  };

  for (const query of APP_DISPLAY_MODE_QUERIES) {
    const mq = window.matchMedia?.(query);
    if (!mq) {
      continue;
    }
    const listener = (evt: MediaQueryListEvent) => {
      if (evt.matches) {
        handleCheck();
      }
    };
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', listener);
      cleanups.push(() => mq.removeEventListener('change', listener));
    } else if (typeof (mq as any).addListener === 'function') {
      (mq as any).addListener(listener);
      cleanups.push(() => (mq as any).removeListener(listener));
    }
  }

  window.addEventListener('appinstalled', handleCheck);
  cleanups.push(() => window.removeEventListener('appinstalled', handleCheck));

  return () => {
    cleanups.forEach((fn) => fn());
  };
}

export function isStaffPwaRole(role: PwaAppRole | null): boolean {
  return role === 'owner' || role === 'employee';
}

export function getPwaAppRole(): PwaAppRole | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    const val = window.sessionStorage.getItem(PWA_ROLE_SESSION_KEY);
    return val === 'owner' || val === 'employee' || val === 'customer' ? val : null;
  } catch {
    return null;
  }
}

export function setPwaAppRole(role: PwaAppRole | null): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    if (role) {
      window.sessionStorage.setItem(PWA_ROLE_SESSION_KEY, role);
    } else {
      window.sessionStorage.removeItem(PWA_ROLE_SESSION_KEY);
    }
    if (role !== 'owner') {
      window.sessionStorage.removeItem(PWA_OWNER_EXPIRES_AT_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export function verifyOwnerPwaPassword(input: string): boolean {
  return String(input ?? '').trim() === PWA_OWNER_PASSWORD;
}

export function startOwnerPwaSession(durationMs = PWA_OWNER_SESSION_TTL_MS): number {
  const expiresAt = Date.now() + durationMs;
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.setItem(PWA_ROLE_SESSION_KEY, 'owner');
      window.sessionStorage.setItem(PWA_OWNER_EXPIRES_AT_KEY, String(expiresAt));
    } catch {
      // Ignore storage errors
    }
  }
  return expiresAt;
}

export function getOwnerPwaSessionExpiresAt(): number {
  if (typeof window === 'undefined') {
    return 0;
  }
  try {
    const raw = window.sessionStorage.getItem(PWA_OWNER_EXPIRES_AT_KEY);
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

export function getOwnerPwaSessionRemainingSec(): number {
  const expiresAt = getOwnerPwaSessionExpiresAt();
  if (!expiresAt) {
    return 0;
  }
  const diffMs = expiresAt - Date.now();
  return diffMs > 0 ? Math.ceil(diffMs / 1000) : 0;
}

export function isOwnerPwaSessionValid(): boolean {
  return getPwaAppRole() === 'owner' && getOwnerPwaSessionRemainingSec() > 0;
}

export function clearOwnerPwaSession(): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.sessionStorage.removeItem(PWA_OWNER_EXPIRES_AT_KEY);
    if (window.sessionStorage.getItem(PWA_ROLE_SESSION_KEY) === 'owner') {
      window.sessionStorage.removeItem(PWA_ROLE_SESSION_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export function formatPwaCountdown(totalSec: number): string {
  const clamped = Math.max(0, Math.floor(totalSec));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function resolveOwnerPortalTitle(path: string, role?: PwaAppRole | null): string {
  const clean = (path || '').split('?')[0].split('#')[0];
  const map: Record<string, string> = {
    '/captain': 'Captain POS',
    '/payment': 'Payment Desk',
    '/admin': 'Admin Portal',
    '/dashboard': 'Dashboard',
    '/counter': 'Counter Billing',
    '/kit': 'Kitchen (KDS)',
    '/cap': 'Floor Map',
    '/stock': 'Stock Control',
    '/menu-update': 'Menu Catalog',
    '/delivery-agent': 'Delivery Agent',
    '/health': 'System Health',
    '/dmenu': 'Digital Menu',
    '/menu': 'Order Menu',
    '/games': 'Mini Games'
  };
  if (map[clean]) {
    return map[clean];
  }
  const hit = Object.keys(map).find((k) => clean.startsWith(`${k}/`));
  if (hit) {
    return map[hit];
  }
  return role === 'employee' ? 'Employee Workspace' : 'Owner Workspace';
}
