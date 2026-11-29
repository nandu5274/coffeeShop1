export interface MenuCourseGroup {
  courseType: string;
  label: string;
  emj: string;
  items: any[];
}

export interface MenuDirectoryCategory {
  cuisineType: string;
  courseType: string;
  label: string;
  emj: string;
  count: number;
}

export interface MenuDirectorySection {
  cuisineType: string;
  label: string;
  count: number;
  categories: MenuDirectoryCategory[];
}

export interface PinnedMenuBarState {
  pinned: boolean;
  topPx: number;
  placeholderHeightPx: number;
}

/** Computes viewport-fixed dock position directly beneath `#header` (or `.delivery-subheader`) while scrolling Menu pages. */
export function computePinnedMenuGamesBar(
  sectionEl: HTMLElement | undefined,
  anchorEl: HTMLElement | undefined,
  barEl: HTMLElement | undefined
): PinnedMenuBarState {
  if (typeof window === 'undefined' || !sectionEl || !anchorEl || !barEl) {
    return { pinned: false, topPx: 0, placeholderHeightPx: 0 };
  }

  const topEls = [
    document.querySelector('.delivery-subheader') as HTMLElement | null,
    document.querySelector('.pwa-owner-topbar') as HTMLElement | null,
    document.getElementById('header')
  ];
  let headerBottom = 0;
  for (const el of topEls) {
    if (!el) continue;
    const rect = el.getBoundingClientRect();
    if (rect.height > 0 && rect.bottom > headerBottom) {
      headerBottom = Math.round(rect.bottom);
    }
  }
  if (headerBottom <= 0) {
    headerBottom = 58;
  }

  const anchorRect = anchorEl.getBoundingClientRect();
  const sectionRect = sectionEl.getBoundingClientRect();
  const barHeight = Math.max(barEl.offsetHeight || 0, anchorEl.offsetHeight || 0, 36);

  const shouldPin =
    anchorRect.top <= headerBottom + 2 &&
    sectionRect.bottom > headerBottom + barHeight + 12;

  return {
    pinned: shouldPin,
    topPx: headerBottom,
    placeholderHeightPx: shouldPin ? barHeight : 0
  };
}

export interface MenuFilterOptions {
  searchTerm: string;
  activeCuisine: string;
  activeCategory: string;
  cuisines: any[];
  activeVegFilter: 'all' | 'veg' | 'non-veg';
  mustTryOnly?: boolean;
}

const MENU_LABEL_OVERRIDES: Record<string, string> = {
  all: 'All',
  ChefSPL: "Chef's Special",
  Combos: 'Combos',
  BreakFast: 'Breakfast',
  FreshJuice: 'Fresh Juice',
  Matcha: 'Matcha',
  Barista: 'Barista',
  HotCoffees: 'Hot Coffees',
  ColdCoffees: 'Cold Coffees',
  Cookies: 'Cookies',
  GreenTea: 'Green Tea',
  IceTea: 'Iced Tea',
  Shakes: 'Shakes',
  Mocktails: 'Mocktails',
  Soda: 'Soda',
  Beverages: 'Beverages',
  Starters: 'Starters',
  Fries: 'Fries',
  MainCourse: 'Main Course',
  Continental: 'Continental',
  Wings: 'Wings',
  Salads: 'Salads',
  Breads: 'Breads',
  Sandwiches: 'Sandwiches',
  Burgers: 'Burgers',
  Pizzas: 'Pizzas',
  Pastas: 'Pastas',
  Grills: 'Grills',
  RiceBowl: 'Rice Bowls',
  'Indo-Chinese': 'Indo-Chinese',
  Soups: 'Soups',
  IndoChineseStarters: 'Indo-Chinese Starters',
  Noodles: 'Noodles',
  Rices: 'Fried Rice & Rice',
  Desserts: 'Desserts',
  Loyalty: 'Loyalty Rewards',
  'Add-ons': 'Add-ons'
};

/** Formats raw course/cuisine keys into clean display titles. */
export function formatMenuLabel(raw: string): string {
  const key = String(raw || '').trim();
  if (!key) {
    return '';
  }
  if (MENU_LABEL_OVERRIDES[key]) {
    return MENU_LABEL_OVERRIDES[key];
  }
  return key
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_]+/g, ' ')
    .trim();
}

const DIET_BADGE_HIDDEN_CATEGORIES = new Set<string>([
  'barista',
  'beverages',
  'beverage',
  'hotcoffees',
  'coldcoffees',
  'matcha',
  'greentea',
  'icetea',
  'icedtea',
  'shakes',
  'mocktails',
  'soda',
  'freshjuice',
  'cookies'
]);

