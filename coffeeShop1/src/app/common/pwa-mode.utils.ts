export type PwaAppRole = 'owner' | 'customer';

const PWA_SESSION_FLAG_KEY = 'ck_pwa_standalone_session';
const PWA_ROLE_SESSION_KEY = 'ck_pwa_selected_role';

export interface OwnerPortalBox {
  title: string;
  subtitle: string;
  path: string;
  queryParams?: Record<string, string>;
  icon: string;
  accent: 'gold' | 'crimson' | 'emerald' | 'azure';
  badge?: string;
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
  }
];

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
  },
  {
    title: 'Digital Menu',
    subtitle: 'View-only cafe menu',
    path: '/dmenu',
    icon: 'bi-journal-richtext',
    accent: 'gold'
  }
];

/**
 * Returns true strictly when running inside an installed PWA / Android WebAPK / standalone home-screen window.
 * Regular mobile/desktop web browser sessions always return false.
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
      Boolean(window.matchMedia?.('(display-mode: standalone)').matches) ||
      Boolean(window.matchMedia?.('(display-mode: fullscreen)').matches) ||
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

export function getPwaAppRole(): PwaAppRole | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    const val = window.sessionStorage.getItem(PWA_ROLE_SESSION_KEY);
    return val === 'owner' || val === 'customer' ? val : null;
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
  } catch {
    // Ignore storage errors
  }
}

export function resolveOwnerPortalTitle(path: string): string {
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
  return hit ? map[hit] : 'Owner Workspace';
}