function normalizeMenuKey(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
}

/** Hides green/red diet badges for Barista and Beverages menu items. */
export function shouldShowDietBadge(item: any, cuisines: any[] = []): boolean {
  const cat = normalizeMenuKey(item?.cuisine || '');
  if (!cat) {
    return true;
  }
  if (DIET_BADGE_HIDDEN_CATEGORIES.has(cat)) {
    return false;
  }
  for (const entry of cuisines || []) {
    const cuisineType = normalizeMenuKey(entry?.cuisine?.type || '');
    if (cuisineType === 'barista' || cuisineType === 'beverages' || cuisineType === 'beverage') {
      const itemsList: string[] = Array.isArray(entry?.cuisine?.items) ? entry.cuisine.items : [];
      if (itemsList.some((k: string) => normalizeMenuKey(k) === cat)) {
        return false;
      }
    }
  }
  return true;
}

/** Checks if a menu item should render as vegetarian. */
export function isVegMenuItem(item: any): boolean {
  const t = String(item?.type || '').toLowerCase().trim();
  return t === 'veg' || t === 'v';
}

/** Checks if a menu item should render as non-vegetarian. */
export function isNonVegMenuItem(item: any): boolean {
  const t = String(item?.type || '').toLowerCase().trim();
  return t === 'nv' || t === 'nonveg' || t === 'non-veg';
}

/** Checks whether an item has selectable sizes or flavour options. */
export function hasItemCustomizations(item: any): boolean {
  if (Array.isArray(item?.sizes) && item.sizes.length > 0) {
    return true;
  }
  if (item?.list && typeof item.list === 'object' && Object.keys(item.list).length > 0) {
    return true;
  }
  return false;
}

/** Filters the flat menu item list according to search, category, diet, and Must Try toggles. */
export function filterMenuItemsList(menuItemsList: any[], opts: MenuFilterOptions): {
  items: any[];
  isSearchEnabled: boolean;
} {
  let items = Array.isArray(menuItemsList) ? [...menuItemsList] : [];
  const trimmedQuery = String(opts.searchTerm || '').trim();
  const isSearchEnabled = trimmedQuery.length >= 2;

  if (!isSearchEnabled) {
    if (opts.activeCuisine && opts.activeCuisine !== 'all') {
      const cuisineItem = (opts.cuisines || []).find(
        (c: any) => c?.cuisine?.type === opts.activeCuisine
      );
      if (cuisineItem) {
        const allowedCourses: string[] = cuisineItem.cuisine.items || [];
        if (opts.activeCategory && opts.activeCategory !== 'all') {
          items = items.filter((item: any) => item.cuisine === opts.activeCategory);
        } else {
          items = items.filter((item: any) => allowedCourses.includes(item.cuisine));
        }
      }
    }
  } else {
    const query = trimmedQuery.toLowerCase();
    items = items.filter((item: any) => {
      const nameMatch = String(item?.name || '').toLowerCase().includes(query);
      const descText =
        item?.desc && String(item.desc).toLowerCase() !== 'null'
          ? String(item.desc).toLowerCase()
          : '';
      const descMatch = descText.includes(query);
      const rawCat = String(item?.cuisine || '').toLowerCase();
      const formattedCat = formatMenuLabel(item?.cuisine || '').toLowerCase();
      return nameMatch || descMatch || rawCat.includes(query) || formattedCat.includes(query);
    });
  }

  if (opts.activeVegFilter === 'veg') {
    items = items.filter((item: any) => isVegMenuItem(item));
  } else if (opts.activeVegFilter === 'non-veg') {
    items = items.filter((item: any) => isNonVegMenuItem(item));
  }

  if (opts.mustTryOnly) {
    items = items.filter((item: any) => Boolean(item?.mustTry));
  }

  return { items, isSearchEnabled };
}

/** Groups matching menu items by course preserving canonical cuisine ordering (Barista, Continental, Indo-Chinese, etc.). */
export function groupMenuItemsByCourse(
  items: any[],
  menuCourseList: any[],
  cuisines: any[] = []
): MenuCourseGroup[] {
  const byCourse = new Map<string, any[]>();
  (items || []).forEach((item: any) => {
    const key = String(item?.cuisine || 'Other');
    if (!byCourse.has(key)) {
      byCourse.set(key, []);
    }
    byCourse.get(key)!.push(item);
  });

  const emojiByCourse = new Map<string, string>();
  (menuCourseList || []).forEach((c: any) => {
    const k = String(c?.type || '');
    if (k && !emojiByCourse.has(k)) {
      emojiByCourse.set(k, String(c?.emj || '').trim());
    }
  });

  const groups: MenuCourseGroup[] = [];
  const used = new Set<string>();

  const pushGroup = (key: string) => {
    if (!key || used.has(key)) return;
    const list = byCourse.get(key);
    if (list && list.length > 0) {
      groups.push({
        courseType: key,
        label: formatMenuLabel(key),
        emj: emojiByCourse.get(key) || '',
        items: list
      });
      used.add(key);
    }
  };

  (cuisines || []).forEach((entry: any) => {
    const allowed: string[] = Array.isArray(entry?.cuisine?.items) ? entry.cuisine.items : [];
    allowed.forEach((key: string) => pushGroup(String(key || '')));
  });

  (menuCourseList || []).forEach((course: any) => {
    pushGroup(String(course?.type || ''));
  });

  byCourse.forEach((_list, key) => {
    pushGroup(key);
  });

  return groups;
}

/** Builds a cuisine-grouped directory with live dish counts for quick mobile navigation. */
export function buildMenuDirectory(
  cuisines: any[],
  menuCourseList: any[],
  menuItemsList: any[]
): MenuDirectorySection[] {
  const countByCourse = new Map<string, number>();
  (menuItemsList || []).forEach((item: any) => {
    const key = String(item?.cuisine || '');
    countByCourse.set(key, (countByCourse.get(key) || 0) + 1);
  });

  const emojiByCourse = new Map<string, string>();
  (menuCourseList || []).forEach((c: any) => {
    emojiByCourse.set(String(c?.type || ''), String(c?.emj || '').trim());
  });

  const sections: MenuDirectorySection[] = [];
  (cuisines || []).forEach((entry: any) => {
    const cuisineType = String(entry?.cuisine?.type || '');
    if (!cuisineType) return;

    const allowedCourses: string[] = Array.isArray(entry?.cuisine?.items)
      ? entry.cuisine.items
      : [];
    const seenCourses = new Set<string>();
    const categories: MenuDirectoryCategory[] = [];
    let cuisineTotal = 0;

    allowedCourses.forEach((courseType: string) => {
      if (seenCourses.has(courseType)) return;
      seenCourses.add(courseType);
      const count = countByCourse.get(courseType) || 0;
      if (count <= 0) return;
      cuisineTotal += count;
      categories.push({
        cuisineType,
        courseType,
        label: formatMenuLabel(courseType),
        emj: emojiByCourse.get(courseType) || '',
        count
      });
    });

    if (categories.length > 0) {
      sections.push({
        cuisineType,
        label: formatMenuLabel(cuisineType),
        count: cuisineTotal,
        categories
      });
    }
  });

  return sections;
}

/** Resets accordion state so browsing starts with only the first section open, while search or focused filters show all matches. */
export function populateDefaultExpandedCourses(
  expandedCourses: Set<string>,
  sections: MenuCourseGroup[],
  expandAllMatching: boolean
): void {
  expandedCourses.clear();
  if (!Array.isArray(sections) || sections.length === 0) {
    return;
  }
  if (expandAllMatching || sections.length <= 1) {
    sections.forEach((g) => expandedCourses.add(g.courseType));
  } else {
    expandedCourses.add(sections[0].courseType);
  }
}

/** Toggles an accordion category so opening one closes all others and keeps its header comfortably in view. */
export function toggleSingleAccordionSection(
  expandedCourses: Set<string>,
  courseType: string,
  sectionEl?: HTMLElement
): void {
  if (expandedCourses.has(courseType)) {
    expandedCourses.delete(courseType);
    return;
  }

  const hadOtherOpen = expandedCourses.size > 0;
  expandedCourses.clear();
  expandedCourses.add(courseType);

  if (!sectionEl || !hadOtherOpen || typeof window === 'undefined') {
    return;
  }

  requestAnimationFrame(() => {
    const dock = document.querySelector('.menu-controls-dock');
    const dockBottom = dock ? dock.getBoundingClientRect().bottom + 10 : 190;
    const rect = sectionEl.getBoundingClientRect();
    const targetTop = Math.max(0, window.scrollY + rect.top - dockBottom);

    if (rect.top < 0) {
      // Snap instantaneously when collapsing an upper section yanks the clicked header above the viewport
      window.scrollTo({ top: targetTop, behavior: 'auto' });
    } else if (rect.top < dockBottom || rect.top > window.innerHeight * 0.72) {
      window.scrollTo({ top: targetTop, behavior: 'smooth' });
    }
  });
}
